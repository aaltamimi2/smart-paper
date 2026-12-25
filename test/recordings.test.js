// A recording of a passage goes into the library on its way to the page, and the page always gets its sound

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, test } from 'node:test';
import { createWorkerHandler } from '../cloudflare/worker.js';

const SCHEMA = fs.readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8');
const VOICE = '536d3a5e000945adb7038665781a4aca';
const SOUND = 'c291bmQ=';
const realFetch = globalThis.fetch;
const realWarn = console.warn;

let env, sqlite, kept, puts, tasks, whileRecording, isStoreDown, isDatabaseDown;

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA);
  [kept, puts, tasks] = [new Map(), [], []];
  isStoreDown = isDatabaseDown = false;
  whileRecording = async () => {};
  const statement = (sql, bound = []) => ({
    bind: (...args) => statement(sql, args),
    first: async () => sqlite.prepare(sql).get(...bound) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...bound) }),
    run: async () => {
      if (isDatabaseDown && sql.includes('paper_audio')) throw new Error('D1 is down');
      return { meta: { changes: sqlite.prepare(sql).run(...bound).changes } };
    },
  });
  env = {
    OPENROUTER_API_KEY: 'key',
    ELEVENLABS_API_KEY: 'key',
    DB: {
      prepare: (sql) => statement(sql),
      batch: async (list) => {
        for (const s of list) await s.run();
      },
    },
    BLOBS: {
      get: async (key) => kept.get(key) ?? null,
      put: async (key, value) => {
        if (isStoreDown) throw new Error('KV is down');
        puts.push(key);
        kept.set(key, value);
      },
      delete: async (key) => void kept.delete(key),
    },
  };
  globalThis.fetch = async (url) => {
    await whileRecording();
    if (String(url).includes('elevenlabs')) {
      return Response.json({ audio_base64: SOUND, alignment: { characters: ['H', 'i'], character_start_times_seconds: [0, 0.2], character_end_times_seconds: [0.2, 0.5] } });
    }
    return Response.json({ audio: SOUND, words: [{ text: 'Hi', start: 0, end: 0.5 }] });
  };
  console.warn = () => {};
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.warn = realWarn;
});

const handler = createWorkerHandler({ verifyAuth: async (request) => ({ ok: true, user: { uid: request.headers.get('x-who') ?? 'me@x.y' } }) });
async function api(path, method = 'GET', body = undefined, who = 'me@x.y') {
  const request = new Request(`http://localhost/api/${path}`, { method, headers: { 'x-who': who }, body: body && JSON.stringify(body) });
  const response = await handler(request, env, { waitUntil: (task) => tasks.push(task) });
  return { status: response.status, ...(await response.json()) };
}

const addPaper = (id, who) => api('papers', 'POST', { paper: { id, title: 'Gels', sourceType: 'pdf', sourceRef: 'gels.pdf', status: 'ready', segments: [], createdAt: 1, updatedAt: 1 } }, who);
const PASSAGE = { text: 'Hi', voiceId: VOICE, modelId: 's3-pro', paperId: 'p', segmentId: 'seg_1' };
const record = (more, service = 'fish') => api(`tts/${service}`, 'POST', { ...PASSAGE, ...more });
const rows = () => sqlite.prepare('SELECT * FROM paper_audio').all();
/** The page has its sound, and knows that it has to send it itself */
function assertOnlySound(answer) {
  assert.deepEqual([answer.status, answer.audioBase64, answer.durationMs], [200, SOUND, 500]);
  assert(!('saved' in answer));
}

