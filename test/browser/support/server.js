// The app as it is deployed, on this machine: the build in dist/ and the real Cloudflare worker, with SQLite
// for D1 and a Map for KV. Every outside service is a stand-in, so nothing here needs a key or reaches the network.

import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { takeFilmStep } from '../../../cloudflare/film.js';
import { drawParts } from '../../../cloudflare/filmDrawings.js';
import { StoreError } from '../../../cloudflare/store.js';
import { createWorkerHandler } from '../../../cloudflare/worker.js';
import { pauses } from '../../../server/archives.js';
import { isBuildCurrent } from '../../../scripts/sources.mjs';
import { createFilms } from '../../support/films.js';
import { createBlobs, createDatabase } from '../../support/storage.js';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const DIST = path.join(ROOT, 'dist');
const SAMPLE_AUDIO = path.join(ROOT, 'public/sample-audio');
const TYPES = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.mjs': 'text/javascript',
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};
/** What the reader is told while a film is made */
const FILM_STEPS = ['Reading the paper', 'Looking at Figure 1', 'Writing'];
/** Says which test a request comes from. Each has its own library and its own stand-in services. */
export const READER_COOKIE = 'test_reader';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The services of the test whose request is being answered */
const current = new AsyncLocalStorage();

/**
 * What the stand-in services do for one test, which changes these while it runs:
 * - `studio`: whether there is a recorded voice, 'elevenlabs' for that one instead of Fish, `studioDelay`: how long
 *   it takes to answer, and `studioRefuses`: whether it turns the key down
 * - `hears`: what speech recognition hears, or null when it fails
 * - `answers`: what the AI answers, or a function that gets the messages and gives a text or `{ text, tools }`, the
 *   tools being pairs of a name and its arguments
 * - `aiRefuses`: the status the AI refuses with, 0 for none, `aiSpeaks`: whether the AI has a voice, and
 *   `fishSpeaks`: whether that can be Fish
 * - `outside(url, options)`: answers any other address, or nothing for an archive without papers
 * - `settings`: more settings of the worker, such as where notes go
 * - `refuses(request, pathname)`: true, or a promise of it, makes the app's own server fail that request
 *
 * - `film`: the explainer film that the AI writes, which is not checked. It is made in as many steps as there are
 *   `FILM_STEPS`, plus one, each taking `filmDelay`, and until
 *   the promise `filmHeld` is kept, if there is one. Without it the worker writes a film with the `answers` of the AI. `filmRefuses`: why it fails, if it does
 *
 * And what reached the server: `savedSpots`, how often a reading spot was sent, `asked`, the messages to the AI, and
 * `recorded`, the passages that a recorded voice was asked to read, as pairs of the service and the text, and
 * `spoken`, the models that said a sentence of the AI, and `filmSteps`, how many steps of a film were taken
 */
function createServices() {
  return {
    studio: false,
    studioDelay: 0,
    studioRefuses: false,
    hears: '',
    answers: 'An answer.',
    aiRefuses: 0,
    aiSpeaks: true,
    fishSpeaks: true,
    outside: () => undefined,
    settings: {},
    refuses: () => false,
    film: null,
    filmDelay: 200,
    filmHeld: null,
    filmRefuses: '',
    savedSpots: 0,
    asked: [],
    recorded: [],
    spoken: [],
    filmSteps: 0,
  };
}

