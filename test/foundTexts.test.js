// The texts of papers that a search found stay in KV for the questions after it, with the search, the archives and
// Cloudflare's limits as they are: a request that has answered goes on only with what it handed to `waitUntil`.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { pauses } from '../server/archives.js';
import { askAi, askArchives, stepOf } from './support/literature.js';
import { createBlobs, createDatabase } from './support/storage.js';

const KEY = 'found-text/v1/PMC7';
const TEXT = /In DOPC the bending modulus did not change/;
const UNREAD = /\(Its text could not be read\.\)/;
const PAPER = {
  id: 'open',
  title: 'Sterols in membranes',
  authors: 'Z. Author',
  segments: [{ id: 0, type: 'prose', displayText: 'The bending modulus of DPPC doubled in our own runs.', spokenText: '', words: [] }],
  chapters: [],
  sourceType: 'pdf',
  sourceRef: 'main.pdf',
};

const realFetch = globalThis.fetch;
pauses.wait = async () => {};
let env, sqlite, handler, handedOver, downloads, archive, asked;

beforeEach(async () => {
  const database = createDatabase();
  sqlite = database.sqlite;
  env = { DB: database.DB, BLOBS: createBlobs() };
  handler = createWorkerHandler({ verifyAuth: async () => ({ ok: true, user: { uid: 'a@x.y', email: 'a@x.y' } }) });
  handedOver = [];
  downloads = [];
  asked = [];
  archive = (url) => askArchives(url);
  globalThis.fetch = async (url, init) => {
    const { hostname, pathname } = new URL(url);
    if (hostname === 'openrouter.ai') {
      const { messages } = JSON.parse(init.body);
      asked.push({ step: stepOf(messages), rules: messages[0].content, text: messages[1].content });
      return Response.json({ choices: [{ message: { content: askAi(messages) } }] });
    }
    if (!pathname.endsWith('/fullTextXML')) return askArchives(url);
    downloads.push(pathname.match(/PMC\d+/)[0]);
    return archive(url);
  };
  await send('POST', '/api/papers', { paper: PAPER });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.timers.reset();
});

async function send(method, path, body) {
  const headers = { 'Content-Type': 'application/json', 'x-openrouter-key': 'k' };
  const request = new Request(`http://localhost${path}`, { method, headers, body: JSON.stringify(body) });
  const response = await handler(request, env, { waitUntil: (work) => void handedOver.push(work) });
  const data = await response.json();
  assert.ok(response.ok, data.error);
  return data;
}

async function search() {
  await send('POST', '/api/research', { id: 'r1', question: 'Does cholesterol stiffen membranes?', paperId: 'open' });
  for (let i = 0; i < 8; i++) if ((await send('POST', '/api/research/r1', {})).research.isDone) return;
  assert.fail('It never finished.');
}

/** A search that is finished, and whose texts nobody kept */
function searched(papers) {
  const result = { answer: 'A', looked: 9, missed: [], papers: papers.map((p, i) => ({ key: `S${i + 1}`, title: `Study number ${i + 1} of sterols`, why: 'It fits.', ...p })) };
  sqlite.prepare("INSERT INTO research (id, owner_id, question, paper_id, result_json, created_at) VALUES ('r1', 'a@x.y', 'Q', 'open', ?, 1)").run(JSON.stringify(result));
}

/** What the AI gets to read for a question about the found papers */
async function askAbout() {
  await send('POST', '/api/ask', { question: 'Which of these computed a bending modulus?', paperId: 'open', foundIn: 'r1' });
  return asked.at(-1).rules;
}

const count = (text, pattern) => text.match(new RegExp(pattern, 'g'))?.length ?? 0;

async function until(isSo) {
  for (let i = 0; i < 500 && !isSo(); i++) await new Promise((resolve) => setImmediate(resolve));
  assert.ok(isSo());
}

/** A download that waits for `finish` */
function hang() {
  let finish;
  const waiting = new Promise((resolve) => (finish = resolve));
  archive = async (url) => {
    await waiting;
    return askArchives(url);
  };
  return finish;
}

