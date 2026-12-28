// Deep research on the server: what the archives answer, what is made of it, and that a paper is never found twice.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { bracketed, cut } from '../cloudflare/found.js';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { pauses } from '../server/archives.js';
import { cleanSearches, mergeWorks, paragraphsOf, readArxivReferences } from '../server/scholar.js';
import { beginsAs, findInLibrary, isSameWork } from '../src/lib/research/sameWork.ts';
import { askAi, askArchives, stepOf, TITLES } from './support/literature.js';
import { createBlobs, createDatabase } from './support/storage.js';

const realFetch = globalThis.fetch;
pauses.wait = async () => {};
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
});

const MARTINI = { title: 'Martini 3: a general purpose force field for coarse-grained molecular dynamics', authors: 'Souza PCT, Marrink SJ' };

test('a preprint and its journal version are one paper, and the parts of a series are not', () => {
  assert.ok(isSameWork(MARTINI, { title: 'Martini 3 – A General Purpose Force Field for Coarse-Grained Molecular Dynamics', authors: 'Paulo C. T. Souza' }));
  assert.ok(isSameWork(MARTINI, { title: 'Martini 3: a general-purpose force field for coarse-grained molecular dynamics simulations', authors: 'P. C. T. Souza, R. Alessandri' }));
  assert.ok(!isSameWork(MARTINI, { ...MARTINI, authors: 'Jane Doe' }));
  const part = (n) => ({ title: `Lipids at interfaces, part ${n}: theory of the mixed monolayer`, authors: 'A. Smith' });
  assert.ok(!isSameWork(part(1), part(2)));
  assert.ok(!isSameWork(part('I'), part('II')));
  assert.ok(!isSameWork({ title: 'Introduction', authors: 'A. Smith' }, { title: 'Introduction to lipids', authors: 'A. Smith' }));
});

test('a paper of the library is known by its number, its title or the DOI printed in it', () => {
  const segments = [{ displayText: 'doi: 10.1038/s41592-021-01098-3' }, { displayText: 'as shown before (10.1021/jp071097f)' }];
  const papers = [
    { id: 'preprint', title: 'Other words for it', authors: '', sourceRef: '2101.00001v2' },
    { id: 'journal', title: MARTINI.title, authors: 'Paulo C. T. Souza', sourceRef: 'main.pdf' },
    { id: 'nameless', title: 'nmeth_4422', authors: '', sourceRef: 'nmeth_4422.pdf', segments: [{ displayText: 'doi: 10.1038/nmeth.4422' }, ...segments] },
  ];
  assert.equal(findInLibrary(papers, { title: 'A new title', arxiv: '2101.00001' })?.id, 'preprint');
  assert.equal(findInLibrary(papers, { ...MARTINI, doi: '10.1/x' })?.id, 'journal');
  assert.equal(findInLibrary(papers, { title: 'CHARMM36m: an improved force field', doi: '10.1038/nmeth.4422' })?.id, 'nameless');
  // It only cites this one
  assert.equal(findInLibrary(papers, { title: 'The MARTINI force field', doi: '10.1021/jp071097f' }), undefined);
});

test('records of one paper from several archives become one that can be opened', () => {
  const merged = mergeWorks([
    { title: 'Lipid sorting in curved membranes by simulation', authors: 'A. Smith', arxiv: '2301.00001', abstract: 'Long abstract.', year: 2023 },
    { title: 'Another paper about something else entirely', authors: 'B. Jones', doi: '10.1/b' },
    { title: 'Lipid sorting in curved membranes by simulations', authors: 'Smith A', doi: '10.1/a', epmc: 'MED/1', venue: 'J Phys', year: 2024, citations: 5 },
    { title: 'Lipid sorting', doi: '10.1/a', citations: 7 },
  ]);
  assert.equal(merged.length, 2);
  assert.deepEqual(
    [merged[0].arxiv, merged[0].doi, merged[0].epmc, merged[0].venue, merged[0].citations, merged[0].abstract],
    ['2301.00001', '10.1/a', 'MED/1', 'J Phys', 7, 'Long abstract.']
  );
});

