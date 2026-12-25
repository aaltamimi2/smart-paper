import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, beforeEach, test } from 'node:test';
import { syncFolder } from '../src/lib/git/github.ts';
import { nested, notesFolder } from '../src/lib/git/notesFolder.ts';
import { cleanText, filesWithSecrets, withoutSecrets } from '../src/lib/git/private.ts';
import { projectNotes } from '../src/lib/git/projectNotes.ts';
import { githubOnGit } from './support/githubOnGit.js';

const AT = Date.UTC(2026, 11, 24, 4, 30);
const segment = (index, extra) => ({
  id: `s${index}`, index, chapterId: 'c', chapterTitle: '3.2 Scaling', type: 'prose', pageNumber: 4,
  displayText: `Text ${index}`, spokenText: `Text ${index}`, estimatedDurationMs: 1, ...extra,
});
const PAPERS = [
  {
    id: 'p1', title: 'Attention Is All You Need', authors: 'A. Vaswani', venue: 'NeurIPS', sourceType: 'arxiv', sourceRef: '1706.03762',
    segments: [segment(0), segment(1, { type: 'equation', equationLabel: 'Equation (1)' })],
  },
  { id: 'p2', title: 'Attention is all you need!', authors: '', venue: '', sourceType: 'pdf', sourceRef: 'copy.pdf', segments: [] },
];
const saved = (extra = {}) => ({
  id: 'project-1', name: 'Martini', updatedAt: AT, paperIds: ['p1', 'p2'],
  notes: [
    { id: 'n1', paperId: 'p1', quote: 'divide by $\\sqrt{d_k}$, p < 0.05', note: 'Same in our code', place: { from: [1, 0], to: [1, 2] }, createdAt: AT, updatedAt: AT },
  ],
  paperExchanges: [
    { id: 'e1', model: 'some/model', question: 'Why scale?', answer: 'To keep the variance at 1.', paperId: 'p1', segmentIndex: 1, quote: 'QK^T', createdAt: AT },
  ],
  exchanges: [
    {
      id: 'e2', model: 'some/model', question: 'Which is best?', answer: 'The first [S2].', projectId: 'project-1', createdAt: AT + 1,
      sources: [
        { key: 'S2', kind: 'passage', paperId: 'p1', title: 'Attention', label: 'x', at: '1', quote: 'dot products grow large' },
        { key: 'S4', kind: 'question', paperId: 'p1', title: 'Attention', label: '', quote: 'Answer then' },
        { key: 'S5', kind: 'outside', title: 'RoFormer', label: '', url: 'javascript:alert(1)', doi: '10.1/2' },
      ],
    },
  ],
  ...extra,
});
const folderOf = (notebook, papers = PAPERS, isPublic = false) => notesFolder(withoutSecrets(projectNotes(notebook, papers, isPublic)));

