// New papers from the journals and by the authors that a reader follows
import assert from 'node:assert/strict';
import { after, beforeEach, before, mock, test } from 'node:test';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { pauses } from '../server/archives.js';
import { chooseEntries, mergeArticles, readAuthor, readCrossrefArticle } from '../server/followed.js';
import { createBlobs } from './support/storage.js';

const DAY_MS = 86_400_000;
const ABSTRACT = 'We simulate lipid membranes in water. '.repeat(8);
const daysAgo = (n) => new Date(Date.now() - n * DAY_MS).toISOString().slice(0, 10);
const parts = (date) => ({ 'date-parts': [date.split('-').map(Number)] });
const JACS = '1520-5126';
const CHEM = '2451-9294';
const ANNA = { name: 'Anna C. Muster', family: 'Muster', orcid: '0000-0001-2345-6789', place: 'University of Nordheim', with: ['bert beispiel'] };

const item = (doi, issn, more = {}) => ({
  DOI: doi, title: [`Title of ${doi}`], author: [{ given: 'Anna C.', family: 'Muster' }], created: parts(daysAgo(1)), 'container-title': ['Journal of the American Chemical Society'],
  ISSN: [issn], type: 'journal-article', abstract: ABSTRACT, ...more,
});
const record = (doi, authors = [], more = {}) => ({
  doi, title: `Title of ${doi}.`, abstractText: ABSTRACT, authorString: 'Muster A.', firstPublicationDate: daysAgo(2),
  journalInfo: { journal: { title: 'Journal of the American Chemical Society' } }, authorList: { author: authors }, ...more,
});
const inEurope = (firstName, affiliation, orcid) => ({
  firstName, lastName: 'Muster', authorId: orcid && { type: 'ORCID', value: orcid }, authorAffiliationDetailsList: { authorAffiliation: [{ affiliation }] },
});

const realFetch = globalThis.fetch;
let asked;
let down;
let crossref;
let europe;
let env;
function answer(url) {
  const { hostname, pathname, searchParams } = new URL(url);
  asked.push(url);
  if (down.has(hostname)) return new Response('', { status: 503 });
  if (hostname === 'www.ebi.ac.uk') return Response.json({ resultList: { result: europe(searchParams.get('query')) } });
  if (pathname === '/journals') return Response.json({ message: { items: [{ title: 'Food &amp; Chemistry', ISSN: ['0308-8146'], publisher: 'Someone', counts: { 'current-dois': 3 } }, { title: 'Closed long ago', ISSN: ['0000-0000'], counts: { 'current-dois': 0 } }] } });
  if (hostname === 'api.crossref.org') return Response.json({ message: { items: crossref(searchParams.get('filter')) } });
  return new Response('<feed></feed>');
}
before(() => {
  mock.method(pauses, 'wait', async () => {});
  mock.method(console, 'warn', () => {});
  globalThis.fetch = async (url) => answer(String(url));
});
after(() => {
  mock.restoreAll();
  globalThis.fetch = realFetch;
});
beforeEach(() => {
  asked = [];
  down = new Set();
  europe = (query) => (query.includes(JACS) ? [record('10.1021/a')] : []);
  crossref = () => [item('10.1021/A', JACS), item('10.1021/b', JACS), item('10.1016/c', CHEM, { 'container-title': ['Chem'], abstract: undefined })];
  env = { BLOBS: createBlobs() };
});
const handle = createWorkerHandler({ store: {}, verifyAuth: async () => ({ ok: true, user: { uid: 'me' } }) });
async function post(path, body) {
  const response = await handle(new Request(`https://x/api/feed/${path}`, { method: 'POST', body: JSON.stringify(body) }), env, { waitUntil() {} });
  return { status: response.status, ...(await response.json()) };
}
const titles = (found) => found.papers.map((p) => p.title);

test('Crossref’s entries become articles, and covers, notices and news do not', () => {
  const read = (more) => readCrossrefArticle(item('10.1021/X', JACS, more));
  assert.equal(read().ref, '10.1021/x');
  assert.equal(read({ 'published-online': parts('2026-12-03') }).publishedOn, '2026-12-03');
  for (const title of ['Issue Information', 'Front Cover', 'Correction to “A membrane”', 'Inside Back Cover: A membrane']) assert.equal(read({ title: [title] }), null, title);
  assert.equal(read({ author: [] }), null);
  assert.equal(readCrossrefArticle(item('10.1038/d41586-026-1', JACS)), null);
  const preprint = (doi) => readCrossrefArticle(item(doi, undefined, { type: 'posted-content', 'container-title': [], publisher: 'Elsevier BV' }));
  assert.equal(preprint('10.26434/chemrxiv-1-v2').ref, '10.26434/chemrxiv-1');
  assert.deepEqual(['10.26434/x', '10.2139/ssrn.1', '10.21203/rs.3.rs-1', '10.9999/x'].map((doi) => preprint(doi).venue), ['ChemRxiv', 'SSRN', 'Research Square', 'Elsevier BV']);
});

