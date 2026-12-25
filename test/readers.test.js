// The AI readers of a library: described by its owner, kept, changed, removed, and at work on a paper.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, test } from 'node:test';
import { readList } from '../cloudflare/labs.js';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { MOST_READERS, READER_LIMITS } from '../src/lib/readers/roster.ts';

const SCHEMA = fs.readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8');
const KEY = { 'x-openrouter-key': 'stand-in' };
const NMR = { name: 'NMR lab', about: 'What can be measured in a tube', persona: '## Who they are\nThey measure.\n\n## What they ask\n- Was it measured?' };

const realFetch = globalThis.fetch;
let env, reply, requests;

beforeEach(() => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA);
  const statement = (sql, bound = []) => ({
    reads: sql.startsWith('SELECT'),
    bind: (...args) => statement(sql, args),
    first: async () => sqlite.prepare(sql).get(...bound) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...bound) }),
    run: async () => ({ meta: { changes: sqlite.prepare(sql).run(...bound).changes } }),
  });
  const kept = new Map();
  env = {
    DB: { prepare: (sql) => statement(sql), batch: async (list) => Promise.all(list.map((s) => (s.reads ? s.all() : s.run()))) },
    BLOBS: { get: async (key) => kept.get(key) ?? null, put: async (key, value) => void kept.set(key, value), delete: async (key) => void kept.delete(key) },
  };
  reply = NMR;
  requests = [];
  globalThis.fetch = async (_url, { body }) => {
    requests.push(JSON.parse(body).messages.map((m) => m.content));
    return Response.json({ choices: [{ message: { content: typeof reply === 'string' ? reply : JSON.stringify(reply) } }] });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const handler = createWorkerHandler({
  verifyAuth: async (request) => ({ ok: true, user: { uid: request.headers.get('x-who') ?? 'me@x.y' } }),
});
async function api(path, method = 'GET', body = undefined, headers = KEY) {
  const response = await handler(new Request(`http://localhost/api/${path}`, { method, headers, body: body && JSON.stringify(body) }), env);
  return { status: response.status, ...(await response.json()) };
}
const describe = (description = 'They run NMR', headers) => api('readers', 'POST', { description, provider: 'openrouter' }, headers);
const names = ({ readers }) => readers.filter((r) => !r.isRemoved).map((r) => r.name);
const readerOf = ({ readers }, id) => readers.find((r) => r.id === id);

async function addPaper() {
  const prose = (index, text) => ({ id: `s${index}`, index, type: 'prose', chapterTitle: 'Methods', displayText: text, spokenText: text });
  const segments = [prose(0, 'We simulate lipid bilayers with the Martini force field.'), prose(1, 'The bilayers stay stable for ten microseconds.')];
  await api('papers', 'POST', { paper: { id: 'p1', title: 'Lipids', sourceType: 'pdf', createdAt: 1, segments } });
}

test('the three labs are there from the start, with personas to read', async () => {
  const { readers } = await api('readers');
  assert.deepEqual(readers.map((r) => [r.id, r.name, r.isBuiltIn]), [['vanlehn', 'Van Lehn lab', true], ['dft', 'DFT lab', true], ['ai', 'AI lab', true]]);
  for (const { persona } of readers) {
    assert.match(persona, /^## Who they are\n[^]+\n## What they ask\n- /);
    assert(persona.length <= READER_LIMITS.persona);
  }
});

test('a described reader is written by the AI, stays, and is nobody else’s', async () => {
  const added = await describe('An NMR spectroscopist who distrusts simulations');
  assert.equal(added.status, 201);
  assert.match(requests[0][1], /An NMR spectroscopist who distrusts simulations/);
  assert.match(requests[0][1], /Van Lehn lab, DFT lab, AI lab/);
  const { id, pen, ...reader } = readerOf(added, added.id);
  assert.deepEqual(reader, NMR);
  assert(pen >= 3, 'it has a pen of its own');
  assert.deepEqual(names(await api('readers')), ['Van Lehn lab', 'DFT lab', 'AI lab', 'NMR lab']);
  assert.equal((await api('readers', 'GET', undefined, { 'x-who': 'you@x.y' })).readers.length, 3);
  assert.equal((await api(`readers/${id}`, 'DELETE', undefined, { 'x-who': 'you@x.y' })).status, 404);

  // The same name would mix them up
  const second = await describe();
  assert.equal(readerOf(second, second.id).name, 'NMR lab 2');
  assert.notEqual(readerOf(second, second.id).pen, pen);
});

test('nothing is asked or kept without a description, a key or room, or when the answer makes no sense', async () => {
  assert.equal((await describe('  ')).status, 400);
  assert.equal((await describe('x'.repeat(READER_LIMITS.description + 1))).status, 400);
  assert.equal((await describe('They run NMR', {})).status, 400);
  assert.equal(requests.length, 0);
  reply = 'I would rather chat.';
  assert.equal((await describe()).status, 502);
  reply = { ...NMR, persona: '' };
  assert.equal((await describe()).status, 502);
  assert.equal(names(await api('readers')).length, 3);

  reply = { ...NMR, name: `"${'Very '.repeat(20)}"`, about: 'long '.repeat(60) };
  const long = await describe();
  assert(readerOf(long, long.id).name.length <= READER_LIMITS.name && !readerOf(long, long.id).name.includes('"'));
  for (let n = 5; n <= MOST_READERS; n++) assert.equal((await describe()).status, 201);
  const asked = requests.length;
  const full = await describe();
  assert.equal(full.status, 400);
  assert.match(full.error, /Remove one first/);
  assert.equal(requests.length, asked);

  // One that is removed makes room, and can't come back into a full list
  await api('readers/dft', 'DELETE');
  assert.equal((await describe()).status, 201);
  assert.equal((await api('readers/dft', 'PUT', {})).status, 400);
});

test('a reader can be changed, removed and brought back, those of the app as well', async () => {
  const { id } = await describe();
  const changed = await api(`readers/${id}`, 'PUT', { name: 'NMR group', persona: 'They only ask.' });
  assert.deepEqual([readerOf(changed, id).name, readerOf(changed, id).about, readerOf(changed, id).persona], ['NMR group', NMR.about, 'They only ask.']);
  for (const wrong of [{ name: ' ' }, { persona: '' }, { persona: 'x'.repeat(READER_LIMITS.persona + 1) }, { name: 'dft LAB' }]) {
    assert.equal((await api(`readers/${id}`, 'PUT', wrong)).status, 400, JSON.stringify(wrong).slice(0, 40));
  }
  assert.equal((await api('readers/nobody', 'PUT', NMR)).status, 404);

  assert.deepEqual(names(await api(`readers/${id}`, 'DELETE')), ['Van Lehn lab', 'DFT lab', 'AI lab']);
  assert.equal(readerOf(await api('readers'), id).isRemoved, true);
  assert.equal(readerOf(await api(`readers/${id}`, 'PUT', {}), id).persona, 'They only ask.');

  // One that came with the app keeps what wasn't changed as the app has it, and can go back to it
  const [original] = (await api('readers')).readers;
  assert.equal(readerOf(await api('readers/vanlehn', 'PUT', original), 'vanlehn').isChanged, undefined, 'saved without a change');
  const mine = readerOf(await api('readers/vanlehn', 'PUT', { persona: 'Mostly electrolytes now.' }), 'vanlehn');
  assert.deepEqual([mine.name, mine.persona, mine.isChanged], ['Van Lehn lab', 'Mostly electrolytes now.', true]);
  await api('readers/vanlehn', 'DELETE');
  assert.equal(readerOf(await api('readers/vanlehn', 'PUT', {}), 'vanlehn').persona, 'Mostly electrolytes now.');
  assert.deepEqual(readerOf(await api('readers/vanlehn', 'PUT', { isOriginal: true }), 'vanlehn'), original);
});

test('an own reader reads papers with its persona, and its notes keep its name', async () => {
  await addPaper();
  const { id } = await describe();
  const turn = (lab) => api(`papers/p1/labs/${lab}`, 'POST', { labs: ['dft', id, 'nobody'], seen: 0 });
  reply = { notes: [{ passage: 0, quote: 'the Martini force field', note: 'Nothing was measured.' }] };
  const read = await turn(id);
  assert.deepEqual(read.notes.map((n) => [n.by, n.lab, n.labName, n.note]), [['ai', id, 'NMR lab', 'Nothing was measured.']]);
  const [instructions] = requests.at(-1);
  assert(instructions.startsWith('You are the "NMR lab"') && instructions.includes(NMR.persona));
  assert.match(instructions, /The others are: DFT lab\.\n/);
  assert.match(instructions, /never speak for real people/);

  // The others know it by its name, and so does the AI that is asked about the paper
  reply = { notes: [{ passage: 1, quote: 'stay stable for ten microseconds', note: 'Too short.' }] };
  await turn('dft');
  assert.match(requests.at(-1)[0], /The others are: NMR lab\.\n/);
  reply = { answers: [{ thread: 1, text: 'Agreed.' }] };
  await turn('dft');
  assert.match(requests.at(-1)[1], /NMR lab: Nothing was measured\./);
  reply = 'It is short.';
  await api('ask', 'POST', { paperId: 'p1', question: 'What is wrong?', segmentIndex: 0 });
  assert.match(requests.at(-1)[0], /in the role of the NMR lab/);

  // A new name goes to the notes as well, and stays there when the reader is gone
  await api(`readers/${id}`, 'PUT', { name: 'Spectroscopy' });
  await api(`readers/${id}`, 'DELETE');
  const { notes } = await api('papers/p1/notebook');
  assert.deepEqual(notes.filter((n) => n.lab === id).map((n) => n.labName), ['Spectroscopy']);
  const asked = requests.length;
  assert.equal((await turn(id)).status, 404);
  assert.equal(requests.length, asked, 'one that was removed costs nothing');
});

test('formulas in a note survive JSON, and a note that ran on into it is left out', async () => {
  assert.deepEqual(readList(String.raw`{"notes": [{"note": "Is $\tau$ or $\\bar{A}$ \u00b1 5 \"fixed\"?"}]}`, 'notes'), [{ note: String.raw`Is $\tau$ or $\bar{A}$ ± 5 "fixed"?` }]);
  await addPaper();
  const good = { passage: 1, quote: 'stay stable for ten microseconds', note: 'Too short.' };
  reply = { notes: [{ passage: 0, quote: 'the Martini force field', note: 'It will tune $\\bar"}, {' }, good] };
  assert.deepEqual((await api('papers/p1/labs/dft', 'POST', {})).notes.map((n) => n.note), ['Too short.']);
});