for (const service of ['fish', 'elevenlabs']) {
  test(`${service}: a passage is saved with its sound, under the name that it has when the page sends it`, async () => {
    await addPaper('p');
    const answer = await record({}, service);
    assert.deepEqual([answer.status, answer.audioBase64, answer.durationMs], [200, SOUND, 500]);
    assert.equal(puts.length, 1);
    const { audio } = await api(`papers/p/audio?voiceId=${VOICE}`);
    assert.equal(audio.seg_1.id, answer.saved.id);
    assert.deepEqual([audio.seg_1.modelId, audio.seg_1.durationMs, audio.seg_1.wordTimings], [PASSAGE.modelId, 500, answer.wordTimings]);
    assert.equal((await api(`papers/p/audio/${answer.saved.id}`)).audioBase64, SOUND);

    const { status: _, saved, ...sound } = answer;
    assert.equal((await api('papers/p/audio', 'PUT', { ...PASSAGE, ...sound })).id, saved.id);
    assert.equal(rows().length, 1);
  });
}

test('a passage of a film is saved with its paper', async () => {
  await addPaper('p');
  assert((await record({ segmentId: 'film-17-0' })).saved);
  assert.equal(rows()[0].segment_id, 'film-17-0');
});

test('a page that does not say which passage it is gets the sound, and nothing is saved', async () => {
  await addPaper('p');
  for (const service of ['fish', 'elevenlabs']) {
    assertOnlySound(await record({ paperId: undefined, segmentId: undefined }, service));
    assertOnlySound(await record({ segmentId: undefined }, service));
  }
  assert.deepEqual([rows(), puts], [[], []]);
});

test("nothing is saved for a paper that isn't the reader's, or for a made-up one", async () => {
  await addPaper('p');
  await addPaper('theirs', 'you@x.y');
  for (const paperId of ['theirs', 'nobodys', '../p', { a: 1 }]) assertOnlySound(await record({ paperId }));
  assertOnlySound(await record({ segmentId: 'a b/c' }));
  assert.deepEqual([rows(), puts], [[], []]);
});

test('a paper that is deleted while its passage is made leaves nothing behind', async () => {
  await addPaper('p');
  whileRecording = () => api('papers/p', 'DELETE');
  assertOnlySound(await record());
  assert.deepEqual([rows(), puts], [[], []]);
});

test('the sound comes without `saved` when it could not be kept, and the page can send it', async () => {
  await addPaper('p');
  isStoreDown = true;
  assertOnlySound(await record());
  assert.deepEqual(rows(), []);
  isStoreDown = false;
  isDatabaseDown = true;
  assertOnlySound(await record());
  assert.deepEqual(rows(), []);
  isDatabaseDown = false;
  assert.equal((await api('papers/p/audio', 'PUT', { ...PASSAGE, audioBase64: SOUND })).status, 201);
  assert.deepEqual([rows().length, kept.size], [1, 1]);
});

test("the agents' copy saves as the main site does, and a link to a single paper does not", async () => {
  await addPaper('p');
  const links = { library: {}, paper: { paperId: 'p' } };
  for (const [scope, more] of Object.entries(links)) {
    const { link } = await api('preview-links', 'POST', { scope, ...more });
    const headers = { 'x-preview-token': link.token };
    const request = new Request('http://localhost/api/tts/fish', { method: 'POST', headers, body: JSON.stringify({ ...PASSAGE, segmentId: scope }) });
    const response = await handler(request, { ...env, AGENT_PREVIEW_HOST: 'true', ALLOWED_EMAILS: 'me@x.y' }, {});
    assert.equal(response.status, scope === 'library' ? 200 : 401);
  }
  assert.deepEqual(rows().map((r) => [r.owner_id, r.segment_id]), [['me@x.y', 'library']]);
});

test('a refused passage is not saved', async () => {
  await addPaper('p');
  assert.equal((await record({ voiceId: 'no voice' })).status, 400);
  assert.deepEqual([rows(), puts], [[], []]);
});

test('a recording is finished and kept when the page is gone', async () => {
  await addPaper('p');
  let finish;
  whileRecording = () => new Promise((resolve) => (finish = resolve));
  void record();
  while (!finish) await new Promise(setImmediate);
  assert.equal(tasks.length, 1, 'nothing keeps the worker going');
  finish();
  await tasks[0];
  assert.equal(rows().length, 1);
});
