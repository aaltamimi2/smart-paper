// How the app has a film made: it asks once, and the film's room does the rest, also when nobody asks again.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { drawParts } from '../cloudflare/filmDrawings.js';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { createFilms } from './support/films.js';
import { filmAi, gelPaper } from './support/gel.js';
import { createBlobs, createDatabase } from './support/storage.js';

const KEY = 'stand-in-key';
const realFetch = globalThis.fetch;
let env, sqlite, ai, asked, hold;

/** `options` are those of a room */
async function begin(options, more) {
  const database = createDatabase();
  sqlite = database.sqlite;
  const storage = { DB: database.DB, BLOBS: createBlobs() };
  env = { ...storage, FILMS: createFilms(storage, { draw: drawParts, newsMs: 300, restsMs: [5, 5], ...options }) };
  await api('papers', 'POST', { paper: gelPaper(more) });
}

beforeEach(async () => {
  [ai, asked, hold] = [filmAi(), [], null];
  globalThis.fetch = async (_url, { headers, body }) => {
    asked.push(headers.Authorization);
    await hold;
    const answer = ai(JSON.parse(body).messages);
    return answer instanceof Response ? answer : Response.json({ choices: [{ message: { content: answer } }] });
  };
  await begin();
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const handler = createWorkerHandler({ verifyAuth: async () => ({ ok: true, user: { uid: 'me@x.y' } }) });
async function api(path, method = 'GET', body = undefined, headers = {}) {
  const response = await handler(new Request(`http://localhost/api/${path}`, { method, headers, body: body && JSON.stringify(body) }), env);
  return { status: response.status, ...(await response.json()) };
}
const look = () => api('papers/gel/film');
const ask = (body = {}, headers = { 'x-openrouter-key': KEY }) => api('papers/gel/film', 'POST', { provider: 'openrouter', ...body }, headers);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(isSo, what) {
  for (let i = 0; i < 400; i++) {
    const answer = await isSo();
    if (answer) return answer;
    await wait(5);
  }
  throw new Error(`It didn’t come to this: ${what}`);
}
const ready = () => until(async () => (await look()).film, 'the film is ready');
const kept = () => JSON.stringify(sqlite.prepare('SELECT * FROM paper_films').all());

test('a film is finished when the app asked once and was closed', async () => {
  const { film, progress } = await ask();
  assert.equal(film, null);
  assert.ok(progress.done > 0 && progress.doing);
  const made = await ready();
  assert.equal(ai.steps.filter((s) => s.step === 'plan').length, 1);
  const paid = asked.length;
  assert.deepEqual((await ask()).film, made, 'asked again, it is there');
  assert.equal(asked.length, paid);
});

test('the app hears of every step, and how it ends', async () => {
  const heard = [];
  for (let answer; !answer?.film; heard.push(answer)) answer = await ask();
  assert.ok(heard.length > 3, `${heard.length} answers`);
  const done = heard.slice(0, -1).map((a) => a.progress.done);
  assert.deepEqual(done, done.toSorted((a, b) => a - b));
});

test('whoever asks meanwhile follows the same film, also without a key', async () => {
  let release;
  hold = new Promise((resolve) => (release = resolve));
  void ask();
  await until(() => asked.length, 'the AI is asked');
  assert.deepEqual((await ask({}, {})).progress, { done: 0.02, doing: 'Reading the paper' }, 'an answer comes before the request gets too long');
  const [second, third] = [ask(), ask({}, {})];
  release();
  const { progress } = await second;
  assert.ok(progress.done > 0.02);
  assert.deepEqual((await third).progress, progress);
  await ready();
  assert.equal(ai.steps.filter((s) => s.step === 'plan').length, 1);
});

test('without a key nothing is begun, and the preview says why it has none', async () => {
  const refused = await ask({}, {});
  assert.equal(refused.status, 400);
  assert.match(refused.error, /needs an AI key/);
  const { askForFilm } = await import('../cloudflare/film.js');
  const store = { getFilm: async () => ({ film: null, work: null }) };
  await assert.rejects(askForFilm({ store, paperId: 'gel', headers: new Headers(), env: { ...env, AGENT_PREVIEW_HOST: 'true' } }), { status: 400, message: /none on purpose/ });
  assert.deepEqual([asked.length, (await look()).progress], [0, null]);
});

test('the key goes to the AI and is never kept', async () => {
  await ask();
  assert.equal(asked[0], `Bearer ${KEY}`);
  assert.ok(!kept().includes(KEY));
  await ready();
  assert.ok(!kept().includes(KEY));
});

test('the reader’s own document is sent only when they said so', async () => {
  await begin({}, { sourceRef: 'draft.docx' });
  assert.equal((await ask()).status, 403);
  assert.equal(asked.length, 0);
  assert.equal((await ask({ ownDocument: true })).status, 200);
  await ready();
});

test('when the AI can’t be reached for a while, it goes on by itself', async () => {
  let failures = 5;
  ai = filmAi({ before: ({ step }) => (step === 'plan' && failures-- > 0 ? new Response('', { status: 503 }) : undefined) });
  await ask();
  await ready();
  assert.equal(failures, -1);
});

test('when the AI stays away, it gives up and says why', async () => {
  ai = filmAi({ before: ({ step }) => (step === 'study' ? new Response('', { status: 503 }) : undefined) });
  let answer = await ask();
  for (let i = 0; answer.status === 200 && i < 50; i++) answer = await ask();
  assert.equal(answer.status, 502);
  assert.equal(ai.steps.filter((s) => s.step === 'study').length, 12, 'three tries when it came up, three by themselves, and three after each of two rests');
});

test('why it stopped is told to whoever asks next, and then it is tried again', async () => {
  ai = filmAi({ before: ({ step }) => (step === 'study' ? new Response('', { status: 402 }) : undefined) });
  await ask();
  await until(() => ai.steps.some((s) => s.step === 'study'), 'the credit is used up');
  await wait(20);
  const paid = asked.length;
  const told = await ask();
  assert.equal(told.status, 502);
  assert.match(told.error, /no credit/);
  assert.equal(asked.length, paid, 'nothing was tried for that');
  ai = filmAi();
  assert.equal((await ask()).status, 200);
  await ready();
  assert.equal(ai.steps.filter((s) => s.step === 'plan' || s.step === 'look').length, 0, 'what was done is kept');
});

test('a room that is closed on the way loses the key, and the film goes on when the app asks again', async () => {
  let isHeld = false;
  ai = filmAi({ before: ({ step }) => (step === 'study' ? 'never' : undefined) });
  const answer = globalThis.fetch;
  globalThis.fetch = async (...request) => {
    const response = await answer(...request);
    if (!/"never"/.test(await response.clone().text())) return response;
    isHeld = true;
    return new Promise(() => {});
  };
  await ask();
  await until(() => isHeld, 'it is in the middle');
  env.FILMS.close();
  // As after the time that a turn may take
  sqlite.prepare('UPDATE paper_films SET busy_until = 0').run();
  const { progress } = await look();
  assert.ok(progress.done > 0.1, 'what was done is still there');
  assert.equal((await ask({}, {})).status, 400);

  ai = filmAi();
  await ask();
  await ready();
  assert.equal(ai.steps.filter((s) => s.step === 'plan' || s.step === 'look').length, 0);
});

test('a room that does not answer is no failure, because the next one goes on', async () => {
  const { FILMS } = env;
  env.FILMS = { idFromName: String, get: () => ({ fetch: async () => { throw new Error('Durable Object reset because its code was updated.'); } }) };
  const { status, progress } = await ask();
  assert.deepEqual([status, progress.done], [200, 0.02]);
  env.FILMS = FILMS;
  await ask();
  await ready();
});

test('a paper that is deleted in the middle ends its film', async () => {
  let release;
  hold = new Promise((resolve) => (release = resolve));
  const answer = ask();
  await until(() => asked.length, 'the AI is asked');
  await api('papers/gel', 'DELETE');
  release();
  assert.equal((await answer).status, 404);
  const paid = asked.length;
  await wait(30);
  assert.equal(asked.length, paid);
  assert.equal(kept(), '[]');
});

test('a long film goes on past the time that Cloudflare gives a room at once', async () => {
  await begin({ runMs: 1 });
  await ask();
  await ready();
});

test('a film that never ends is stopped', async () => {
  let steps = 0;
  await begin({ takeStep: async () => (steps++, { film: null, progress: { done: 0.5, doing: 'Checking' } }) });
  let answer = await ask();
  for (let i = 0; answer.status === 200 && i < 700; i++) answer = await ask();
  assert.match(answer.error, /much longer/);
  assert.ok(steps < 600, `${steps} steps`);
});
