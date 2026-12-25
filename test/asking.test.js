// A question about a paper or a project against a database: how often it goes there, and what it reads and keeps

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, test } from 'node:test';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { nextEdition } from '../src/lib/again/edition.ts';

const SCHEMA = fs.readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8');
const realFetch = globalThis.fetch;
let env, sqlite, beforeTrip, trips, told, whileAnswering;

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA);
  beforeTrip = async () => {};
  trips = 0;
  const trip = async (work) => {
    trips += 1;
    await beforeTrip();
    return work();
  };
  const runNow = (sql, bound) => {
    const prepared = sqlite.prepare(sql);
    return /^SELECT/.test(sql) ? { results: prepared.all(...bound) } : { meta: { changes: prepared.run(...bound).changes } };
  };
  const statement = (sql, bound = []) => ({
    now: () => runNow(sql, bound),
    bind: (...args) => statement(sql, args),
    first: () => trip(() => sqlite.prepare(sql).get(...bound) ?? null),
    all: () => trip(() => ({ results: sqlite.prepare(sql).all(...bound) })),
    run: () => trip(() => runNow(sql, bound)),
  });
  const kept = new Map();
  env = {
    DB: {
      prepare: (sql) => statement(sql),
      // One trip, and all or nothing, as on Cloudflare
      batch: (list) =>
        trip(() => {
          sqlite.exec('BEGIN');
          try {
            const results = list.map((s) => s.now());
            sqlite.exec('COMMIT');
            return results;
          } catch (err) {
            sqlite.exec('ROLLBACK');
            throw err;
          }
        }),
    },
    BLOBS: { get: async (key) => kept.get(key) ?? null, put: async (key, value) => void kept.set(key, value), delete: async (key) => void kept.delete(key) },
    OPENROUTER_API_KEY: 'stand-in',
  };
  told = [];
  whileAnswering = () => {};
  globalThis.fetch = async (_url, { body }) => {
    told.push(JSON.parse(body).messages);
    whileAnswering();
    return Response.json({ choices: [{ message: { content: 'Because of the salt [S1].' } }] });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const handler = createWorkerHandler({ verifyAuth: async (request) => ({ ok: true, user: { uid: request.headers.get('x-who') } }), notesWait: 0 });
async function api(path, method = 'GET', body = undefined, who = 'me@x.y') {
  const request = new Request(`http://localhost/api/${path}`, { method, headers: { 'x-who': who }, body: body && JSON.stringify(body) });
  const response = await handler(request, env, { waitUntil() {} });
  return { status: response.status, ...(await response.json()) };
}

const TEXTS = ['Downloaded from a journal on 3 May', 'Gels made in salt water hold their shape for longer.', 'The curves are alike during the first twenty hours of drying.'];
const paperOf = (texts, more) => ({
  id: 'p', title: 'Salted gels', authors: '', venue: '', abstract: '', sourceType: 'pdf', sourceRef: 'gels.pdf', pageCount: 2, chapters: [], createdAt: 1, updatedAt: 1,
  segments: texts.map((text, index) => ({ id: `s${index}`, index, type: 'prose', chapterTitle: 'Results', displayText: text, spokenText: text })),
  ...more,
});
async function addPaper(paper = paperOf(TEXTS)) {
  await api('papers', 'POST', { paper });
  await api('papers/p/notes/n', 'PUT', { quote: 'first twenty hours', note: 'Why twenty?', place: { from: [2, 5], to: [2, 7] } });
}
const ask = (more, who) => api('ask', 'POST', { question: 'Why do they last?', paperId: 'p', paperTitle: 'Salted gels', segmentIndex: 2, ...more }, who);
const changed = (project) => sqlite.prepare('SELECT updated_at FROM projects WHERE id = ?').get(project).updated_at;

test('a question goes to the database twice before the model and once after it', async () => {
  await addPaper();
  await api('projects', 'POST', { id: 'a', name: 'Gels' });
  await api('projects/a/papers/p', 'PUT');
  sqlite.exec('UPDATE projects SET updated_at = 1');

  let before;
  whileAnswering = () => (before = trips);
  trips = 0;
  const { exchange } = await ask();
  assert.deepEqual([before, trips - before], [2, 1]);
  // It is kept as it was answered, and the project's notes on GitHub are now behind
  assert.deepEqual((await api('papers/p/notebook')).exchanges, [exchange]);
  assert.ok(changed('a') > 1);

  sqlite.exec('UPDATE projects SET updated_at = 1');
  trips = 0;
  const across = await api('projects/a/ask', 'POST', { question: 'Why do they last?' });
  assert.equal(trips - before, 1);
  assert.deepEqual((await api('projects/a/notebook')).exchanges, [across.exchange]);
  assert.ok(changed('a') > 1);
});

test("a question about a paper that isn't in the reader's library is answered and not kept", async () => {
  await addPaper();
  for (const [more, who] of [[{ paperId: 'unknown' }], [{ paperId: 'no/such id' }], [{ paperId: undefined }], [{}, 'you@x.y']]) {
    assert.deepEqual(await ask(more, who), { status: 200, answer: 'Because of the salt [S1].' });
    assert.match(told.at(-1)[0].content, /what fits the question best:\n\(not available\)/);
    assert.doesNotMatch(told.at(-1)[0].content, /Why twenty/);
  }
  assert.equal(sqlite.prepare('SELECT count(*) AS n FROM exchanges').get().n, 0);
});

test('whenever the paper is read again, a question and its notes are about one and the same text', async () => {
  const next = paperOf([TEXTS[1], TEXTS[2]], { readBy: { from: 'pdf', version: 1 } });
  const readAgain = async () => {
    const { paper, moves } = nextEdition((await api('papers?ids=p')).papers[0], next, []);
    assert.equal((await api('papers/p/text', 'PUT', { from: moves.from, text: paper, moves })).status, 200);
  };
  const said = async (when) => {
    await api('papers/p', 'DELETE');
    await addPaper();
    let left = when;
    beforeTrip = async () => {
      if (left-- > 0) return;
      beforeTrip = async () => {};
      await readAgain();
    };
    await ask();
    beforeTrip = async () => {};
    return told.at(-1)[0].content;
  };
  const ofNew = await said(0);
  const ofOld = await said(Infinity);
  for (const [text, first] of [[ofOld, TEXTS[0]], [ofNew, TEXTS[1]]]) {
    assert.ok(text.includes(`best:\n(Results) ${first}`));
    assert.match(text, /\(on the passage they are at\) highlighted "first twenty hours"/);
  }
  for (let when = 1; when < 8; when++) assert.ok([ofOld, ofNew].includes(await said(when)), `read again at trip ${when}`);
});
