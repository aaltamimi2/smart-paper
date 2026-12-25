import assert from 'node:assert/strict';
import http from 'node:http';
import { after, afterEach, before, mock, test } from 'node:test';
import express from 'express';
import { gatherSoon, getTwice, pauses, plainTex, searchArxiv } from '../server/archives.js';
import { readPmcFiles } from '../server/openPaper.js';
import { firstFigure, onTopic, readArticles, readChemrxiv, readTopic, registerFeedRoutes, topicTerms, venueName } from '../server/feed.js';

const ABSTRACT = 'We run Martini simulations of lipid membranes. '.repeat(6);
const article = (doi, title, extra = {}) => ({
  doi, title, abstractText: ABSTRACT, authorString: 'One A.', firstPublicationDate: '2026-12-01', citedByCount: 2,
  journalInfo: { journal: { title: 'Science (New York, N.Y.)' } }, ...extra,
});
const EUROPE = {
  resultList: {
    result: [
      article('10.1126/A', 'Closed Sr&lt;sub&gt;2&lt;/sub&gt;Ru.'),
      article('10.1038/b', 'Open to all', { pmcid: 'PMC111' }),
      article('10.1038/c', 'Correction: Open to all'),
      article('10.1038/d', 'Some comment', { pubTypeList: { pubType: ['Comment', 'Journal Article'] } }),
      article('10.1038/e', 'No abstract', { abstractText: 'Short.' }),
    ],
  },
};
const CHEMRXIV = {
  message: {
    items: [
      { DOI: '10.26434/chemrxiv-2026-abc12-v2', title: ['Martini for polymers'], abstract: `<jats:p>${ABSTRACT}</jats:p>`, author: [{ given: 'Ann', family: 'One' }], posted: { 'date-parts': [[2026, 12, 3]] } },
      { title: ['No DOI'] },
    ],
  },
};
const BUCKET = ['PMC111.1/x_Fig10_HTML.webp', 'PMC111.1/x_Fig2_HTML.webp', 'PMC111.1/x_Fig1_ESM.webp', 'PMC111.1/x_Equ1_HTML.webp', 'PMC111.1/PMC111.1.pdf'];
const PAGE = `<img src="/logo.svg" alt=""><img src="2612.00001v1/small.png" class="ltx_graphics" width="40" height="40">
<img src="2612.00001v1/x1.png" id="F1" class="ltx_graphics ltx_centering" width="600" height="400">`;

const realFetch = globalThis.fetch;
let down = new Set();
let asked = [];
function archives(url) {
  const { hostname, search, searchParams } = new URL(url);
  asked.push(hostname + decodeURIComponent(search.replaceAll('+', ' ')));
  if (down.has(hostname)) return new Response('', { status: 503 });
  if (hostname === 'www.ebi.ac.uk') return Response.json(EUROPE);
  if (hostname === 'api.crossref.org') return Response.json(CHEMRXIV);
  if (hostname === 'huggingface.co') return Response.json([]);
  if (hostname === 'export.arxiv.org') return new Response('<feed></feed>');
  if (hostname === 'arxiv.org') return new Response(PAGE);
  return new Response(BUCKET.filter((key) => key.startsWith(searchParams.get('prefix') ?? '')).map((key) => `<Key>${key}</Key>`).join(''));
}