export async function startServer() {
  if (!process.env.BUILD_IS_CURRENT && !isBuildCurrent()) {
    throw new Error('dist/ has no build of the files as they are now. Run `npm run build` first, or `npm run test:browser -- spot`, which builds when it has to.');
  }

  const { sqlite, DB } = createDatabase();
  const storage = { DB, BLOBS: createBlobs() };
  /** By reader */
  const servicesOf = new Map();
  const readerOf = (cookies) => cookies?.match(new RegExp(`${READER_COOKIE}=([\\w-]+)`))?.[1];
  const handle = createWorkerHandler({
    verifyAuth: async (request) => {
      const email = `${readerOf(request.headers.get('cookie'))}@example.com`;
      return { ok: true, user: { uid: email, email } };
    },
  });
  standInForServices();

  /** Films that are being made, as the number of steps done, by paper */
  const filmsBegun = new Map();
  const putFilm = (reader, paperId, film) =>
    sqlite
      .prepare('INSERT OR REPLACE INTO paper_films (paper_id, owner_id, film_json, updated_at) VALUES (?, ?, ?, ?)')
      .run(paperId, `${reader}@example.com`, JSON.stringify({ ...film, paperId, madeAt: Date.now() }), Date.now());
  /** Does the next step of a film that a test has written, or of one that the stand-in AI writes */
  async function takeStep(order) {
    const services = current.getStore();
    const { ownerId, paperId } = order;
    if (!services.film) return takeFilmStep(order);
    await wait(services.filmDelay);
    await services.filmHeld;
    services.filmSteps++;
    if (services.filmRefuses) throw new StoreError(502, services.filmRefuses);
    const done = (filmsBegun.get(paperId) ?? 0) + 1;
    filmsBegun.set(paperId, done);
    if (done <= FILM_STEPS.length) return { film: null, progress: { done: done / (FILM_STEPS.length + 1), doing: FILM_STEPS[Math.min(done, FILM_STEPS.length - 1)] } };
    filmsBegun.delete(paperId);
    putFilm(ownerId.split('@')[0], paperId, services.film);
    const { film_json } = sqlite.prepare('SELECT film_json FROM paper_films WHERE paper_id = ?').get(paperId);
    return { film: JSON.parse(film_json), progress: null };
  }
  const FILMS = createFilms(storage, { draw: drawParts, takeStep });

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, origin);
      if (!/^\/(api|preview-api)\//.test(url.pathname)) return sendFile(url.pathname, res);

      const body = [];
      for await (const chunk of req) body.push(chunk);
      const services = servicesOf.get(readerOf(req.headers.cookie));
      if (!services) return res.writeHead(401, { 'content-type': 'application/json' }).end('{"error":"This request is from no test."}');
      if (await services.refuses(req, url.pathname)) return res.writeHead(500, { 'content-type': 'application/json' }).end('{}');
      if (req.method === 'PATCH' && url.pathname.endsWith('/progress')) services.savedSpots++;
      const env = {
        ...storage,
        FILMS,
        ELEVENLABS_API_KEY: services.studio === 'elevenlabs' ? 'stand-in' : '',
        OPENROUTER_API_KEY: 'stand-in',
        ...services.settings,
      };
      const request = new Request(url, { method: req.method, headers: req.headers, body: body.length ? Buffer.concat(body) : undefined });
      const response = await current.run(services, () => handle(request, env, { waitUntil() {} }));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) for await (const chunk of response.body) res.write(chunk);
      res.end();
    } catch (err) {
      // A page that closes in the middle of a request is part of several tests
      if (err?.code !== 'ECONNRESET') console.error(err);
      res.destroy();
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://localhost:${server.address().port}`;

  return {
    origin,
    /** Lets a new reader in, and answers the services that this reader has */
    admit(reader) {
      const services = createServices();
      servicesOf.set(reader, services);
      return services;
    },
    /** The reading spot as the library has it */
    savedSpot(paperId) {
      const row = sqlite.prepare('SELECT position_json, updated_at FROM papers WHERE id = ?').get(paperId);
      const spot = row?.position_json ? JSON.parse(row.position_json) : null;
      return { spot, updatedAt: row?.updated_at };
    },
    /** Makes every passage of a paper be recorded anew */
    forgetRecordings(paperId) {
      sqlite.prepare('DELETE FROM paper_audio WHERE paper_id = ?').run(paperId);
    },
    putFilm,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      sqlite.close();
    },
  };
}

