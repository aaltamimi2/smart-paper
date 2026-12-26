// The works that a paper cites, on the server: how they are found, and the stars, which are paid for once.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { readStars, starsByCounts } from '../cloudflare/references.js';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { pauses } from '../server/archives.js';
import { fitsEntry, matchArxivList, matchPublisherList, workIdIn } from '../server/citedWorks.js';
import { keyOf, referencesOf } from '../src/lib/references/cited.ts';
import { createBlobs, createDatabase } from './support/storage.js';

const realFetch = globalThis.fetch;
pauses.wait = async () => {};
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
});

const wordsOf = (text) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu));

test('an entry tells its work by a number in it, also where the line was broken', () => {
  assert.equal(workIdIn('Lee K. Drops. J Mem 2020. https://doi.org/10.1021/ jp071097f.'), 'doi:10.1021/jp071097f');
  assert.equal(workIdIn('Wu. Nets. arXiv preprint arXiv:2101.00001v3 (2021).'), 'arxiv:2101.00001');
  assert.equal(workIdIn('Wu. Nets. doi:10.48550/arXiv.2101.00001.'), 'arxiv:2101.00001');
  assert.equal(workIdIn('Mora T, J. Stat. Phys 144, 268 (2011). [PubMed: 15165396]'), 'pmid:15165396');
  assert.equal(workIdIn('Lee K. Drops. J Mem 2020, 12, 1234.5678.'), undefined);
});

test('a record is taken for an entry only when title, or author with year and page, say so', () => {
  const entry = wordsOf('Marrink SJ, Risselada HJ. The MARTINI force field. J Phys Chem B 2007;111:7812.');
  assert.ok(fitsEntry(entry, { title: 'The MARTINI Force Field', author: 'Marrink', year: 2007 }));
  assert.ok(!fitsEntry(entry, { title: 'The MARTINI force field for proteins and sugars', author: 'Marrink', year: 2008 }));
  assert.ok(fitsEntry(wordsOf('S. J. Marrink, J. Phys. Chem. B 111, 7812 (2007).'), { title: 'The MARTINI force field', author: 'Marrink', year: 2007, page: '7812-7824' }));
  assert.ok(!fitsEntry(wordsOf('S. J. Marrink, J. Phys. Chem. B 111, 7812 (2007).'), { title: 'Another one', author: 'Marrink', year: 2007, volume: '111', page: '99' }));
});

test('the lists of arXiv and of publishers are matched to the entries by their words, not only by their place', () => {
  const entries = ['Lee K, Wu M. Drops of oil. J Mem 2020;1:2.', 'Poe E. Rafts in the sea of lipids. 2001.', 'Unknown A. Nothing. 1999.'].map(wordsOf);
  const html = `<ul><li class="ltx_bibitem"> E. Poe (2001) Rafts in the sea of lipids. <a href="https://doi.org/10.1234/POE">Document</a></li>
    <li id="b" class="ltx_bibitem">K. Lee and M. Wu (2020) Drops of oil. J Mem 1, 2. <a href="http://arxiv.org/abs/2001.00001v2">Link</a></li></ul>`;
  assert.deepEqual(matchArxivList(html, entries), ['arxiv:2001.00001', 'doi:10.1234/poe', undefined]);
  const publisher = [{ DOI: '10.1234/POE', author: 'Poe, E.', year: '2001', 'article-title': 'Rafts in the sea of lipids' }, { DOI: '10.1234/lee', unstructured: 'Lee K, Wu M. Drops of oil. J Mem 2020;1:2.' }, { key: 'none' }];
  assert.deepEqual(matchPublisherList(publisher, entries), ['doi:10.1234/lee', 'doi:10.1234/poe', undefined]);
});

test('no list gets more stars than a list can have, and an old work that few cite is no landmark', () => {
  const known = Array.from({ length: 50 }, (_, i) => ({ work: { title: `W${i}`, doi: `10.1234/${i}`, year: 2010, citations: i ? 900 : 12 } }));
  const answer = { stars: [[1, 2, 'Said to be great'], [2, 2, ' Began it \n all '], [2, 1, 'twice'], [99, 2, 'not there'], 'x', ...Array.from({ length: 40 }, (_, i) => [i + 3, 2, 'Kind'])] };
  const stars = readStars(answer, known, new Date('2026-12-26'));
  assert.deepEqual(stars[0], { at: 1, stars: 2, why: 'Began it all' });
  assert.equal(stars.filter((s) => s.stars === 2).length, 6);
  assert.equal(stars.length, 18);
  assert.ok(!stars.some((s) => s.at === 0 && s.stars === 2));
  assert.deepEqual(readStars({ stars: 'no' }, known), []);
});

