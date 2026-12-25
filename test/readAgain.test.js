// A paper in the library that is read again: what the reader kept goes along, all of it or nothing

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, test } from 'node:test';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { nextEdition } from '../src/lib/again/edition.ts';

const SCHEMA = fs.readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8');
const PICTURE = Buffer.from('iVBORw0KGgo=', 'base64');

let env, sqlite, kept, beforeBatch, tasks;

beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA);
  const statement = (sql, bound = []) => ({
    bind: (...args) => statement(sql, args),
    first: async () => sqlite.prepare(sql).get(...bound) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...bound) }),
    run: async () => ({ meta: { changes: sqlite.prepare(sql).run(...bound).changes } }),
  });
  kept = new Map();
  beforeBatch = async () => {};
  tasks = [];
  env = {
    DB: {
      prepare: (sql) => statement(sql),
      // All or nothing, as on Cloudflare
      batch: async (list) => {
        await beforeBatch();
        sqlite.exec('BEGIN');
        try {
          const results = [];
          for (const s of list) results.push(await s.run());
          sqlite.exec('COMMIT');
          return results;
        } catch (err) {
          sqlite.exec('ROLLBACK');
          throw err;
        }
      },
    },
    BLOBS: { get: async (key) => kept.get(key) ?? null, put: async (key, value) => void kept.set(key, value), delete: async (key) => void kept.delete(key) },
  };
});

const handler = createWorkerHandler({ verifyAuth: async (request) => ({ ok: true, user: { uid: request.headers.get('x-who') ?? 'me@x.y' } }) });
async function api(path, method = 'GET', body = undefined, who = 'me@x.y') {
  const request = new Request(`http://localhost/api/${path}`, { method, headers: { 'x-who': who }, body: body && JSON.stringify(body) });
  const response = await handler(request, env, { waitUntil: (task) => tasks.push(task) });
  return { status: response.status, ...(await response.json()) };
}

const A = 'Gels made in salt water hold their shape for longer than others.';
const B = 'The curves are indistinguishable during the first twenty hours of drying.';
const C = 'Bonds between strands account for most of the remaining difference in weight.';
const prose = (text, more) => ({ type: 'prose', displayText: text, spokenText: text, ...more });
const figure = (caption) => ({ type: 'figure', displayText: caption, spokenText: caption, figureCaption: caption, figureLabel: 'Figure 1', assetKey: 'figure_1' });

const paperOf = (parts, more) => ({
  id: 'p', ownerId: 'me@x.y', title: 'Salted gels', authors: 'A. Author', venue: '2 pages', abstract: '', sourceType: 'pdf', sourceRef: 'gels.pdf', pageCount: 2, status: 'ready',
  mathMode: 'professor', figureInterludes: false, chapters: [], symbolRegistry: [], pronunciationGlossary: [], estimatedDurationMs: 1000, progressSegmentIndex: 0, createdAt: 1, updatedAt: 1,
  segments: parts.map((p, index) => ({ id: `seg_${index}`, index, chapterId: '', chapterTitle: 'Results', pageNumber: 1, pageAssetKey: 'page_1', estimatedDurationMs: 1000, ...p })),
  ...more,
});
const OLD = paperOf([prose('Downloaded from a journal on 3 May'), prose(A), figure('Figure 1. Weight of the gels over time.'), prose(B), prose(C)]);
const read = (more) =>
  paperOf([prose(A), prose(B), figure('Figure 1. Weight of the gels over time.'), prose(C), prose('A last sentence that was missing.')], {
    title: 'Salted gels, rightly read', readBy: { from: 'pdf', version: 1 }, ...more,
  });

const library = async () => (await api('papers?fields=summary')).papers.find((p) => p.id === 'p');
const text = async () => (await api('papers?ids=p')).papers[0];
const notebook = () => api('papers/p/notebook');
const picture = (key) => handler(new Request(`http://localhost/api/papers/p/assets/${key}`, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: PICTURE }), env);
const recording = (segmentId) => api('papers/p/audio', 'PUT', { segmentId, voiceId: 'v', modelId: 'm', mimeType: 'audio/mpeg', audioBase64: 'AAAA', durationMs: 900, wordTimings: [] });

