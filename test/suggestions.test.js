import assert from 'node:assert/strict';
import http from 'node:http';
import { after, afterEach, before, mock, test } from 'node:test';
import express from 'express';
import { registerOpenPaperRoute } from '../server/openPaper.js';
import { pauses, readArxivFeed, readDailyPapers } from '../server/archives.js';
import { readEuropePmc, readGroups, registerSuggestionRoute } from '../server/suggestions.js';

const FEED = `<feed><title>arXiv Query</title><entry>
<id>http://arxiv.org/abs/2605.01234v2</id><published>2026-05-10T10:00:00Z</published>
<title>Folding &amp; unfolding
  of proteins</title><summary> A summary with 2 &lt; 3. </summary>
<author><name>Ann One</name></author><author><name>Bo Two</name></author></entry></feed>`;
const EUROPE = {
  resultList: {
    result: [
      { pmcid: 'PMC111', title: 'A <i>good</i> paper.', authorString: 'One A, Two B.', abstractText: '<h4>Aim</h4>Text.', firstPublicationDate: '2026-04-01', citedByCount: 3, journalInfo: { journal: { title: 'A Journal' } } },
      { pmcid: 'PMC222', title: 'No PDF here', firstPublicationDate: '2026-04-01' },
      { title: 'Not in PMC' },
    ],
  },
};
const DAILY = [{ paper: { id: '2605.01234', title: 'Folding', summary: 'S', authors: [{ name: 'Ann One' }], publishedAt: new Date().toISOString(), upvotes: 42 } }, { paper: null }];

const realFetch = globalThis.fetch;
let asked = [];
let down = new Set();
function archives(url) {
  const { hostname, pathname, search } = new URL(url);
  asked.push(decodeURIComponent(`${hostname}${pathname}${search}`.replaceAll('+', ' ')));
  if (down.has(hostname)) return new Response('', { status: 503 });
  if (hostname === 'export.arxiv.org') return new Response(FEED);
  if (hostname === 'www.ebi.ac.uk') return Response.json(EUROPE);
  if (hostname === 'huggingface.co') return Response.json(DAILY);
  if (pathname.endsWith('.pdf')) return new Response('%PDF-1.7 body');
  return new Response(
    search.includes('PMC111')
      ? '<Key>PMC111.2/supplement.pdf</Key><Key>PMC111.2/PMC111.2.pdf</Key>'
      : '<Key>PMC222.1/PMC222.1.xml</Key>'
  );
}

let server;
let base;
before(async () => {
  mock.method(pauses, 'wait', async () => {});
  globalThis.fetch = async (url, options) => (String(url).startsWith(base) ? realFetch(url, options) : archives(String(url)));
  const app = express();
  app.use(express.json());
  registerOpenPaperRoute(app);
  registerSuggestionRoute(app);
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
  asked = [];
  down = new Set();
});

const post = (path, body) =>
  fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('each archive’s answer becomes the same kind of record', () => {
  assert.deepEqual(readArxivFeed(FEED), [
    { ref: '2605.01234', source: 'arxiv', title: 'Folding & unfolding of proteins', authors: 'Ann One, Bo Two', abstract: 'A summary with 2 < 3.', publishedOn: '2026-05-10', venue: 'arXiv' },
  ]);
  assert.equal(readEuropePmc(EUROPE).length, 2);
  assert.equal(readEuropePmc(EUROPE)[0].title, 'A good paper');
  assert.equal(readEuropePmc(EUROPE)[0].citations, 3);
  assert.equal(readDailyPapers(DAILY)[0].votes, 42);
  assert.deepEqual(readDailyPapers({ error: 'x' }), []);
});

test('only plain search phrases are accepted', () => {
  assert.deepEqual(readGroups({ groups: [] }), []);
  assert.ok(readGroups({ groups: [['protein folding']] }));
  for (const groups of [undefined, 'x', [[]], [['a" OR all:x']], [[7]], Array(5).fill(['ab c'])]) {
    assert.equal(readGroups({ groups }), null);
  }
});

test('suggestions join the archives, keep votes and leave out papers without a PDF', async () => {
  const resp = await post('/api/suggestions', { groups: [['protein folding']] });
  const { papers, complete } = await resp.json();
  assert.equal(complete, true);
  assert.deepEqual(papers.map((p) => p.ref).sort(), ['2605.01234', 'PMC111']);
  assert.equal(papers.find((p) => p.ref === '2605.01234').votes, 42);
  assert.ok(asked.some((u) => u.includes('ti:"protein folding" OR abs:"protein folding"')));

  asked = [];
  await post('/api/suggestions', { groups: [['protein folding']] });
  assert.deepEqual(asked, [], 'the second answer comes from memory');
});

test('one archive being down does not empty the list, and is asked again', async () => {
  down.add('huggingface.co');
  const first = await (await post('/api/suggestions', { groups: [['membrane']] })).json();
  assert.equal(first.complete, false);
  assert.equal(first.papers.length, 2);
  down.clear();
  assert.equal((await (await post('/api/suggestions', { groups: [['membrane']] })).json()).complete, true);
});

test('with every archive down the answer is an error', async () => {
  down = new Set(['huggingface.co']);
  assert.equal((await post('/api/suggestions', { groups: [] })).status, 502);
});

test('an open-access PDF is found by its ID', async () => {
  const resp = await post('/api/fetch-open-paper', { ref: 'PMC111' });
  assert.equal(resp.headers.get('content-type'), 'application/pdf');
  assert.match(await resp.text(), /^%PDF/);
  assert.equal((await post('/api/fetch-open-paper', { ref: 'PMC222' })).status, 404);
  assert.equal((await post('/api/fetch-open-paper', { ref: 'PMC1/../x' })).status, 400);
});