test('questions about found papers read the text that the search kept, and download nothing', async () => {
  const { put, get } = env.BLOBS;
  const seconds = [];
  const reads = [];
  env.BLOBS.put = (key, value, options) => (seconds.push([key, options?.expirationTtl]), put(key, value, options));
  env.BLOBS.get = (key, type) => (reads.push(key), get(key, type));
  await search();
  await Promise.all(handedOver);
  assert.deepEqual(downloads, ['PMC7']);
  // KV would remember for a minute that it had nothing
  assert.deepEqual(reads.filter((key) => key.startsWith('found-text')), []);
  assert.deepEqual(seconds, [[KEY, 7 * 86_400]]);

  for (let i = 0; i < 2; i++) assert.match(await askAbout(), TEXT);
  assert.deepEqual(downloads, ['PMC7']);
});

test('more open papers than a search reads are kept by the first question, and those of the library are not', async () => {
  searched([{ paperId: 'open', title: PAPER.title, authors: PAPER.authors, open: 'PMC99' }, ...Array.from({ length: 9 }, (_, i) => ({ open: `PMC${i + 1}` }))]);
  const first = await askAbout();
  assert.match(first, /in their library\)[\s\S]+modulus of DPPC doubled in our own runs/);
  assert.equal(count(first, TEXT.source), 7);
  await Promise.all(handedOver);
  const opened = [1, 2, 3, 4, 5, 6, 7].map((n) => `PMC${n}`);
  assert.deepEqual(downloads, opened);
  assert.deepEqual([...env.BLOBS.kept.keys()].sort(), opened.map((ref) => `found-text/v1/${ref}`));

  assert.equal(await askAbout(), first);
  assert.deepEqual(downloads, opened);
});

test('a KV that is slow or fails costs no text', async () => {
  env.BLOBS.put = () => new Promise(() => {});
  await search();
  assert.match(asked.find((a) => a.step === 'write').text, TEXT);
  assert.match(await askAbout(), TEXT);

  env.BLOBS.put = env.BLOBS.get = async () => {
    throw new Error('KV is down');
  };
  assert.match(await askAbout(), TEXT);
  assert.equal(downloads.length, 3);
});

test('anything but a list of texts counts as not kept, and is replaced', async () => {
  searched([{ open: 'PMC7' }]);
  for (const value of ['no JSON', 'null', '"text"', '{"length":1}', '[]', '[1]', '["text",null]']) {
    downloads = [];
    await env.BLOBS.put(KEY, value);
    assert.match(await askAbout(), TEXT, value);
    assert.deepEqual(downloads, ['PMC7'], value);
    await Promise.all(handedOver);
    assert.match(JSON.parse(env.BLOBS.kept.get(KEY).value)[0], TEXT);
  }
});

test('a paper without a text is not kept, so it is asked for again', async () => {
  searched([{ open: 'PMC7' }]);
  for (const answer of [() => new Response('', { status: 503 }), () => new Response('<p>Short.</p>')]) {
    archive = async () => answer();
    assert.match(await askAbout(), UNREAD);
    await Promise.all(handedOver);
    assert.equal(env.BLOBS.kept.size, 0);
  }
  archive = askArchives;
  assert.match(await askAbout(), TEXT);
});

test('a text that comes too late for the search is there for the questions', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const finish = hang();
  const searching = search();
  await until(() => downloads.length);
  mock.timers.tick(25_000);
  await searching;
  assert.doesNotMatch(asked.find((a) => a.step === 'write').text, /From its text/);

  finish();
  await Promise.all(handedOver);
  assert.match(await askAbout(), TEXT);
  assert.deepEqual(downloads, ['PMC7']);
});

test('a text that comes too late for a question is there for the next one', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  searched([{ open: 'PMC7' }]);
  const finish = hang();
  const asking = askAbout();
  await until(() => downloads.length);
  mock.timers.tick(8000);
  assert.match(await asking, UNREAD);

  finish();
  await Promise.all(handedOver);
  assert.match(await askAbout(), TEXT);
  assert.deepEqual(downloads, ['PMC7']);
});