test('every note says where it stands in its paper, with the passage word for word', () => {
  const paper = folderOf(saved())['papers/attention-is-all-you-need.md'];
  assert.match(paper, /### Note, Equation \(1\), 3\.2 Scaling, p\. 4/);
  assert.ok(paper.includes('> divide by $\\sqrt{d_k}$, p < 0.05'));
  assert.ok(paper.includes('Same in our code'));
  assert.ok(paper.includes('https://arxiv.org/abs/1706.03762'));
});

test('an answer names its model and what each source is', () => {
  const files = folderOf(saved());
  const talk = files['conversations/2026-12-24-project-which-is-best.md'];
  assert.match(talk, /### AI \(some\/model\), 2026-12-24 04:30 UTC\n\nID `e2`/);
  assert.match(talk, /- S2: \[Attention Is All You Need\]\(\.\.\/papers\/attention-is-all-you-need\.md\), Equation \(1\), 3\.2 Scaling, p\. 4: “dot products grow large”/);
  assert.match(talk, /- S4: .*an earlier AI answer, not the paper/);
  assert.match(talk, /- S5: \[RoFormer\]\(https:\/\/doi\.org\/10\.1\/2\)/);
  assert.ok(!talk.includes('javascript:'));
  assert.ok(files['conversations/2026-12-24-chat-why-scale.md'].includes('Sources given: none'));
});

test('an AI note is never passed off as the reader’s, and a tidied one keeps the exact words', () => {
  const note = (id, extra) => ({ id, paperId: 'p1', quote: 'q', createdAt: AT, updatedAt: AT, place: { from: [0, 0], to: [0, 1] }, ...extra });
  const paper = folderOf(saved({
    notes: [
      note('n1', { note: 'Use a larger cutoff.', said: 'um use a larger cutoff', via: 'voice' }),
      note('n2', { note: 'Shown before by others.', by: 'ai', via: 'call', sources: [{ key: 'S1', kind: 'outside', title: 'Old work', label: '', url: 'https://x.org/a' }] }),
    ],
  }))['papers/attention-is-all-you-need.md'];
  assert.match(paper, /### Note, 3\.2 Scaling, p\. 4\n\nID `n1`, .*, a voice note\n[\s\S]*exact words:\n\n> um use a larger cutoff/);
  assert.match(paper, /### AI note, 3\.2 Scaling, p\. 4\n\nID `n2`, .*, from a call\n[\s\S]*Sources given:\n\n- S1: \[Old work\]\(https:\/\/x\.org\/a\)/);
});

test('a call keeps who said what, its background results and the summary', () => {
  const place = { segmentId: 's1', segmentIndex: 1, word: 0, label: '', quote: 'QK^T' };
  const files = folderOf(saved({
    calls: [{
      id: 'c1', paperId: 'p1', startedAt: AT, updatedAt: AT, summary: '# Talked about scaling',
      turns: [
        { id: 't1', role: 'user', via: 'voice', text: 'Is this true in general?', at: AT, place, noteId: 'n1' },
        { id: 't2', role: 'assistant', via: 'voice', text: 'I will check.', at: AT + 1, model: 'some/model', place, interrupted: true },
      ],
      findings: [{
        id: 'f1', turnId: 't1', kind: 'literature', request: 'Check the scaling claim', status: 'done', verdict: 'mixed', headline: 'Partly.',
        text: '```py\nprint(1)\n```\nSee [S1].', sources: [{ key: 'S1', kind: 'outside', title: 'RoFormer', label: '', doi: '10.1/2', quote: 'we find' }],
        model: 'some/model', at: AT + 2, doneAt: AT + 60_000, place, tries: 1,
      }],
    }],
  }));
  const call = files['conversations/2026-12-24-call-is-this-true-in-general.md'];
  assert.match(call, /## Summary by the AI\n\n#### Talked about scaling/);
  assert.match(call, /### Reader, .*\n\nID `t1`\. Kept as note n1/);
  assert.match(call, /ID `t2`\. Interrupted/);
  assert.match(call, /ID `f1`\. Check against the literature, finished, the AI's verdict is mixed/);
  assert.ok(call.includes('```py\nprint(1)\n```'));
  assert.ok(call.includes('“we find”'));
  assert.equal(call.split('> QK^T').length, 2);
  assert.ok(files['papers/attention-is-all-you-need.md'].includes('[Call while listening'));
});

test('papers with the same name get files of their own, and every link leads to a file', () => {
  const files = folderOf(saved());
  assert.ok(files['papers/attention-is-all-you-need-2.md']);
  for (const [path, text] of Object.entries(files)) {
    if (!path.endsWith('.md')) continue;
    for (const [, link] of text.matchAll(/\]\((?!https?:)([^)]+)\)/g)) {
      const target = new URL(link, `http://x/${path}`).pathname.slice(1);
      assert.ok(target in files, `${path} links to ${link}`);
    }
  }
});

test('text inside a note cannot take over the file around it', () => {
  assert.equal(nested('# Title\nline\n---\n<!-- hidden'), '#### Title\nline\n\\---\n&lt;!-- hidden');
  assert.equal(nested('```py\n# comment'), '```py\n# comment\n```');
});

test('a text with a key or a private link is held back whole, and email addresses are taken out', () => {
  // Put together here, so that no scanner takes them for real ones
  const keys = [
    ['sk', 'or', 'v1', 'a1b2c3d4e5f6a7b8c9d0e1f2'].join('-'), `ghp_${'a1B2'.repeat(9)}`, `github_pat_${'a1B2'.repeat(9)}`,
    `AIza${'Sy1b'.repeat(9)}`, `AKIA${'ABCD'.repeat(4)}`, `eyJhbGciOiJI.eyJzdWIiOiIx.${'x1'.repeat(9)}`,
    `https://x.pages.dev/?preview=${'ab12'.repeat(8)}`, `https://x.pages.dev/preview-api/${'ab12'.repeat(8)}/papers`,
    'https://me:hunter2@x.org/a', 'my password is hunter22', `Bearer ${'a1b2'.repeat(5)}`, '0123456789abcdef'.repeat(2),
  ];
  for (const key of keys) {
    const files = folderOf(saved({
      notes: [{ id: 'n1', paperId: 'p1', quote: `see ${key}`, note: `Use ${key} here`, said: key, place: { from: [1, 0], to: [1, 2] }, createdAt: AT, updatedAt: AT }],
      paperExchanges: [{ id: 'e1', model: 'm', question: `Is ${key} ok?`, answer: key, paperId: 'p1', createdAt: AT }],
    }));
    assert.ok(!JSON.stringify(files).includes(key), key);
    assert.ok(files['papers/attention-is-all-you-need.md'].includes('[Not sent: this looked like a key or a private link]'));
    assert.deepEqual(filesWithSecrets(files), []);
  }
  assert.equal(cleanText('Write to a.b+c@chem.example.edu.'), 'Write to [email address removed].');
  assert.deepEqual(filesWithSecrets({ a: 'fine', b: 'x@y.org', c: keys[0] }), ['b', 'c']);
});

test('ordinary scientific text is left as it is', () => {
  const texts = [
    'The secret: attention is all you need', 'token = word piece', 'See https://doi.org/10.1021/acs.jctc.6b00778 and arXiv:1706.03762v5',
    'sk-learn-compatible-estimators', '$\\sum_{i=1}^{N} k_{B}T \\ln Z_i$', 'POPC/POPE @ 310 K, 0.5 nm', 'CC(=O)Oc1ccccc1C(=O)O',
    'See https://proceedings.neurips.cc/paper/2030/hash/0123456789abcdef0123456789abcdef-Abstract.html',
    'https://www.semanticscholar.org/paper/A-made-up-paper/0123456789abcdef0123456789abcdef01234567',
    'Fixed in https://github.com/someone/something/commit/0123456789abcdef0123456789abcdef01234567.',
  ];
  for (const text of texts) assert.equal(cleanText(text), text);
  const key = '0123456789abcdef0123456789abcdef';
  for (const text of [`the key ${key}`, `https://gist.github.com/someone/${key}`, `https://www.semanticscholar.org/paper/x?token=${key}`]) {
    assert.notEqual(cleanText(text), text);
  }
});

test('in a public repository, the reader’s own Word documents and what was said about them stay out', () => {
  const papers = [...PAPERS, { id: 'w', title: 'Draft on lipids', authors: 'Me', venue: '', sourceType: 'pdf', sourceRef: 'draft.docx', segments: [segment(0)] }];
  const about = (id, extra) => ({ id, model: 'm', question: `${id} asks`, answer: `${id} answers`, createdAt: AT, ...extra });
  const cites = (key) => [{ key: 'S1', kind: 'passage', paperId: key, title: 'Draft on lipids', label: '', at: '0', quote: 'unpublished result' }];
  const note = (id, extra) => ({ id, paperId: 'p1', quote: `${id} quote`, note: `${id} text`, place: { from: [0, 0], to: [0, 1] }, createdAt: AT, updatedAt: AT, ...extra });
  const call = (id, paperId, sources) => ({
    id, paperId, startedAt: AT, summary: `${id} summary`, findings: [],
    turns: [{ id: `${id}-1`, role: 'assistant', text: `${id} text`, at: AT, sources }],
  });
  const notebook = saved({
    paperIds: ['p1', 'w'],
    notes: [note('open-note'), note('own-note', { paperId: 'w' }), note('citing-note', { by: 'ai', sources: cites('w') })],
    paperExchanges: [about('open-chat', { paperId: 'p1' }), about('own-chat', { paperId: 'w' })],
    exchanges: [about('across', { projectId: 'project-1', sources: cites('p1') })],
    calls: [call('open-call', 'p1'), call('own-call', 'w'), call('citing-call', 'p1', cites('w'))],
  });
  const text = JSON.stringify(folderOf(notebook, papers, true));
  for (const kept of ['open-note', 'open-chat', 'open-call']) assert.ok(text.includes(kept), kept);
  for (const held of ['own-', 'citing-', 'across', 'raft', 'lipids', 'unpublished']) assert.ok(!text.includes(held), held);

  const all = JSON.stringify(folderOf(notebook, papers, false));
  for (const kept of ['own-note', 'citing-call', 'across', 'Draft on lipids']) assert.ok(all.includes(kept), kept);
  assert.ok(JSON.stringify(folderOf({ ...notebook, paperIds: ['p1'] }, papers, true)).includes('across'));
});

test('what the AI labs wrote about a paper stays out of a public repository, and the reader’s answers to it too', () => {
  const note = (id, extra) => ({ id, paperId: 'p1', quote: `${id} quote`, note: `${id} text`, place: { from: [0, 0], to: [0, 1] }, createdAt: AT, updatedAt: AT, ...extra });
  const notebook = saved({
    notes: [
      note('mine'),
      note('lab-answer', { by: 'ai', lab: 'dft', replyTo: 'mine' }),
      note('lab-note', { by: 'ai', lab: 'vanlehn' }),
      note('my-answer', { replyTo: 'lab-note' }),
    ],
  });
  const text = JSON.stringify(folderOf(notebook, PAPERS, true));
  assert.ok(text.includes('mine text'));
  for (const held of ['lab-answer', 'lab-note', 'my-answer', 'Van Lehn', 'DFT lab']) assert.ok(!text.includes(held), held);

  const all = JSON.stringify(folderOf(notebook));
  for (const kept of ['lab-answer', 'lab-note', 'my-answer', 'Van Lehn lab', 'DFT lab']) assert.ok(all.includes(kept), kept);
});

test('PDFs stay out of git, and the script beside the notes downloads them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-pdfs-'));
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url);
    res.end(req.url.includes('/paper-1/') ? '%PDF-1.7 one' : 'not one');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    const site = `http://127.0.0.1:${server.address().port}`;
    const papers = ['paper-1', 'paper-2', 'paper-3'].map((id) => ({
      id, title: id, authors: '', venue: '', sourceType: 'pdf', sourceRef: `${id}.pdf`, hasFile: id !== 'paper-3', segments: [],
    }));
    const notes = projectNotes({ id: 'x', name: 'X', updatedAt: AT, paperIds: papers.map((p) => p.id), notes: [], paperExchanges: [], exchanges: [] }, papers, true);
    const files = notesFolder({ ...notes, site });
    assert.equal(files['.gitignore'], 'pdfs/\n');
    fs.writeFileSync(path.join(dir, 'fetch-pdfs.mjs'), files['fetch-pdfs.mjs']);
    fs.writeFileSync(path.join(dir, 'index.json'), files['index.json']);
    const run = (key) =>
      new Promise((done) => {
        const env = { ...process.env, SMART_PAPER_KEY: key };
        execFile(process.execPath, [path.join(dir, 'fetch-pdfs.mjs')], { env }, (err, out) => done([err?.code ?? 0, out]));
      });
    assert.match((await run(''))[1], /missing {3}paper-1: uploaded by hand, set SMART_PAPER_KEY/);
    assert.deepEqual(seen, []);
    const [code, out] = await run('https://site.example/?preview=the-code&x=1');
    assert.equal(code, 1);
    assert.match(out, /missing {3}paper-2: the answer was not a PDF[\s\S]*not kept {2}paper-3/);
    assert.deepEqual(seen, ['/preview-api/the-code/papers/paper-1/original', '/preview-api/the-code/papers/paper-2/original']);
    assert.equal(fs.readFileSync(path.join(dir, 'pdfs/paper-1.pdf'), 'utf8'), '%PDF-1.7 one');
    assert.deepEqual(fs.readdirSync(path.join(dir, 'pdfs')), ['paper-1.pdf']);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true });
  }
});

