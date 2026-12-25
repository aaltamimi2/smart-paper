// The server side of calls: saving them, and passing speech and thinking on without giving a key away.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, test } from 'node:test';
import { cleanKeyterms, handleCall } from '../cloudflare/call.js';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { queryWords } from '../server/literature.js';

const SCHEMA = fs.readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8');
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function createLibrary() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA);
  const statement = (sql, bound = []) => ({
    bind: (...args) => statement(sql, args),
    first: async () => sqlite.prepare(sql).get(...bound) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...bound) }),
    run: async () => ({ meta: { changes: sqlite.prepare(sql).run(...bound).changes } }),
  });
  const env = {
    DB: { prepare: (sql) => statement(sql), batch: async (list) => Promise.all(list.map((s) => s.run())) },
    BLOBS: { get: async () => null, put: async () => {}, delete: async () => {} },
  };
  const handler = createWorkerHandler({
    verifyAuth: async (request) => {
      const email = request.headers.get('x-who');
      return email ? { ok: true, user: { uid: email, email } } : { ok: false, status: 401, error: 'Sign in.' };
    },
  });
  return async (method, path, body, who = 'a@x.y') => {
    const response = await handler(
      new Request(`http://localhost${path}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(who ? { 'x-who': who } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
      env
    );
    return { status: response.status, data: await response.json().catch(() => null) };
  };
}

const paper = (id) => ({ id, title: 'T', segments: [], chapters: [], sourceType: 'pdf', sourceRef: 'x.pdf' });
const turn = (text) => ({ id: 't1', role: 'user', via: 'voice', text, at: 1 });

test('a call is saved again and again, never by an older copy, and only for its owner', async () => {
  const send = createLibrary();
  const { data } = await send('POST', '/api/papers', { paper: paper('p1') });
  const paperId = data.id ?? data.paper?.id ?? 'p1';
  const at = Date.now() - 5000;
  const call = { startedAt: at, updatedAt: at, summary: '', turns: [turn('one')], findings: [] };
  const path = `/api/papers/${paperId}/calls/c1`;
  assert.equal((await send('PUT', path, call)).status, 200);
  assert.equal((await send('PUT', path, { ...call, updatedAt: at + 2000, turns: [turn('two')], endedAt: at + 2000 })).status, 200);
  await send('PUT', path, { ...call, updatedAt: at + 1000, turns: [turn('late')] });
  const saved = (await send('GET', `/api/papers/${paperId}/notebook`)).data.calls;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].turns[0].text, 'two');
  assert.equal(saved[0].endedAt, at + 2000);

  assert.equal((await send('PUT', path, call, 'b@x.y')).status, 404);
  assert.equal((await send('PUT', path, call, null)).status, 401);
  assert.equal((await send('PUT', path, { ...call, turns: 'x' })).status, 400);
  await send('DELETE', path, undefined, 'b@x.y');
  assert.equal((await send('GET', `/api/papers/${paperId}/notebook`)).data.calls.length, 1);
  await send('DELETE', path);
  assert.equal((await send('GET', `/api/papers/${paperId}/notebook`)).data.calls.length, 0);
});

const ask = (path, body, headers = {}, env = {}) => {
  const url = new URL(`http://localhost/api/call/${path}`);
  return handleCall(new Request(url, { method: 'POST', headers, body: body instanceof FormData ? body : JSON.stringify(body) }), url, env);
};

test('speech goes to ElevenLabs with its key, and to OpenRouter without one', async () => {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push([new URL(url).host, init]);
    return /transcri|speech-to/.test(String(url)) ? Response.json({ text: ' Hello ' }) : new Response('sound');
  };
  const form = () => {
    const data = new FormData();
    data.set('audio', new Blob([new Uint8Array(1044)]), 'speech.wav');
    data.set('keyterms', 'MACE\n<b>eads\nMACE');
    return data;
  };
  const both = { 'x-elevenlabs-key': 'eleven', 'x-openrouter-key': 'router' };
  assert.deepEqual(await (await ask('listen', form(), both)).json(), { text: 'Hello' });
  assert.deepEqual(await (await ask('listen', form(), { 'x-openrouter-key': 'router' })).json(), { text: 'Hello' });
  await ask('speak', { text: 'Hi.' }, both);
  await ask('speak', { text: 'Hi.' }, {}, { OPENROUTER_API_KEY: 'secret' });
  assert.deepEqual(sent.map(([host]) => host), ['api.elevenlabs.io', 'openrouter.ai', 'api.elevenlabs.io', 'openrouter.ai']);
  assert.equal(sent[0][1].body.get('file').size, 1000);
  assert.deepEqual(sent[0][1].body.getAll('keyterms'), ['MACE', 'beads']);
  assert.equal(sent[3][1].headers.Authorization, 'Bearer secret');
  await ask('speak', { text: 'Hi.' }, {}, { OPENROUTER_API_KEY: 'router', ELEVENLABS_CALL_KEY: 'for calls' });
  assert.equal(sent[4][1].headers['xi-api-key'], 'for calls');
  await assert.rejects(ask('speak', { text: 'Hi.' }), { status: 400 });
});

test('OpenRouter takes over when ElevenLabs has no credit left', async () => {
  globalThis.fetch = async (url) => (/elevenlabs/.test(String(url)) ? new Response('', { status: 401 }) : new Response('sound'));
  const response = await ask('speak', { text: 'Hi.' }, { 'x-elevenlabs-key': 'e', 'x-openrouter-key': 'o' });
  assert.equal(await response.text(), 'sound');
  await assert.rejects(ask('speak', { text: 'Hi.' }, { 'x-elevenlabs-key': 'e' }), { status: 502 });
});

test('a refusal says what to do, without the key that the service may repeat', async () => {
  globalThis.fetch = async () => Response.json({ error: 'bad key sk-secret' }, { status: 401 });
  const messages = [{ role: 'user', content: 'Hi' }];
  await assert.rejects(ask('think', { messages }, { 'x-openrouter-key': 'sk-secret' }), (err) => /key/.test(err.message) && !/sk-secret/.test(err.message));
  await assert.rejects(ask('think', { messages: [] }, { 'x-openrouter-key': 'k' }), { status: 400 });
});

test('words that a search would read as commands are left out', () => {
  assert.deepEqual(cleanKeyterms('a\nReLU\nReLU\none two three four five six'), ['ReLU']);
  const words = queryWords('Does the MACE model AND "water" (NOT ice) fail?');
  assert.ok(words.includes('MACE') && words.includes('water'));
  assert.ok(!words.some((w) => /["()]|^(AND|NOT|the)$/.test(w)));
});

test('Fish speaks in calls, and the next voice takes over at once when it can’t', async (t) => {
  const warn = console.warn;
  console.warn = () => {};
  const fishVoiceId = '536d3a5e000945adb7038665781a4aca';
  const keys = { 'x-openrouter-key': 'o' };
  const models = [];
  let fish = () => new Response('fish');
  globalThis.fetch = async (_url, init) => {
    const { model } = JSON.parse(init.body);
    models.push(model);
    return model === 'fish-audio/s3-pro:free' ? fish(init) : new Response('other');
  };
  const speak = async (body) => {
    const response = await ask('speak', { text: 'Hi [there].', ...body }, keys);
    return [await response.text(), response.headers.get('X-Voice')];
  };
  assert.deepEqual(await speak({ fishVoiceId }), ['fish', 'fish']);
  assert.deepEqual(await speak({}), ['other', null]);
  fish = () => new Response('', { status: 429 });
  assert.deepEqual(await speak({ fishVoiceId }), ['other', null]);
  // It never answers, until it is told to stop
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { promise: fishAsked, resolve: onFishAsked } = Promise.withResolvers();
  fish = ({ signal }) => {
    onFishAsked(signal);
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  };
  const spoken = speak({ fishVoiceId });
  const signal = await fishAsked;
  t.mock.timers.tick(2499);
  assert.equal(signal.aborted, false, 'it has two and a half seconds');
  t.mock.timers.tick(1);
  assert.equal(signal.aborted, true, 'and no longer');
  assert.deepEqual(await spoken, ['other', null]);
  assert(models.every((m) => /^(fish-audio\/s3-pro:free|hexgrad\/kokoro-82m)$/.test(m)));
  console.warn = warn;
});