test('searches from the AI are made safe to send', () => {
  const [search, ...rest] = cleanSearches([{ about: 'a', all: [['Martini 3" OR *', ''], 'lipid', []] }, { all: [] }, null, 'x'], 5);
  assert.deepEqual(search.all, [['Martini 3 OR'], ['lipid']]);
  assert.equal(rest.length, 0);
  assert.deepEqual(cleanSearches('nothing', 5), []);
});

test('references and paragraphs are read from the pages of arXiv and PubMed Central', () => {
  const html = `<p>We cite arXiv:1111.11111 here, in a paragraph that is long enough to be kept as one of the paper's own, with <math alttext="x^2"><mi>x</mi></math>.</p>
    <section id="bib" class="ltx_bibliography"><ul><li>A. arXiv:2101.00001v2</li><li>B. <a href="https://arxiv.org/abs/2202.00002">link</a></li><li>arXiv:2101.00001</li></ul></section>`;
  assert.deepEqual(readArxivReferences(html), ['2101.00001', '2202.00002']);
  assert.deepEqual(readArxivReferences('<p>arXiv:1111.11111</p>'), []);
  const [paragraph, ...rest] = paragraphsOf(html);
  assert.match(paragraph, /\$x\^2\$/);
  assert.equal(rest.length, 0);
});

/* ------------------------------------------------------ The whole way */