/* ----------------------------------------------------------- Commits, on real git */

const REPO = 'me/md-tools';
const target = { repo: REPO, branch: '', folder: 'smart-paper/martini', allowPublic: false };
const realFetch = globalThis.fetch;
let hub;
const send = (notebook = saved(), extra = {}) =>
  syncFolder('good-token', { ...target, ...extra }, notebook.id, async () => folderOf(notebook), 'Notes [skip ci]');
const count = (branch = 'main') => Number(hub.git(REPO, ['rev-list', '--count', branch]));

beforeEach(() => {
  hub?.remove();
  hub = githubOnGit({
    [REPO]: { isPrivate: true, files: { 'README.md': 'Code', 'smart-paper/other/keep.md': 'Mine', 'src/main.py': 'print()' } },
    'me/open': { isPrivate: false, files: { 'README.md': 'Open' } },
    'me/new': { isPrivate: true },
  });
  globalThis.fetch = async (url, init = {}) => hub.handle(init.method ?? 'GET', String(url), init.headers.Authorization, init.body);
});
after(() => {
  hub.remove();
  globalThis.fetch = realFetch;
});

test('the first sync adds the folder in one commit and leaves the code alone', async () => {
  const result = await send();
  assert.equal(result.changed, true);
  assert.equal(count(), 2);
  const { 'README.md': code, 'smart-paper/other/keep.md': other, 'src/main.py': main, ...notes } = hub.read(REPO);
  assert.deepEqual([code, other, main], ['Code', 'Mine', 'print()']);
  const expected = Object.entries(folderOf(saved())).map(([path, text]) => [`smart-paper/martini/${path}`, text]);
  assert.deepEqual(notes, Object.fromEntries(expected));
});