function sendFile(pathname, res) {
  let file = path.join(DIST, path.normalize(pathname));
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

/* ------------------------------------------------------------ services */

/** For as long as the process lives, since the server may still have searches waiting when the tests are done */
function standInForServices() {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, options) => {
    const url = String(input?.url ?? input);
    if (url.startsWith('http://localhost:')) return realFetch(input, options);
    const services = current.getStore();
    if (!services) return new Response('', { status: 503 });
    if (/\/speech-to-text|\/audio\/transcriptions/.test(url)) {
      await wait(300);
      if (services.hears === null) return new Response('', { status: 500 });
      return Response.json({ text: services.hears });
    }
    if (/elevenlabs\.io\/.*\/with-timestamps/.test(url)) {
      const { text } = JSON.parse(options.body);
      services.recorded.push(['elevenlabs', text]);
      await wait(services.studioDelay);
      if (services.studioRefuses) return Response.json({}, { status: 401 });
      return record(text);
    }
    // Only a passage of a paper is asked for with the times of its words
    if (/openrouter\.ai\/.*\/audio\/speech/.test(url) && JSON.parse(options.body).timestamp_granularities) {
      const { input } = JSON.parse(options.body);
      services.recorded.push(['fish', input]);
      await wait(services.studioDelay);
      if (services.studioRefuses) return Response.json({}, { status: 401 });
      return recordAsFish(input);
    }
    if (/openrouter\.ai\/.*\/audio\/speech/.test(url)) {
      await wait(100);
      const { model } = JSON.parse(options.body);
      const isRefused = !services.aiSpeaks || (!services.fishSpeaks && model.startsWith('fish-audio/'));
      if (isRefused) return new Response('', { status: services.aiSpeaks ? 429 : 500 });
      services.spoken.push(model);
      return new Response(SHORT_SPEECH, { headers: { 'content-type': 'audio/mpeg' } });
    }
    if (/openrouter\.ai\/.*\/chat\/completions/.test(url)) {
      const { messages, stream } = JSON.parse(options.body);
      services.asked.push(messages);
      await wait(stream ? 50 : 300);
      if (services.aiRefuses) return Response.json({}, { status: services.aiRefuses });
      const answer = typeof services.answers === 'function' ? services.answers(messages) : services.answers;
      const { text = '', tools = [] } = typeof answer === 'string' ? { text: answer } : answer;
      return stream ? streamed(text, tools) : Response.json({ choices: [{ message: { content: text } }] });
    }
    return (await services.outside(url, options)) ?? nothingFound(url);
  };
}

/** About two seconds of the sample recording */
const SHORT_SPEECH = fs.readFileSync(path.join(SAMPLE_AUDIO, 'seg_1.mp3')).subarray(0, 16_000);

/** An answer that comes in pieces, as OpenRouter sends it */
function streamed(text, tools) {
  const id = crypto.randomUUID();
  const pieces = [
    ...(text.match(/[^]{1,9}/g) ?? []).map((content) => ({ content })),
    ...tools.map(([name, args], index) => ({
      tool_calls: [{ index, id: `${id}-${index}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }],
    })),
  ];
  const events = [
    ...pieces.map((delta) => JSON.stringify({ choices: [{ index: 0, delta }] })),
    JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: tools.length ? 'tool_calls' : 'stop' }] }),
    '[DONE]',
  ];
  const body = new ReadableStream({
    async pull(controller) {
      const event = events.shift();
      if (!event) return controller.close();
      await wait(8);
      controller.enqueue(new TextEncoder().encode(`data: ${event}\n\n`));
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

/** An archive that has no papers on the subject. Anything else is not there. */
function nothingFound(url) {
  if (url.startsWith('https://export.arxiv.org/api/query')) return new Response('<feed></feed>');
  if (url.startsWith('https://huggingface.co/api/daily_papers')) return Response.json([]);
  if (/^https:\/\/(www\.ebi\.ac\.uk|api\.crossref\.org)\//.test(url)) return Response.json({});
  return new Response('', { status: 404 });
}

const timings = JSON.parse(fs.readFileSync(path.join(SAMPLE_AUDIO, 'timings.json'), 'utf8'));

/** A recording of something else, for the text to be spread evenly over */
function clipFor(text) {
  const clip = `seg_${text.length % 10}`;
  return { seconds: timings[clip].durationMs / 1000, sound: fs.readFileSync(path.join(SAMPLE_AUDIO, `${clip}.mp3`)).toString('base64') };
}

/** Fish times the words as they are written, without their punctuation. */
function recordAsFish(text) {
  const { seconds, sound } = clipFor(text);
  const words = text.split(/\s+/).filter(Boolean);
  const at = (i) => (i / words.length) * seconds;
  return Response.json({
    audio: sound,
    media_type: 'audio/mpeg',
    words: words.map((word, i) => ({ text: word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), start: at(i), end: at(i + 1) })),
  });
}

/** In the shape ElevenLabs answers with */
function record(text) {
  const { seconds, sound } = clipFor(text);
  // Numbers are timed as said in full, as the real service does
  const characters = text.replace(/(\d),(\d+)/g, '$1 thousand $2').split('');
  const at = (i) => (i / characters.length) * seconds;
  return Response.json({
    audio_base64: sound,
    normalized_alignment: {
      characters,
      character_start_times_seconds: characters.map((_, i) => at(i)),
      character_end_times_seconds: characters.map((_, i) => at(i + 1)),
    },
  });
}