async function addPaper(paper = OLD) {
  await api('papers', 'POST', { paper });
  await picture('figure_1');
  await picture('page_1');
}
async function readAgain(next = read()) {
  const { paper, moves } = nextEdition(await text(), next, []);
  await picture(`figure_1_e${paper.edition}`);
  return api('papers/p/text', 'PUT', { from: moves.from, text: paper, moves });
}
const everything = () => JSON.stringify(['papers', 'paper_notes', 'exchanges', 'calls', 'paper_films', 'paper_audio'].map((t) => sqlite.prepare(`SELECT * FROM ${t}`).all()));

test('the spot, notes, questions and calls stand at the same words, and nothing else about the paper changes', async () => {
  await addPaper();
  await api('papers/p/reading', 'PATCH', { patch: { shelf: 'reading', rating: 4.5, startedOn: '2026-12-01', tags: ['gels'], openedAt: 5 } });
  await api('papers/p/progress', 'PATCH', { position: { segmentIndex: 3, word: 4, at: 1000, leftAt: { segmentIndex: 4, word: 1 } } });
  await api('papers/p/notes/n1', 'PUT', { quote: 'first twenty hours', note: 'Why twenty?', place: { from: [3, 6], to: [3, 8] } });
  await api('papers/p/notes/n2', 'PUT', { quote: 'Downloaded from a journal', note: 'Which one?', place: { from: [0, 0], to: [0, 3] } });
  await api('papers/p/notes/n3', 'PUT', { quote: '', note: 'As ![Figure 1](figure:2) shows', by: 'ai', place: { from: [1, 0], to: [1, 3] }, sources: [{ key: 'S1', kind: 'passage', paperId: 'p', title: '', label: '', at: '4', quote: 'Bonds' }, { key: 'S2', kind: 'passage', paperId: 'q', title: '', label: '', at: '4' }] });
  await api('papers/p/calls/c1', 'PUT', { startedAt: 5, updatedAt: 6, summary: '', turns: [{ id: 't', role: 'user', text: 'Hm', at: 5, place: { segmentId: 'seg_3', segmentIndex: 3, word: 2, label: 'Results', quote: B } }], findings: [] });
  sqlite.prepare("INSERT INTO exchanges (id, owner_id, paper_id, model, question, answer, segment_index, quote, created_at) VALUES ('e1', 'me@x.y', 'p', 'm', 'What?', 'See ![Figure 1](figure:2)', 4, ?, 7)").run(C);
  const before = await library();

  const answer = await readAgain();
  assert.equal(answer.status, 200, answer.error);
  assert.equal(answer.lostNotes, 1);
  const after = await library();
  assert.deepEqual(after.position, { segmentIndex: 1, word: 4, at: 1000, leftAt: { segmentIndex: 3, word: 1 }, edition: 2 });
  assert.equal(after.title, 'Salted gels, rightly read');
  assert.deepEqual([after.edition, after.readBy], [2, { from: 'pdf', version: 1 }]);
  for (const key of ['shelf', 'rating', 'startedOn', 'tags', 'openedAt', 'createdAt', 'updatedAt']) assert.deepEqual(after[key], before[key], key);
  assert.deepEqual((await text()).segments.map((s) => s.id), ['seg_1', 'seg_3', 'seg_2', 'seg_4', 'seg_4_e2']);

  const { notes, exchanges, calls } = await notebook();
  const [n1, n2, n3] = notes;
  assert.deepEqual(n1.place, { from: [1, 6], to: [1, 8] });
  assert.deepEqual([n2.place, n2.wasIn, n2.note, n2.quote], [undefined, 'Results', 'Which one?', 'Downloaded from a journal']);
  assert.equal(n3.note, 'As ![Figure 1](figure:2) shows');
  assert.deepEqual(n3.sources.map((s) => s.at), ['3', '4']);
  assert.deepEqual([exchanges[0].segmentIndex, exchanges[0].quote], [3, C]);
  assert.deepEqual([calls[0].turns[0].place.segmentIndex, calls[0].turns[0].place.word, calls[0].edition], [1, 2, 2]);

  // A note that lost its place can still be changed, and stays without one
  await api('papers/p/notes/n2', 'PUT', { quote: 'Downloaded from a journal', note: 'Changed', edition: 2 });
  const saved = await notebook();
  assert.deepEqual([saved.edition, saved.notes[1].wasIn], [2, 'Results']);
  // Also when it is deleted and put back
  await api('papers/p/notes/n2', 'DELETE');
  await api('papers/p/notes/n2', 'PUT', { quote: 'x', note: 'Back', wasIn: 'Results', edition: 2 });
  assert.equal((await notebook()).notes.at(-1).wasIn, 'Results');
});

