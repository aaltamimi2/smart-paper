// What is deleted goes whole, and nothing goes before the library has let go of it

import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createCloudflareStore } from '../cloudflare/store.js';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { createBlobs, createDatabase } from './support/storage.js';

const ME = 'me@x.y';
let env, blobs, store, isDatabaseDown, isStoreDown;

beforeEach(async () => {
  isDatabaseDown = isStoreDown = false;
  blobs = createBlobs();
  const { DB } = createDatabase((statements) => {
    if (isDatabaseDown && statements.some((sql) => sql.startsWith('DELETE'))) throw new Error('D1 is down');
  });
  const remove = async (key) => {
    if (isStoreDown) throw new Error('KV is down');
    return blobs.delete(key);
  };
  env = { DB, BLOBS: { ...blobs, delete: remove } };
  store = createCloudflareStore(env);
  // Long enough to be kept as a file
  const segments = Array.from({ length: 900 }, (_, index) => ({ id: `seg_${index}`, index, spokenText: 'Honey settles slowly. '.repeat(60), displayMarkdown: 'Honey settles slowly. '.repeat(60) }));
  await store.savePaper(ME, { id: 'p', title: 'Gels', sourceType: 'pdf', sourceRef: 'gels.pdf', segments, createdAt: 1, updatedAt: 1 });
  await record('seg_1');
});

const record = (segmentId) =>
  store.saveAudioChunk(ME, { paperId: 'p', segmentId, voiceId: 'v', modelId: 'm', mimeType: 'audio/mpeg', audioBase64: 'c291bmQ=', durationMs: 500, createdAt: 1 });
const handler = createWorkerHandler({ verifyAuth: async () => ({ ok: true, user: { uid: ME } }) });

/** Answers the status, and what was logged as an error */
async function deletePaper(t) {
  const { mock } = t.mock.method(console, 'error', () => {});
  const tasks = [];
  const { status } = await handler(new Request('http://localhost/api/papers/p', { method: 'DELETE' }), env, { waitUntil: (task) => tasks.push(task) });
  await Promise.all(tasks);
  return { status, said: mock.calls.map((c) => c.arguments[0]).join() };
}

test('a paper that could not be deleted is still there with its text and sound', async (t) => {
  const before = [...blobs.kept.keys()];
  assert.equal(before.length, 2);
  isDatabaseDown = true;
  assert.equal((await deletePaper(t)).status, 500);
  assert.deepEqual([...blobs.kept.keys()], before);
  const [paper] = await store.getPapersById(ME, ['p']);
  assert.equal(paper.segments.length, 900);

  isDatabaseDown = false;
  assert.equal((await deletePaper(t)).status, 200);
  assert.deepEqual([...blobs.kept.keys()], []);
  assert.deepEqual(await store.listPaperSummaries(ME), []);
});

test('files that could not be deleted are told in the log, and the paper is gone', async (t) => {
  isStoreDown = true;
  const { status, said } = await deletePaper(t);
  assert.equal(status, 200);
  assert.match(said, /^3 of 3 files could not be deleted/);
  assert.deepEqual(await store.listPaperSummaries(ME), []);
});

test('the recordings of a video go when a new one has taken its place', async () => {
  const names = () => [...blobs.kept.keys()].map((key) => key.match(/p__(.+)__v__m/)?.[1]).filter(Boolean).sort();
  const film = async (madeAt, scenes) => {
    const { turn } = await store.beginFilmTurn(ME, 'p', 1000);
    await store.endFilmTurn(ME, 'p', turn, { madeAt, scenes });
  };
  await film(17, []);
  for (const segment of ['film-17-0', 'film-17-1', 'film-171-0']) await record(segment);
  // A turn that has ended, or ends without a video, changes nothing
  await store.endFilmTurn(ME, 'p', 1, { madeAt: 171, scenes: [] });
  await store.endFilmTurn(ME, 'p', (await store.beginFilmTurn(ME, 'p', 1000)).turn);
  assert.deepEqual(names(), ['film-17-0', 'film-17-1', 'film-171-0', 'seg_1']);

  await film(171, []);
  assert.deepEqual(names(), ['film-171-0', 'seg_1']);
});