test('nothing new means no commit', async () => {
  await send();
  assert.equal((await send()).changed, false);
  assert.equal(count(), 2);
});

test('a removed paper takes its file along, and the agents’ checks stay', async () => {
  await send();
  hub.commitFiles(REPO, { 'smart-paper/martini/checks.md': '- `e1` confirmed', 'smart-paper/martini/papers/mine.md': 'By an agent' });
  await send(saved({ paperIds: ['p1'] }));
  const files = hub.read(REPO);
  assert.equal(files['smart-paper/martini/checks.md'], '- `e1` confirmed');
  assert.equal(files['smart-paper/martini/papers/mine.md'], 'By an agent');
  assert.ok(!Object.keys(files).some((f) => f.endsWith('need-2.md')));
});

test('a push in the meantime is kept, and the notes are loaded again', async () => {
  let loads = 0;
  hub.hooks.beforeUpdate = () => {
    hub.hooks.beforeUpdate = null;
    hub.commitFiles(REPO, { 'src/main.py': 'print(2)' });
  };
  await syncFolder('good-token', target, 'project-1', async () => (loads++, folderOf(saved())), 'Notes');
  assert.equal(loads, 2);
  const files = hub.read(REPO);
  assert.equal(files['src/main.py'], 'print(2)');
  assert.ok(files['smart-paper/martini/README.md']);
  assert.equal(count(), 3);
});