test('only what the new text still uses is kept of pictures and recordings', async () => {
  await addPaper();
  for (const id of ['seg_0', 'seg_1', 'film-1-0']) await recording(id);
  assert.equal((await readAgain()).status, 200);
  await Promise.all(tasks);
  assert.deepEqual(Object.keys((await api('papers/p/assets')).assets), ['figure_1_e2']);
  assert.deepEqual(Object.keys((await api('papers/p/audio?voiceId=v')).audio).sort(), ['film-1-0', 'seg_1']);
  assert(![...kept.keys()].some((key) => key.endsWith(':figure_1') || key.includes('seg_0')));
});

test('places from a device that still shows the old text are brought along', async () => {
  await addPaper();
  await readAgain();
  const saved = await api('papers/p/progress', 'PATCH', { position: { segmentIndex: 4, word: 2, at: 2000 } });
  assert.deepEqual(saved.position, { segmentIndex: 3, word: 2, at: 2000, edition: 2 });
  assert.deepEqual((await library()).position, saved.position);
  // From the new text they are kept as they are
  await api('papers/p/progress', 'PATCH', { position: { segmentIndex: 4, word: 2, at: 3000, edition: 2 } });
  assert.equal((await library()).position.segmentIndex, 4);

  const { note } = await api('papers/p/notes/late', 'PUT', { quote: 'x', note: '', place: { from: [3, 0], to: [3, 1] } });
  assert.deepEqual(note.place, { from: [1, 0], to: [1, 1] });
  const { call } = await api('papers/p/calls/c', 'PUT', { startedAt: 5, turns: [{ id: 't', text: '', place: { segmentIndex: 3, word: 0 } }], findings: [] });
  assert.equal(call.turns[0].place.segmentIndex, 1);
  // Its text is not the one that these tables were read from
  assert.equal((await api('papers/p/tables', 'PATCH', { tables: [] })).status, 409);

  // Twice read again, and the device has slept through both
  await readAgain(read({ segments: OLD.segments }));
  const slept = await api('papers/p/progress', 'PATCH', { position: { segmentIndex: 3, word: 5, at: 4000 } });
  assert.deepEqual(slept.position, { segmentIndex: 3, word: 5, at: 4000, edition: 3 });
});

test('a paper is as it was when reading it again fails', async () => {
  await addPaper();
  await api('papers/p/notes/n1', 'PUT', { quote: 'x', note: 'y', place: { from: [3, 0], to: [3, 1] } });
  const before = everything();
  const { paper, moves } = nextEdition(await text(), read(), []);
  const body = { from: 1, text: paper, moves };
  assert.equal((await api('papers/p/text', 'PUT', { ...body, text: { ...paper, segments: [] } })).status, 400);
  assert.equal((await api('papers/p/text', 'PUT', body, 'you@x.y')).status, 404);
  const broken = env.DB.prepare;
  env.DB.prepare = (sql) => broken(/^UPDATE papers SET title/.test(sql) ? 'UPDATE papers SET nothing = 1' : sql);
  assert.equal((await api('papers/p/text', 'PUT', body)).status, 500);
  env.DB.prepare = broken;
  assert.equal(everything(), before);
  assert.equal((await api('papers/p/text', 'PUT', body)).status, 200);
  // Another device had begun with the same old text
  assert.equal((await api('papers/p/text', 'PUT', body)).status, 409);
});