test('an article that both archives have is listed once, with the abstract of either', () => {
  const at = (ref, more) => ({ ref, publishedOn: '2026-12-01', abstract: '', venue: 'J', ...more });
  const merged = mergeArticles([at('10.1/a', { venue: 'Journal' }), at('PMC1', { doi: '10.1/b' })], [at('10.1/a', { abstract: 'Words' }), at('10.1/b'), at('10.1/c', { publishedOn: '2026-12-02' })]);
  assert.deepEqual(merged.map((a) => a.ref), ['10.1/c', '10.1/a', 'PMC1']);
  assert.equal(merged[1].abstract, 'Words');
  assert.equal(merged[1].venue, 'Journal');
});

test('entries without an abstract are left out only where the journal gives them away', () => {
  const [with_, without] = [{ abstract: 'x' }, { abstract: '' }];
  assert.deepEqual(chooseEntries([with_, with_, without]), [with_, with_]);
  assert.equal(chooseEntries([without, without]).length, 2);
});

test('a first look shows what one archive has, and waiting brings the rest, which is kept', async () => {
  const body = { journals: [JACS, CHEM] };
  const first = await post('followed', body);
  assert.deepEqual(first.journals.map(titles), [['Title of 10.1021/a'], []]);
  assert.ok(first.journals.every((j) => j.due));
  assert.ok(!asked.some((url) => url.includes('crossref')), 'nobody waits for the slow one');

  const { journals } = await post('followed', { ...body, wait: true });
  assert.deepEqual(journals.map(titles), [['Title of 10.1021/b', 'Title of 10.1021/a'], ['Title of 10.1016/c']]);
  assert.ok(journals.every((j) => j.complete && !j.due));

  asked = [];
  // Another reader follows one of them
  const again = await post('followed', { journals: [CHEM], wait: true });
  assert.deepEqual(titles(again.journals[0]), ['Title of 10.1016/c']);
  assert.deepEqual(asked, []);
});

test('while Crossref is down, the journal says so and shows what there is', async () => {
  down.add('api.crossref.org');
  const [jacs] = (await post('followed', { journals: [JACS], wait: true })).journals;
  assert.deepEqual([titles(jacs), jacs.complete, jacs.missed], [['Title of 10.1021/a'], false, ['Crossref']]);
});

test('an author’s papers leave out those of others with the name', async () => {
  europe = () => [record('10.1/hers', [inEurope('Anna C', 'University of Nordheim')]), record('10.1/other', [inEurope('Anna', 'University of Suedheim')])];
  crossref = () => [
    item('10.26434/chemrxiv-1', undefined, { type: 'posted-content', author: [{ given: 'Anna', family: 'Muster', ORCID: `https://orcid.org/${ANNA.orcid}` }] }),
    item('10.1/stranger', undefined, { author: [{ given: 'Anna', family: 'Muster', ORCID: 'https://orcid.org/0000-0002-0000-0000' }] }),
  ];
  const [anna] = (await post('followed', { authors: [ANNA], wait: true })).authors;
  assert.deepEqual(titles(anna).sort(), ['Title of 10.1/hers', 'Title of 10.26434/chemrxiv-1']);
  assert.equal(anna.complete, true);
});

test('what is asked for has to be a list of ISSNs and people', async () => {
  for (const body of [{}, { journals: ['x'] }, { journals: [`${JACS} OR ISSN:1`] }, { journals: Array(13).fill(JACS) }, { authors: [{ name: 'Muster' }] }, { authors: 'Anna' }]) {
    assert.equal((await post('followed', body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual(asked, []);
  const read = readAuthor({ ...ANNA, name: 'Anna" OR AUTH:"C. Muster', with: ['bert") beispiel'] });
  assert.ok(!/["():]/.test(JSON.stringify([read.name, read.given, read.with]).replace(/^\[|[",[\]]/g, '')), JSON.stringify(read));
});

test('other journals are found by a word of their name, without those that ended', async () => {
  const { journals } = await post('find-journals', { words: 'food chemistry' });
  assert.deepEqual(journals, [{ issn: '0308-8146', name: 'Food & Chemistry', publisher: 'Someone' }]);
  assert.equal((await post('find-journals', { words: 'x' })).status, 400);
});

test('people are found with what tells them apart', async () => {
  europe = () => [record('10.1/a', [inEurope('Anna C', 'University of Nordheim, Nordheim', ANNA.orcid)]), record('10.1/b', [inEurope('Anna', 'University of Suedheim')])];
  const { people } = await post('find-people', { typed: 'Anna Muster' });
  assert.deepEqual(people.map((p) => p.person.place).sort(), ['University of Nordheim', 'University of Suedheim']);
  assert.ok(people.every((p) => !p.person.alone && p.papers === 1));
  assert.equal((await post('find-people', { typed: ' ' })).status, 400);
});