test('without an AI, citations give the stars, and a list that nobody cites gets none', () => {
  const known = [30, 5200, 240, undefined, 210, 1500, 3, 2, 1, 4].map((citations) => ({ work: { citations } }));
  assert.deepEqual(starsByCounts(known), [
    { at: 1, stars: 2, why: 'Cited 5,200 times' },
    { at: 5, stars: 2, why: 'Cited 1,500 times' },
    { at: 2, stars: 1, why: 'Cited 240 times' },
    { at: 4, stars: 1, why: 'Cited 210 times' },
  ]);
  assert.deepEqual(starsByCounts([undefined, { work: { citations: 5 } }]), []);
});

/* ------------------------------------------------------ The whole way */

const ENTRIES = ['[1] Lee K, Wu M. Drops of oil in water and wine. J Mem 2020;1:2. doi:10.1234/lee', '[2] Poe E. Rafts in the sea of lipids. J Mem 2001;3:4.', '[3] Unknown A. A thesis on nothing at all. 1999.'];
const KEYS = referencesOf({ unread: ENTRIES.map((text) => ({ kind: 'reference', text, afterSegmentIndex: 0 })) }).map(keyOf);
const RECORDS = {
  '10.1234/lee': { source: 'MED', id: '1', doi: '10.1234/lee', title: 'Drops of oil in water and wine.', authorString: 'Lee K, Wu M.', journalTitle: 'J Mem', pubYear: '2020', citedByCount: 40, abstractText: 'We looked at drops.', pmcid: 'PMC7', isOpenAccess: 'Y' },
  '10.1234/poe': { source: 'MED', id: '2', doi: '10.1234/poe', title: 'Rafts in the sea of lipids.', authorString: 'Poe E.', journalTitle: 'J Mem', pubYear: '2001', citedByCount: 4100 },
};

/** The archives and the AI. `asked` has what reached them, and `down` names those that don't answer. */
function standIn({ down = [], refuses = false } = {}) {
  const asked = [];
  const say = (data) => new Response(typeof data === 'string' ? data : JSON.stringify(data));
  globalThis.fetch = async (url, init) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === 'openrouter.ai') {
      const { messages } = JSON.parse(init.body);
      asked.push({ ai: messages[1].content });
      if (refuses) return say({ choices: [{ message: { content: '' }, finish_reason: 'content_filter' }] });
      return say({ choices: [{ message: { content: '{"stars": [[2, 2, "Named the lipid raft"]]}' } }] });
    }
    asked.push({ url: decodeURIComponent(String(url)) });
    if (down.includes(hostname)) return new Response('', { status: 503 });
    if (hostname === 'www.ebi.ac.uk') {
      const query = searchParams.get('query');
      return say({ resultList: { result: Object.values(RECORDS).filter((r) => query.includes(r.doi) || query.includes(`EXT_ID:${r.id}`) || (query.includes('AUTH:"Poe"') && r.id === '2')) } });
    }
    if (hostname === 'pmc-oa-opendata.s3.amazonaws.com') return say('<Key>PMC7.1/PMC7.1.pdf</Key>');
    if (hostname === 'api.crossref.org') return say({ message: pathname === '/works' ? { items: [] } : {} });
    return say('<feed></feed>');
  };
  return asked;
}

async function createLibrary() {
  const { sqlite, DB } = createDatabase();
  const env = { DB, BLOBS: createBlobs() };
  const handler = createWorkerHandler({ verifyAuth: async (request) => ({ ok: true, user: { uid: request.headers.get('x-who'), email: request.headers.get('x-who') } }) });
  const send = async (method, path, body, { who = 'a@x.y', key = 'k' } = {}) => {
    const headers = { 'Content-Type': 'application/json', 'x-who': who, ...(key && { 'x-openrouter-key': key }) };
    const response = await handler(new Request(`http://localhost/api/papers${path}`, { method, headers, ...(body && { body: JSON.stringify(body) }) }), env);
    return { status: response.status, ...(await response.json()) };
  };
  const add = (id, more) =>
    send('POST', '', {
      paper: {
        id, title: `Paper ${id} about membranes`, authors: 'A. Author', venue: '', abstract: '', sourceType: 'pdf', sourceRef: `${id}.pdf`, pageCount: 3, status: 'ready', mathMode: 'professor', figureInterludes: false,
        chapters: [], symbolRegistry: [], pronunciationGlossary: [], estimatedDurationMs: 1, progressSegmentIndex: 0, createdAt: 1, updatedAt: 1,
        segments: [{ id: 's0', index: 0, chapterId: 'c', chapterTitle: 'C', type: 'prose', pageNumber: 1, displayText: 'As shown [1, 2, 3].', spokenText: 'As shown.', estimatedDurationMs: 1 }],
        unread: ENTRIES.map((text) => ({ kind: 'reference', text, afterSegmentIndex: 0 })),
        ...more,
      },
    });
  await add('p1');
  return { send, sqlite, add };
}

