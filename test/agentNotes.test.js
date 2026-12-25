// Notes that the reader asks the AI to leave for their coding agents: saved for real, sent to git, and what the
// app and the AI say about them is what happened.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, test } from 'node:test';
import { splitAnswer } from '../cloudflare/agentNotes.js';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { githubOnGit } from './support/githubOnGit.js';

const SCHEMA = fs.readFileSync(new URL('../cloudflare/schema.sql', import.meta.url), 'utf8');
const REPO = 'me/library';
const ACCESS = { NOTES_REPO: REPO, NOTES_FOLDER: 'projects', NOTES_PUBLIC: 'true', GITHUB_NOTES_TOKEN: 'good-token' };
const TEX = '$S_{ij}=\\frac{1}{1+(\\frac{r_{ij}}{r_{0}})^{6}}$';
const NOTE = `Test whether weighted ensemble sampling suits our membranes. The paper counts contacts with ${TEX} and $r_0$ = 10 Å.`;
const ASKED = '“Weighted ensemble method”\n\nadd a note to our project github for our coding agents';

const realFetch = globalThis.fetch;
const realNow = Date.now;
let hub, env, answer, told, clock;

beforeEach(() => {
  hub = githubOnGit({ [REPO]: { isPrivate: false, files: { 'README.md': 'Code' } } });
  clock = realNow();
  Date.now = () => clock;
  told = [];
  globalThis.fetch = async (url, init = {}) => {
    const { hostname } = new URL(url);
    if (hostname === 'api.github.com') return hub.handle(init.method ?? 'GET', String(url), init.headers.Authorization, init.body);
    assert.equal(hostname, 'openrouter.ai');
    told.push(JSON.parse(init.body).messages[0].content);
    return Response.json({ choices: [{ message: { content: answer } }] });
  };
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(SCHEMA);
  const statement = (sql, bound = []) => ({
    bind: (...args) => statement(sql, args),
    first: async () => sqlite.prepare(sql).get(...bound) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...bound) }),
    // Rows too, since a batch can read
    run: async () => (/^SELECT/.test(sql) ? statement(sql, bound).all() : { meta: { changes: sqlite.prepare(sql).run(...bound).changes } }),
  });
  const kept = new Map();
  env = {
    DB: { prepare: (sql) => statement(sql), batch: async (list) => Promise.all(list.map((s) => s.run())) },
    BLOBS: { get: async (key) => kept.get(key) ?? null, put: async (key, value) => void kept.set(key, value), delete: async (key) => void kept.delete(key) },
    OPENROUTER_API_KEY: 'stand-in',
    NOTES_REPO: REPO,
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  Date.now = realNow;
  hub.remove();
});