let server;
let base;
before(async () => {
  mock.method(pauses, 'wait', async () => {});
  globalThis.fetch = async (url, options) => (String(url).startsWith(base) ? realFetch(url, options) : archives(String(url)));
  const app = express();
  app.use(express.json());
  registerFeedRoutes(app);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  mock.restoreAll();
  globalThis.fetch = realFetch;
  server.close();
});
afterEach(() => {
  down = new Set();
  asked = [];
});
const post = (path, body = {}) =>
  fetch(`${base}/api/feed/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('news, comments and corrections are left out', () => {
  assert.deepEqual(readArticles(EUROPE).map((a) => a.title), ['Closed Sr2Ru', 'Open to all']);
});

test('journals are named as they print it', () => {
  assert.equal(venueName('Science (New York, N.Y.)'), 'Science');
  assert.equal(venueName('Journal of chemical theory and computation'), 'Journal of Chemical Theory and Computation');
  assert.equal(venueName('The journal of physical chemistry. B'), 'The Journal of Physical Chemistry B');
  assert.equal(venueName('Physical chemistry chemical physics : PCCP'), 'Physical Chemistry Chemical Physics');
  assert.equal(venueName('bioRxiv'), 'bioRxiv');
});

test('ChemRxiv preprints are listed once, without their version', () => {
  const [paper, ...none] = readChemrxiv(CHEMRXIV);
  assert.deepEqual(none, []);
  assert.equal(paper.ref, '10.26434/chemrxiv-2026-abc12');
  assert.equal(paper.doi, '10.26434/chemrxiv-2026-abc12-v2');
  assert.equal(paper.publishedOn, '2026-12-03');
  assert.equal(paper.authors, 'Ann One');
});

test('short forms are searched as what papers write', () => {
  assert.deepEqual(topicTerms('MD'), ['molecular dynamics']);
  assert.deepEqual(topicTerms('MD of the lipids'), ['molecular dynamics', 'lipids']);
  assert.deepEqual(topicTerms('constructor'), ['constructor']);
});

test('leftover TeX becomes the characters it stands for, and formulas stay', () => {
  assert.equal(plainTex('A 360^circ view, 90$^\\circ$ apart'), 'A 360° view, 90° apart');
  assert.equal(plainTex('objective---predicting Accuracy--Cost'), 'objective—predicting Accuracy–Cost');
  assert.equal(plainTex("``quoted'' \\emph{words}, 5\\%, run --flag"), '“quoted” words, 5%, run --flag');
  assert.equal(plainTex('It {\\em really} works, {\\bf twice}'), 'It really works, twice');
  assert.equal(plainTex('where $x--y^\\circ$ holds'), 'where $x--y^\\circ$ holds');
});

test('a topic can’t carry search syntax', () => {
  assert.equal(readTopic({ topic: '  martini   simulations ' }), 'martini simulations');
  for (const topic of ['', 'a', 'x" OR ti:"y', '(a OR b)', 7, undefined, 'a'.repeat(61)]) assert.equal(readTopic({ topic }), null);
});

test('words apart count only when few articles hold them side by side', () => {
  const make = (title, i) => ({ title, abstract: '', ref: String(i) });
  const apart = make('Simulation with the Martini force field', 'apart');
  assert.deepEqual(onTopic([apart, make('Martini in a bar', 1)], ['martini', 'simulations']), [apart]);
  const many = Array.from({ length: 25 }, (_, i) => make('Martini simulations', i));
  assert.equal(onTopic([apart, ...many], ['martini', 'simulations']).length, 25);
});

test('arXiv gets three seconds between two requests', async (t) => {
  const steps = asked;
  t.mock.method(pauses, 'wait', async (ms) => {
    steps.push(`pause of ${ms} ms`);
    await new Promise(setImmediate);
    steps.push('pause over');
  });
  const search = () => searchArxiv('all:water', { days: 1, max: 1, sortBy: 'relevance' }, Date.now());
  await Promise.all([search(), search()]);
  assert.deepEqual(steps.slice(0, 4).map((s) => s.split('?')[0]), ['export.arxiv.org', 'pause of 3000 ms', 'pause over', 'export.arxiv.org']);
});

test('a busy archive is asked a second time, after a pause', async (t) => {
  down.add('www.ebi.ac.uk');
  t.mock.method(pauses, 'wait', async (ms) => {
    asked.push(`pause of ${ms} ms`);
    down.clear();
  });
  assert.equal((await getTwice('https://www.ebi.ac.uk/', 800)).status, 200);
  assert.deepEqual(asked, ['www.ebi.ac.uk', 'pause of 800 ms', 'www.ebi.ac.uk']);
});

const isDue = (response) => response.headers.get('X-Feed-Due') === '1';

test('an article with a public PDF opens here and shows its first figure', async () => {
  const { papers, complete, searchedAs } = await (await post('topic', { topic: 'martini simulations', wait: true })).json();
  assert.equal(complete, true);
  assert.equal(searchedAs, 'martini simulations');
  const open = papers.find((p) => p.title === 'Open to all');
  assert.equal(open.source, 'pmc');
  assert.equal(open.ref, 'PMC111');
  assert.match(open.figure, /x_Fig2_HTML\.webp$/);
  assert.equal(papers.find((p) => p.title === 'Closed Sr2Ru').source, 'doi');
  assert.ok(papers.some((p) => p.venue === 'ChemRxiv'));
  asked = [];
  for (const wait of [false, true]) {
    const again = await post('topic', { topic: 'Martini simulations', wait });
    assert.equal(isDue(again), false);
    assert.equal((await again.json()).papers.length, papers.length);
  }
  assert.deepEqual(asked, [], 'later answers come from what was kept');
});

test('a first look doesn’t wait for ChemRxiv, and says that more is due', async () => {
  const response = await post('topic', { topic: 'lipid membranes' });
  assert.equal(isDue(response), true);
  const { papers, complete } = await response.json();
  assert.equal(complete, false);
  assert.ok(papers.length > 0 && papers.every((p) => p.venue !== 'ChemRxiv'));
  assert.ok(!asked.some((a) => a.startsWith('api.crossref.org')));
});

test('a first look leaves slow archives out, unless nothing else has come', async () => {
  const later = (ms, papers) => new Promise((resolve) => setTimeout(resolve, ms, papers));
  const a = { ref: 'a' };
  const b = { ref: 'b' };
  assert.deepEqual(await gatherSoon([later(5, [a]), later(200, [b])], 50), [a]);
  assert.deepEqual(await gatherSoon([later(100, [b]), later(5, []), later(400, [a])], 20), [b]);
  assert.deepEqual(await gatherSoon([Promise.reject(new Error('down')), later(5, [])], 1000), []);
  assert.deepEqual(await gatherSoon([later(5, []), later(400, [a])], 20, 60), [], 'nothing by the limit');
});

test('a first look with nothing in it says so, and that more is due', async () => {
  down = new Set(['www.ebi.ac.uk', 'export.arxiv.org']);
  const first = await post('topic', { topic: 'martini' });
  assert.equal(isDue(first), true);
  assert.deepEqual((await first.json()).papers, []);
  const response = await post('topic', { topic: 'martini', wait: true });
  assert.equal(isDue(response), false);
  assert.deepEqual((await response.json()).papers.map((p) => p.venue), ['ChemRxiv']);
});

test('the hot list survives one archive being down', async () => {
  down.add('api.crossref.org');
  const { papers, complete } = await (await post('hot', { wait: true })).json();
  assert.equal(complete, false);
  assert.equal(papers.length, 2);
});

test('with every archive down there is no answer, and nothing is kept', async () => {
  down = new Set(['www.ebi.ac.uk', 'export.arxiv.org', 'api.crossref.org']);
  assert.equal((await post('topic', { topic: 'polymers', wait: true })).status, 502);
  down = new Set();
  assert.equal((await post('topic', { topic: 'polymers', wait: true })).status, 200);
});

test('a figure is found on the arXiv page, and logos are passed over', async () => {
  assert.deepEqual(await (await post('figure', { ref: '2612.00001' })).json(), { figure: 'https://arxiv.org/html/2612.00001v1/x1.png' });
  assert.equal((await post('figure', { ref: '../x' })).status, 400);
  assert.equal(firstFigure('<img src="https://evil.example/x.png" class="ltx_graphics" width="600" height="400">', 'https://arxiv.org/html/1'), null);
});

test('a paper without a PDF or figure has neither', async () => {
  assert.deepEqual(await readPmcFiles('PMC999'), { pdf: null, figure: null });
});