test('a tapped reference is looked up once, first what it is and then its abstract and an open copy', async () => {
  const asked = standIn();
  const { send } = await createLibrary();
  const first = await send('POST', '/p1/references/look', { keys: [KEYS[0]] });
  assert.equal(first.status, 200, first.error);
  assert.deepEqual(Object.keys(first.references), [KEYS[0]]);
  assert.equal(first.references[KEYS[0]].work.title, 'Drops of oil in water and wine');
  assert.equal(first.references[KEYS[0]].isDetailed, false);
  const { references } = await send('POST', '/p1/references/look', { keys: [KEYS[0]], detail: true });
  assert.equal(references[KEYS[0]].work.abstract, 'We looked at drops.');
  assert.equal(references[KEYS[0]].work.open, 'PMC7');
  const before = asked.length;
  await send('POST', '/p1/references/look', { keys: [KEYS[0]], detail: true });
  assert.equal(asked.length, before, 'the archives are not asked again');
  assert.ok(!asked.some((a) => a.ai), 'nor is the AI');

  const { references: poe } = await send('POST', '/p1/references/look', { keys: [KEYS[1]] });
  assert.equal(poe[KEYS[1]].work.doi, '10.1234/poe', 'an entry without a number is found by its author and title');
  const { references: none } = await send('POST', '/p1/references/look', { keys: [KEYS[2]] });
  assert.deepEqual([none[KEYS[2]].work, none[KEYS[2]].isLookedUp], [null, true]);
});

test('an archive that is down is no proof that there is nothing', async () => {
  standIn({ down: ['www.ebi.ac.uk', 'api.crossref.org'] });
  const { send } = await createLibrary();
  assert.equal((await send('POST', '/p1/references/look', { keys: [KEYS[1]] })).status, 502);
  standIn();
  assert.equal((await send('POST', '/p1/references/look', { keys: [KEYS[1]] })).references[KEYS[1]].work.doi, '10.1234/poe');
});

test('the stars come for the whole list with one question to the AI, and are kept', async () => {
  const asked = standIn();
  const { send } = await createLibrary();
  await send('POST', '/p1/references/stars', { step: 'find' });
  const { references } = await send('POST', '/p1/references/stars', { step: 'rate' });
  assert.deepEqual(KEYS.map((k) => references[k].stars), [0, 2, 0]);
  assert.equal(references[KEYS[1]].why, 'Named the lipid raft');
  const [{ ai }] = asked.filter((a) => a.ai);
  assert.match(ai, /2\. Rafts in the sea of lipids \(Poe E, J Mem, 2001\) Cited 4100 times\./);
  assert.match(ai, /3\. Unknown A\. A thesis on nothing at all/, 'one that nobody knows goes along as it is printed');

  await send('POST', '/p1/references/stars', { step: 'rate' });
  assert.equal(asked.filter((a) => a.ai).length, 1, 'it is not paid for twice');
  const kept = await send('GET', '/p1/references');
  assert.equal(kept.references[KEYS[1]].stars, 2);
  await send('POST', '/p1/references/stars', { step: 'rate', again: true });
  assert.equal(asked.filter((a) => a.ai).length, 2, 'unless the reader asks for it');
});

test('a list that the content filter refuses, or without an AI, gets its stars from citations', async () => {
  for (const [options, key] of [[{ refuses: true }, 'k'], [{}, '']]) {
    standIn(options);
    const { send } = await createLibrary();
    await send('POST', '/p1/references/stars', { step: 'find' });
    const { status, references } = await send('POST', '/p1/references/stars', { step: 'rate' }, { key });
    assert.equal(status, 200);
    assert.deepEqual(KEYS.map((k) => [references[k].stars, references[k].ratedBy]), [[0, 'counts'], [2, 'counts'], [0, 'counts']]);
  }
});

test('a work that two papers cite names the other, and it all goes with the paper and stays with its reader', async () => {
  standIn();
  const { send, sqlite, add } = await createLibrary();
  await add('p2');
  await send('POST', '/p1/references/look', { keys: [KEYS[0]] });
  const { references } = await send('POST', '/p2/references/look', { keys: [KEYS[0]] });
  assert.deepEqual(references[KEYS[0]].alsoIn, ['p1']);
  assert.equal((await send('POST', '/p1/references/look', { keys: [KEYS[0]] }, { who: 'b@x.y' })).status, 404);
  assert.deepEqual((await send('GET', '/p1/references', undefined, { who: 'b@x.y' })).references, {});
  await send('DELETE', '/p1');
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM paper_references WHERE paper_id = 'p1'").get().n, 0);
  assert.deepEqual((await send('GET', '/p2/references')).references[KEYS[0]].alsoIn, []);
});

test('what the reader wrote is sent to no archive', async () => {
  const asked = standIn();
  const { send, add } = await createLibrary();
  await add('own', { sourceRef: 'draft.docx', pageCount: 0 });
  assert.equal((await send('POST', '/own/references/look', { keys: [KEYS[0]] })).status, 400);
  assert.equal((await send('POST', '/own/references/stars', { step: 'find' })).status, 400);
  assert.equal(asked.length, 0);
});