const handler = createWorkerHandler({ verifyAuth: async () => ({ ok: true, user: { uid: 'a@x.y', email: 'a@x.y' } }), notesWait: 0 });
async function call(method, path, body) {
  const jobs = [];
  const request = new Request(`http://localhost/api/${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const response = await handler(request, env, { waitUntil: (job) => jobs.push(job) });
  const data = await response.json();
  await Promise.all(jobs);
  assert.ok(response.ok, `${path}: ${data.error}`);
  return data;
}
/** Some minutes later the app is used, which sends what is behind */
async function later(minutes = 2) {
  clock += minutes * 60_000;
  await call('GET', 'papers?fields=summary');
}

const segment = (index, extra) => ({
  id: `s${index}`, index, chapterId: 'c', chapterTitle: 'Methods', type: 'prose', pageNumber: 4,
  displayText: `Passage ${index} on weighted sampling.`, spokenText: `Passage ${index} on weighted sampling.`, estimatedDurationMs: 1, ...extra,
});
const addPaper = (id, sourceRef = `${id}.pdf`) =>
  call('POST', 'papers', { paper: {
    id, title: `Paper ${id}`, authors: '', venue: '', abstract: '', sourceType: 'pdf', sourceRef, createdAt: 1, chapters: [],
    segments: [segment(0, { type: 'heading', chapterTitle: 'Weighted ensemble method', displayText: 'Weighted ensemble method', spokenText: 'Weighted ensemble method' }), segment(1)],
  } });
const addProject = async (id, name, papers) => {
  await call('POST', 'projects', { id, name });
  for (const paper of papers) await call('PUT', `projects/${id}/papers/${paper}`);
};
const askFor = (note, extra = {}) => {
  answer = `It asks whether the method suits you.\n<for-agents>\n${note}\n</for-agents>`;
  return call('POST', 'ask', { paperId: 'p', question: ASKED, segmentIndex: 0, ...extra });
};
const sending = (note) => call('GET', `papers/${note.paperId}/notes/${note.id}/sending`);

test('a note is taken out of an answer, also when its end is missing', () => {
  assert.deepEqual(splitAnswer('Fine.'), { answer: 'Fine.', note: '' });
  assert.deepEqual(splitAnswer('One.\n<for-agents>\nTwo\n</for-agents>\nThree.'), { answer: 'One.\n\nThree.', note: 'Two' });
  assert.deepEqual(splitAnswer('One.\n<for-agents>Two'), { answer: 'One.', note: 'Two' });
  assert.equal(splitAnswer('<for-agents>Two</for-agents>').answer, 'This is the note for your coding agents.');
});

test('a note asked for in a chat is saved, reaches git with its formulas, and its state is true all along', async () => {
  await addPaper('p');
  const { note, exchange } = await askFor(NOTE);
  assert.equal(exchange.answer, 'It asks whether the method suits you.');
  assert.equal(note.note, NOTE);
  assert.equal(note.said, 'add a note to our project github for our coding agents');
  assert.deepEqual([note.quote, note.by, note.forAgents, note.exchangeId], ['Weighted ensemble method', 'ai', true, exchange.id]);
  assert.deepEqual((await call('GET', 'papers/p/notebook')).notes, [note]);

  assert.equal((await sending(note)).state, 'nowhere');
  await addProject('a', 'Membranes', ['p']);
  assert.equal((await sending(note)).state, 'off');
  answer = 'No.';
  await call('POST', 'ask', { paperId: 'p', question: 'Is it on GitHub?', segmentIndex: 0 });
  assert.match(told.at(-1), /go by this alone: \n {2}"Test whether weighted.*not on GitHub yet: the app has no access/);

  Object.assign(env, ACCESS);
  assert.equal((await sending(note)).state, 'waiting');
  await later();
  const sent = await sending(note);
  assert.deepEqual(sent, { state: 'sent', text: 'On GitHub, with the notes of “Membranes”.', url: `https://github.com/${REPO}/blob/HEAD/projects/membranes/for-agents.md` });
  const files = hub.read(REPO);
  const list = files['projects/membranes/for-agents.md'];
  assert.ok(list.includes(NOTE));
  assert.ok(list.includes('> add a note to our project github for our coding agents'));
  assert.match(list, /## \d{4}-\d\d-\d\d, Weighted ensemble method, p\. 4\n\nFrom \[Paper p\]\(papers\/paper-p\.md\)\.\n\nID `/);
  assert.match(files['projects/membranes/README.md'], /Start with \[for-agents\.md\].*\(1\)/);
  assert.match(files['projects/membranes/papers/paper-p.md'], /### For the coding agents, Weighted/);
  assert.equal(JSON.parse(files['projects/membranes/index.json']).marks[0].forAgents, true);
  assert.ok(Object.entries(files).some(([path, text]) => path.includes('/conversations/') && text.includes(`Left note ${note.id} for the coding agents`)));

  // A change is not on GitHub before it was sent
  clock += 1000;
  await call('PUT', `papers/p/notes/${note.id}`, { note: 'Shorter' });
  assert.equal((await sending(note)).state, 'waiting');
  await call('DELETE', `papers/p/notes/${note.id}`);
  await later();
  assert.ok(!('projects/membranes/for-agents.md' in hub.read(REPO)));
});

test('an ordinary question leaves no note', async () => {
  await addPaper('p');
  answer = 'Because of the scale.';
  assert.equal((await call('POST', 'ask', { paperId: 'p', question: 'Why?', segmentIndex: 1 })).note, undefined);
  assert.deepEqual((await call('GET', 'papers/p/notebook')).notes, []);
});

test('a note that could not be saved is not lost, and the answer says so', async () => {
  await addPaper('p');
  const { note, exchange } = await askFor('x'.repeat(10_001));
  assert.equal(note, undefined);
  assert.match(exchange.answer, /\*\*The note could not be saved\.\*\*[\s\S]*xxx/);
});

test('across a project, the note stands at the passage that it cites', async () => {
  await addPaper('p');
  await addPaper('q');
  await addProject('a', 'Membranes', ['p', 'q']);
  answer = 'Here.\n<for-agents>\nCompare the sampling [S2].\n</for-agents>';
  const { note, exchange } = await call('POST', 'projects/a/ask', { question: 'Leave a note for my agents' });
  assert.equal(note.projectId, 'a');
  assert.equal(note.exchangeId, exchange.id);
  assert.equal(note.sources.length, 1);
  assert.equal(note.paperId, note.sources[0].paperId);
  assert.equal(note.place.from[0], Number(note.sources[0].at));
});

test('a note about a Word document or with a key stays out of a public repository, and says why', async () => {
  Object.assign(env, ACCESS);
  await addPaper('w', 'draft.docx');
  await addPaper('p');
  await addProject('a', 'Membranes', ['w', 'p']);
  const own = (await askFor('About my draft', { paperId: 'w' })).note;
  const secret = (await askFor(`Use ghp_${'a1B2'.repeat(9)}`)).note;
  answer = 'Here.\n<for-agents>\nAcross everything\n</for-agents>';
  const across = (await call('POST', 'projects/a/ask', { question: 'Leave a note' })).note;
  const open = (await askFor('Fine to share')).note;
  await later();
  assert.match((await sending(own)).text, /kept out of GitHub, which is public.*Word document/);
  assert.match((await sending(secret)).text, /looks like a key/);
  assert.equal((await sending(across)).state, 'held');
  assert.equal((await sending(open)).state, 'sent');
  const text = JSON.stringify(hub.read(REPO));
  for (const held of ['About my draft', 'ghp_', 'Across everything']) assert.ok(!text.includes(held), held);
  assert.ok(text.includes('Fine to share'));
});

test('a failed send is told with its reason, and the copy for agents says that it sends nothing', async () => {
  Object.assign(env, ACCESS);
  hub.hooks.protected = true;
  await addPaper('p');
  await addProject('a', 'Membranes', ['p']);
  const { note } = await askFor(NOTE);
  await later();
  assert.match((await sending(note)).text, /not on GitHub yet: main in me\/library only takes pull requests\. It is tried again/);
  delete env.NOTES_REPO;
  assert.equal((await sending(note)).state, 'elsewhere');
});