test('what is read and noted at the very same moment is not lost', async () => {
  await addPaper();
  await api('papers/p/progress', 'PATCH', { position: { segmentIndex: 1, word: 0, at: 1000 } });
  let turns = 0;
  beforeBatch = async () => {
    beforeBatch = async () => {};
    turns += 1;
    await api('papers/p/progress', 'PATCH', { position: { segmentIndex: 4, word: 6, at: 2000 } });
    await api('papers/p/notes/n', 'PUT', { quote: 'x', note: 'y', place: { from: [4, 0], to: [4, 1] } });
  };
  assert.equal((await readAgain()).status, 200);
  assert.equal(turns, 1);
  assert.deepEqual((await library()).position, { segmentIndex: 3, word: 6, at: 2000, edition: 2 });
  assert.deepEqual((await notebook()).notes[0].place, { from: [3, 0], to: [3, 1] });
});

test('a film goes on with the pictures it was made with, and costs nothing', async () => {
  await addPaper();
  const source = (segment) => ({ segment, quote: 'x' });
  const film = {
    version: 1, title: '?', model: 'm', madeAt: 1, claims: [{ text: 'c', sources: [source(0), source(3)] }],
    scenes: [
      { id: 'a', chapter: '', kind: 'figure', segment: 2, heading: '', panels: [], beats: [{ say: 's', sources: [source(2), source(0)] }] },
      { id: 'b', chapter: '', kind: 'quote', source: source(4), beats: [{ say: 's', sources: [] }] },
    ],
  };
  sqlite.prepare("INSERT INTO paper_films (paper_id, owner_id, film_json, busy_until, updated_at) VALUES ('p', 'me@x.y', ?, ?, 1)").run(JSON.stringify(film), Date.now() + 60_000);
  const busy = await readAgain();
  assert.equal(busy.status, 409);
  assert.match(busy.error, /film/);
  sqlite.exec('UPDATE paper_films SET busy_until = 0');

  assert.equal((await readAgain()).status, 200);
  const { film: now } = await api('papers/p/film');
  assert.deepEqual(now.claims[0].sources, [source(1)]);
  assert.deepEqual([now.scenes[0].segment, now.scenes[0].picture, now.scenes[0].beats[0].sources], [2, 'figure_1', [source(2)]]);
  assert.equal(now.scenes[1].source.segment, 3);
  assert.deepEqual(Object.keys((await api('papers/p/assets')).assets).sort(), ['figure_1', 'figure_1_e2']);
  // And again, with the same pictures
  assert.equal((await readAgain()).status, 200);
  assert.equal((await api('papers/p/film')).film.scenes[0].picture, 'figure_1');
  assert.deepEqual(Object.keys((await api('papers/p/assets')).assets).sort(), ['figure_1', 'figure_1_e3']);
});

test('a long paper is read again and deleted without leaving anything', async () => {
  const filler = Array.from({ length: 900 }, (_, i) => prose(`Passage number ${i} says something of its own about sample ${i * 7}. `.repeat(9)));
  const long = paperOf([...OLD.segments, ...filler]);
  await addPaper(long);
  await api('papers/p/progress', 'PATCH', { position: { segmentIndex: 700, word: 4, at: 1000 } });
  assert.equal((await readAgain(read({ segments: paperOf([...read().segments, ...filler]).segments }))).status, 200);
  await Promise.all(tasks);
  assert.equal((await library()).edition, 2);
  assert.deepEqual((await library()).position, { segmentIndex: 700, word: 4, at: 1000, edition: 2 });
  assert.equal((await text()).segments.length, 905);
  assert.equal((await text()).edition, 2);
  assert.equal([...kept.keys()].filter((key) => key.startsWith('paper_body')).length, 1);
  await api('papers/p', 'DELETE');
  assert.deepEqual([...kept.keys()], []);
});