test('a branch of its own starts from the main one', async () => {
  await send(saved(), { branch: 'notes/reading' });
  assert.equal(count(), 1);
  assert.equal(count('notes/reading'), 2);
  assert.equal((await send(saved(), { branch: 'notes/reading' })).changed, false);
});

test('notes never go to a public repository, an occupied folder or another project’s folder by accident', async () => {
  await assert.rejects(send(saved(), { repo: 'me/open' }), { problem: 'public' });
  assert.equal((await send(saved(), { repo: 'me/open', allowPublic: true })).changed, true);
  await assert.rejects(send(saved(), { folder: 'src/main.py' }), { problem: 'folder' });
  hub.commitFiles(REPO, { 'docs/README.md': 'Docs' });
  await assert.rejects(send(saved(), { folder: 'docs' }), { problem: 'folder' });
  await send();
  await assert.rejects(send(saved({ id: 'project-2' })), { problem: 'folder' });
});

test('what goes wrong is named', async () => {
  await assert.rejects(send(saved(), { repo: 'me/new' }), { problem: 'empty' });
  await assert.rejects(send(saved(), { repo: 'me/unknown' }), { problem: 'access' });
  await assert.rejects(syncFolder('old-token', target, 'project-1', async () => folderOf(saved()), 'Notes'), { problem: 'token' });
  hub.hooks.protected = true;
  await assert.rejects(send(), { problem: 'protected' });
});