function createLibrary() {
  const { sqlite, DB } = createDatabase();
  const env = { DB, BLOBS: createBlobs() };
  const handler = createWorkerHandler({
    verifyAuth: async (request) => ({ ok: true, user: { uid: request.headers.get('x-who'), email: request.headers.get('x-who') } }),
  });
  const send = async (method, path, body, who = 'a@x.y') => {
    const request = new Request(`http://localhost${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'x-who': who, 'x-openrouter-key': 'k' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const response = await handler(request, env);
    return { status: response.status, data: await response.json().catch(() => null) };
  };
  return { send, sqlite };
}

/** Stands in for the archives and the AI, and writes down what they are asked. */
function standIn({ answers, down } = {}) {
  const asked = [];
  globalThis.fetch = async (url, init) => {
    if (new URL(url).hostname !== 'openrouter.ai') {
      asked.push({ url: decodeURIComponent(String(url)) });
      return askArchives(url, { down });
    }
    const { messages } = JSON.parse(init.body);
    asked.push({ step: stepOf(messages), rules: messages[0].content, text: messages[1].content });
    return new Response(JSON.stringify({ choices: [{ message: { content: askAi(messages, answers) } }] }));
  };
  return asked;
}

async function runToEnd(send, id) {
  const stages = [];
  for (let i = 0; i < 12; i++) {
    const { status, data } = await send('POST', `/api/research/${id}`, {});
    assert.equal(status, 200, data?.error);
    if (data.research.isDone) return { run: data.research, stages };
    stages.push(data.research.progress.stage);
  }
  assert.fail('It never finished.');
}

test('long paragraphs are cut between sentences, and numbers stay whole', () => {
  const sentence = 'Martini underbinds for every target, by 2.7 to 8.7 kcal/mol (Fig. 3), and the error falls to 1.2 kcal/mol.';
  const pieces = cut(Array(20).fill(sentence).join(' '));
  assert.ok(pieces.length > 1);
  assert.equal(pieces.join(' '), Array(20).fill(sentence).join(' '));
});

test('a question becomes an answer with papers that can be added, and one of the library is recognised', async () => {
  const { send } = createLibrary();
  const asked = standIn();
  await send('POST', '/api/papers', { paper: { id: 'mine', title: TITLES.a, authors: 'X. Author', segments: [], chapters: [], sourceType: 'pdf', sourceRef: 'main.pdf' } });
  const begun = await send('POST', '/api/research', { id: 'r1', question: 'Does cholesterol stiffen membranes?', projectId: 'pr1' });
  assert.equal(begun.status, 201);
  assert.equal(begun.data.research.progress.stage, 'plan');

  const { run, stages } = await runToEnd(send, 'r1');
  assert.deepEqual(stages, ['search', 'follow', 'weigh', 'read', 'write']);
  assert.equal(run.result.answer, 'It depends on the lipid [S1]. Saturated membranes get stiffer [S2]. Of [S2] only the abstract was there.');
  const [first, second, ...rest] = run.result.papers;
  assert.equal(rest.length, 0);
  assert.deepEqual([first.key, first.title, first.open, first.role, first.isRead], ['S1', TITLES.b, 'PMC7', 'against', true]);
  assert.match(first.quote, /did not change/);
  // Its quote was made up, and only people may download it
  assert.deepEqual([second.title, second.open, second.pmcid, second.quote], [TITLES.a, undefined, 'PMC5', undefined]);
  assert.equal(run.result.looked, 4);
  assert.deepEqual(run.result.missed, []);
  assert.match(asked.find((a) => a.step === 'write').text, new RegExp(`${TITLES.a} \\([^)]*in the library\\)`));

  assert.equal((await send('PATCH', '/api/research/r1/papers/S2', { paperId: 'mine' })).status, 200);
  assert.equal((await send('PATCH', '/api/research/r1/papers/S2', { paperId: 'nobodys' })).status, 404);
  assert.deepEqual((await send('GET', '/api/research/r1')).data.research.added, { S2: 'mine' });
  const { research } = (await send('GET', '/api/research')).data;
  assert.deepEqual(research.map((r) => [r.id, r.isDone, r.result, r.projectId]), [['r1', true, null, 'pr1']]);
});

test('a search belongs to its owner and can be deleted', async () => {
  const { send } = createLibrary();
  standIn();
  await send('POST', '/api/research', { id: 'r1', question: 'Q' });
  assert.equal((await send('GET', '/api/research/r1', undefined, 'b@x.y')).status, 404);
  assert.equal((await send('POST', '/api/research/r1', {}, 'b@x.y')).status, 404);
  await send('DELETE', '/api/research/r1', undefined, 'b@x.y');
  assert.equal((await send('GET', '/api/research/r1')).status, 200);
  await send('DELETE', '/api/research/r1');
  assert.equal((await send('GET', '/api/research/r1')).status, 404);
  assert.equal((await send('POST', '/api/research', { id: 'r2', question: ' ' })).status, 400);
});

test('an archive that is down is named, and nothing found is said plainly', async () => {
  const { send } = createLibrary();
  mock.method(console, 'warn', () => {});
  standIn({ down: ['export.arxiv.org'], answers: { sift: { papers: [] } } });
  await send('POST', '/api/research', { id: 'r1', question: 'Q' });
  const { run } = await runToEnd(send, 'r1');
  assert.deepEqual(run.result.missed, ['arXiv']);
  assert.deepEqual(run.result.papers, []);
  assert.match(run.result.answer, /No paper that fits/);
});

test('a step that fails is tried again, and what came before it is kept', async () => {
  const { send, sqlite } = createLibrary();
  let tries = 0;
  const asked = standIn({ answers: { sift: () => (++tries === 1 ? 'no list, sorry' : { papers: [[1, 3]] }) } });
  await send('POST', '/api/research', { id: 'r1', question: 'Q' });
  const { stages } = await runToEnd(send, 'r1');
  assert.deepEqual(stages, ['search', 'search', 'follow', 'weigh', 'read', 'write']);
  assert.equal(asked.filter((a) => a.step === 'plan').length, 1);

  // Another device has the turn
  await send('POST', '/api/research', { id: 'r2', question: 'Q' });
  sqlite.prepare("UPDATE research SET busy_until = ? WHERE id = 'r2'").run(Date.now() + 60_000);
  const { research } = (await send('POST', '/api/research/r2', {})).data;
  assert.equal(research.isBusy, true);
  assert.equal(asked.filter((a) => a.step === 'plan').length, 1);
});

test('a content filter that refuses is named, and not asked again', async () => {
  const { send } = createLibrary();
  mock.method(console, 'error', () => {});
  let calls = 0;
  globalThis.fetch = async () => (calls++, Response.json({ choices: [{ finish_reason: 'content_filter', message: { content: null } }] }));
  await send('POST', '/api/research', { id: 'r1', question: 'Q' });
  const { status, data } = await send('POST', '/api/research/r1', {});
  assert.equal(status, 502);
  assert.match(data.error, /content filter of OpenRouter refused this/);
  assert.equal(calls, 1);
});

test("the reader's own Word file is not told to anyone", async () => {
  const { send } = createLibrary();
  const asked = standIn();
  const title = 'Secret plans for the grant';
  await send('POST', '/api/papers', { paper: { id: 'doc', title, authors: '', abstract: 'Hidden idea.', segments: [], chapters: [], sourceType: 'pdf', sourceRef: 'grant.docx' } });
  await send('POST', '/api/research', { id: 'r1', question: 'Does cholesterol stiffen membranes?', paperId: 'doc' });
  await runToEnd(send, 'r1');
  assert.ok(!JSON.stringify(asked).match(/Secret plans|Hidden idea/));
});

const PASSAGES = ['It begins here.', 'Cholesterol orders the chains.'].map((text, id) => ({ id, type: 'prose', chapterTitle: 'Results', displayText: text, spokenText: text, words: [] }));
const OPEN_PAPER = { id: 'open', title: 'Sterols in membranes', authors: 'Z. Author', abstract: 'On sterols.', segments: PASSAGES, chapters: [], sourceType: 'pdf', sourceRef: 'main.pdf' };

test('a search has its place in the chat about a paper, and more can be asked about what it found', async () => {
  const { send } = createLibrary();
  const asked = standIn();
  await send('POST', '/api/papers', { paper: OPEN_PAPER });
  const { data } = await send('POST', '/api/research', { id: 'r1', question: 'Is this so?', paperId: 'open', segmentIndex: 1, quote: 'orders the chains' });
  assert.deepEqual(data.research.place, { segmentIndex: 1, label: 'Results', quote: 'orders the chains' });
  assert.deepEqual((await send('GET', '/api/research')).data.research[0].place, data.research.place);
  assert.equal((await send('GET', '/api/papers/open/notebook')).data.exchanges.length, 0);
  const { run } = await runToEnd(send, 'r1');
  assert.match(asked.find((a) => a.step === 'plan').text, /They marked these words, which "this" means:\norders the chains/);

  const [exchange] = (await send('GET', '/api/papers/open/notebook')).data.exchanges;
  assert.deepEqual(run.exchange, exchange);
  assert.deepEqual([exchange.id, exchange.question, exchange.segmentIndex, exchange.placeLabel, exchange.createdAt], ['r1', '“orders the chains”\n\nIs this so?', 1, 'Results', run.createdAt]);
  assert.deepEqual(exchange.sources.map((s) => [s.key, s.kind, s.title, s.url]), [
    ['S1', 'outside', TITLES.b, 'https://doi.org/10.1021/b'],
    ['S2', 'outside', TITLES.a, 'https://pmc.ncbi.nlm.nih.gov/articles/PMC5/'],
  ]);
  assert.ok(!JSON.stringify(run.result).includes('"abstract"'));

  // One of them came into the library since then
  await send('POST', '/api/papers', { paper: { ...OPEN_PAPER, id: 'mine', title: TITLES.a, authors: 'Author X', segments: PASSAGES.map((p) => ({ ...p, displayText: 'The bending modulus of DPPC doubled in our runs.' })) } });
  const more = await send('POST', '/api/ask', { question: 'Which of these computed a bending modulus?', paperId: 'open', segmentIndex: 1, foundIn: 'r1' });
  assert.equal(more.status, 200, more.data.error);
  const { rules } = asked.findLast((a) => a.step === 'more');
  assert.match(rules, /\[S1\] Cholesterol does not stiffen[\s\S]+In DOPC the bending modulus did not change/);
  assert.match(rules, /\[S2\][^\n]+in their library\)[\s\S]+modulus of DPPC doubled/);
  assert.deepEqual(more.data.exchange.sources.map((s) => s.title), [TITLES.b]);
  assert.equal(more.data.answer, 'Only the one on DOPC did, [S1], by its Fig. S1.');
  assert.equal((await send('POST', '/api/ask', { question: 'Q', paperId: 'open', foundIn: 'nobodys' })).status, 404);

  // Deleting the question deletes the search
  await send('DELETE', '/api/exchanges/r1');
  assert.equal((await send('GET', '/api/research/r1')).status, 404);
});

test('an answer names found papers by their numbers in brackets alone', () => {
  const sources = ['S1', 'S2', 'S5'].map((key) => ({ key }));
  for (const [written, shown] of [
    ['The vesicle study [S5, coarse-grained vesicle study], and S2 too.', 'The vesicle study [S5], and [S2] too.'],
    ['NMR [S1, 2H NMR order study; S2: a review]', 'NMR [S1, S2]'],
    ['None of them [S1–S2, S4-S6]', 'None of them [S1, S2, S5]'],
    ['As in [S1, S5], Fig. S2, [Table S2] and [see S1]', 'As in [S1, S5], Fig. S2, [Table S2] and [see S1]'],
    ['[a link](https://x.org) and [S9, unknown]', '[a link](https://x.org) and [S9, unknown]'],
  ])
    assert.equal(bracketed(written, sources), shown);
});

test('a search for a project knows its papers, and is part of its conversation until it is deleted', async () => {
  const { send } = createLibrary();
  const asked = standIn();
  await send('POST', '/api/projects', { id: 'pr1', name: 'Lipids' });
  await send('POST', '/api/research', { id: 'r1', question: 'Q', projectId: 'pr1' });
  await runToEnd(send, 'r1');
  const inProject = async () => (await send('GET', '/api/projects/pr1/notebook')).data.exchanges;
  assert.deepEqual((await inProject()).map((e) => e.id), ['r1']);
  // It works without a paper in the project
  assert.equal((await send('POST', '/api/projects/pr1/ask', { question: 'Which computed a bending modulus?' })).status, 400);
  const more = await send('POST', '/api/projects/pr1/ask', { question: 'Which computed a bending modulus?', foundIn: 'r1' });
  assert.deepEqual(more.data.exchange.sources.map((s) => s.title), [TITLES.b]);

  await send('POST', '/api/papers', { paper: OPEN_PAPER });
  await send('POST', '/api/papers', { paper: { ...OPEN_PAPER, id: 'doc', title: 'Secret plans', sourceRef: 'grant.docx' } });
  for (const id of ['open', 'doc']) await send('PUT', `/api/projects/pr1/papers/${id}`);
  await send('POST', '/api/research', { id: 'r2', question: 'Q2', projectId: 'pr1' });
  await runToEnd(send, 'r2');
  const plan = asked.findLast((a) => a.step === 'plan').text;
  assert.match(plan, /project "Lipids"[\s\S]+- Sterols in membranes/);
  assert.ok(!JSON.stringify(asked).includes('Secret plans'));

  await send('DELETE', '/api/research/r1');
  assert.ok(!(await inProject()).some((e) => e.id === 'r1'));
});

test('a scan whose title was read wrong is known by the title and author that it begins with', () => {
  const scan = (title, ...texts) => ({ id: 's', title, authors: 'KIM LEE', sourceRef: 'scan.pdf', segments: texts.map((displayText) => ({ displayText })) });
  const work = { title: 'The settling of drops in still water', authors: 'Lee K, Wu M' };
  const misread = scan('Jornal of Dr0ps, 41 (1975) 2-9', 'JD 1234', 'THE SETTLING OF DROPS IN STILL WATER KIM LEE and MAY WU* Department of Drops', 'I. SCOPE Drops settle.');
  assert.ok(beginsAs(misread, work));
  assert.equal(findInLibrary([misread], work), misread);
  assert.ok(beginsAs({ ...scan('Jornal 4', 'I. SCOPE Drops settle.'), authors: 'THE SETTLING OF DROPS IN STILL WATER K. LEE' }, work), 'taken for its authors');
  assert.ok(!beginsAs(misread, { ...work, authors: 'Poe E' }), 'of somebody else');
  assert.ok(!beginsAs(misread, { ...work, title: 'The settling of drops' }), 'too short to be sure');
  assert.ok(!beginsAs(scan('Jornal 4', 'Comment on "The settling of drops in still water" by K. Lee'), work), 'only about it');
  assert.ok(!beginsAs(scan('Another view of drops at rest', 'Another view of drops at rest. K. LEE. In The settling of drops in still water we said'), work), 'its own title was read right');
  assert.ok(!beginsAs(scan('Jornal 4', 'word '.repeat(200), 'THE SETTLING OF DROPS IN STILL WATER KIM LEE'), work), 'named later on');
});
