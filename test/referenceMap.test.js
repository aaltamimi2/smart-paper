// The map of a paper's references on the server: which cite each other, their order, and the ones that were picked.
import assert from 'node:assert/strict';
import { afterEach, mock, test } from 'node:test';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { pauses } from '../server/archives.js';
import { matchRecords } from '../server/citedWorks.js';
import { keyOf, referencesOf } from '../src/lib/references/cited.ts';
import { createBlobs, createDatabase } from './support/storage.js';

const realFetch = globalThis.fetch;
pauses.wait = async () => {};
afterEach(() => {
  globalThis.fetch = realFetch;
  mock.restoreAll();
});

const TITLES = ['Drops of oil in water and wine', 'Rafts in the sea of lipids', 'Learned nets for drops and bubbles', 'On the shape of very small drops'];
const NAMES = ['Lee', 'Poe', 'Ray', 'Kim'];
const listOf = (count, line) => Array.from({ length: count }, (_, i) => line(i));
const unreadOf = (texts) => texts.map((text) => ({ kind: 'reference', text, afterSegmentIndex: 1 }));
const WITH_DOI = listOf(4, (i) => `[${i + 1}] ${NAMES[i]} A. ${TITLES[i]}. J Mem ${2000 + i};1:2. doi:10.1234/w${i}`);
const WITHOUT = listOf(4, (i) => `[${i + 1}] ${NAMES[i]} A. ${TITLES[i]}. J Mem ${2000 + i};1:2.`);
const keysOf = (texts) => referencesOf({ unread: unreadOf(texts) }).map(keyOf);

/** The archives and the AI. The third work cites the first two, and the fourth cites the first. */
function standIn({ down = [], order = '{"order": [[2, "Named the raft"], [1]]}' } = {}) {
  const asked = [];
  const cited = [[], [], [0, 1], [0]];
  const say = (data) => new Response(typeof data === 'string' ? data : JSON.stringify(data));
  globalThis.fetch = async (url, init) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === 'openrouter.ai') {
      const { model, messages } = JSON.parse(init.body);
      asked.push({ model, ai: messages[1].content });
      const content = messages[0].content.includes('order in which') ? order : '{"stars": [[2, 2, "Named it"]]}';
      return say({ choices: [{ message: { content } }] });
    }
    asked.push({ hostname, pathname, select: searchParams.get('select') });
    if (down.includes(hostname)) return new Response('', { status: 503 });
    if (hostname === 'www.ebi.ac.uk') {
      const query = searchParams.get('query');
      const records = TITLES.map((title, i) => ({ source: 'MED', id: String(i + 1), doi: `10.1234/w${i}`, title: `${title}.`, authorString: `${NAMES[i]} A.`, journalTitle: 'J Mem', pubYear: String(2000 + i), citedByCount: i === 1 ? 4100 : 10 }));
      return say({ resultList: { result: records.filter((r) => query.includes(`"${r.doi}"`)) } });
    }
    if (hostname === 'api.crossref.org') {
      // The publisher of the paper itself gives numbers and nothing else
      if (pathname !== '/works') return say({ message: { reference: TITLES.map((_, i) => ({ key: `r${i}`, DOI: `10.1234/W${i}` })) } });
      const filter = searchParams.get('filter') ?? '';
      if (searchParams.get('select') !== 'DOI,reference') return say({ message: { items: [] } });
      return say({ message: { items: cited.flatMap((list, i) => (filter.includes(`doi:10.1234/w${i}`) ? [{ DOI: `10.1234/W${i}`, reference: list.map((n) => ({ DOI: `10.1234/w${n}` })) }] : [])) } });
    }
    return say('<feed></feed>');
  };
  return asked;
}

async function createLibrary(entries = WITH_DOI) {
  const { sqlite, DB } = createDatabase();
  const env = { DB, BLOBS: createBlobs() };
  const handler = createWorkerHandler({ verifyAuth: async (request) => ({ ok: true, user: { uid: request.headers.get('x-who'), email: request.headers.get('x-who') } }) });
  const send = async (method, path, body, { who = 'a@x.y', key = 'k' } = {}) => {
    const headers = { 'Content-Type': 'application/json', 'x-who': who, ...(key && { 'x-openrouter-key': key }) };
    const response = await handler(new Request(`http://localhost/api/${path}`, { method, headers, ...(body && { body: JSON.stringify(body) }) }), env);
    return { status: response.status, ...(await response.json()) };
  };
  const segment = (index, displayText) => ({ id: `s${index}`, index, chapterId: 'c', chapterTitle: 'C', type: 'prose', pageNumber: 1, displayText, spokenText: 'So.', estimatedDurationMs: 1 });
  const add = (id, more) =>
    send('POST', 'papers', {
      paper: {
        id, title: `Paper ${id} about membranes`, authors: 'A. Author', venue: '', abstract: '', sourceType: 'pdf', sourceRef: `${id}.pdf`, pageCount: 3, status: 'ready', mathMode: 'professor', figureInterludes: false,
        chapters: [], symbolRegistry: [], pronunciationGlossary: [], estimatedDurationMs: 1, progressSegmentIndex: 0, createdAt: 1, updatedAt: 1,
        segments: [segment(0, 'Drops float. Rafts were named before [2, 3]. So it is [4].'), segment(1, 'As shown [1, 2].')],
        unread: unreadOf(entries),
        ...more,
      },
    });
  await add('p1');
  return { send, sqlite, add };
}

const KEYS = keysOf(WITH_DOI);
async function rankAll(send, more, options) {
  await send('POST', 'papers/p1/references/stars', { step: 'find' }, options);
  await send('POST', 'papers/p1/references/stars', { step: 'rate' }, options);
  await send('POST', 'papers/p1/references/map', { step: 'link' }, options);
  return send('POST', 'papers/p1/references/map', { step: 'rank', ...more }, options);
}

test('records are matched to entries by title with author or year, the longest title first', () => {
  const words = (text) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu));
  const works = [
    { doi: '1/a', title: 'Drops of oil', authors: 'Lee K, Wu M', year: 2001 },
    { doi: '1/b', title: 'Drops of oil in water and wine', authors: 'Lee K', year: 2001 },
    { doi: '1/c', title: 'Rafts', year: 2001 },
  ];
  assert.deepEqual(matchRecords(works, [words('Lee K. Drops of oil in water and wine. 2001'), words('Lee K. Drops of oil. 1999'), words('Poe E. Drops of oil. 1999'), words('Poe. Rafts 2001')]), ['1/b', '1/a', undefined, undefined].map((d) => d && `doi:${d}`));
});

test('a publisher that gives numbers alone still tells which works a paper cites', async () => {
  standIn();
  const { send, add } = await createLibrary();
  await add('p2', { unread: unreadOf(WITHOUT), abstract: 'See https://doi.org/10.9999/own', sourceRef: '10.9999_own.pdf' });
  globalThis.fetch = ((inner) => async (url, init) => {
    const { hostname, searchParams } = new URL(url);
    // The paper itself is found by its title
    if (hostname === 'api.crossref.org' && searchParams.get('query.bibliographic')?.includes('Paper p2')) return new Response(JSON.stringify({ message: { items: [{ DOI: '10.9999/own', title: ['Paper p2 about membranes'], author: [{ family: 'Author', given: 'A.' }] }] } }));
    return inner(url, init);
  })(globalThis.fetch);
  const { references } = await send('POST', 'papers/p2/references/stars', { step: 'find' });
  assert.deepEqual(keysOf(WITHOUT).map((k) => references[k]?.work?.doi), [0, 1, 2, 3].map((i) => `10.1234/w${i}`));
});

test('a list that did not come is asked for again, and is not kept as empty', async () => {
  standIn({ down: ['api.crossref.org', 'www.ebi.ac.uk'] });
  const { send, add, sqlite } = await createLibrary();
  await add('p2', { unread: unreadOf(WITHOUT) });
  await send('POST', 'papers/p2/references/look', { keys: [keysOf(WITHOUT)[0]] });
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM paper_references WHERE paper_id = 'p2'").get().n, 0);
});

test('the order comes with one question to the AI, which knows how the paper uses each work, and is kept', async () => {
  const asked = standIn();
  const { send } = await createLibrary();
  assert.deepEqual((await send('GET', 'papers/p1/references/map')).map, { links: null, order: null });
  const { status, map } = await rankAll(send);
  assert.equal(status, 200);
  assert.deepEqual(map.links, [[KEYS[2], KEYS[0]], [KEYS[2], KEYS[1]], [KEYS[3], KEYS[0]]]);
  assert.deepEqual(map.order.slice(0, 2), [{ key: KEYS[1], why: 'Named the raft' }, { key: KEYS[0] }]);
  assert.equal(map.order.length, 4, 'those that it left out follow');
  const questions = asked.filter((a) => a.ai);
  assert.equal(questions.length, 2, 'one for the stars and one for the order');
  assert.ok(questions.every((q) => q.model === 'meta/muse-ember-1.1'));
  assert.match(questions[1].ai, /2\. Rafts in the sea of lipids .* 2 stars\. Cited by 1 of the others\. Named in 2 passages: “Rafts were named before \[2, 3\]\.”/);

  await send('POST', 'papers/p1/references/map', { step: 'rank' });
  assert.equal(asked.filter((a) => a.ai).length, 2, 'it is not paid for twice');
  assert.deepEqual((await send('GET', 'papers/p1/references/map')).map, map);
  await send('POST', 'papers/p1/references/map', { step: 'rank', again: true });
  assert.equal(asked.filter((a) => a.ai).length, 3, 'unless the reader asks for it');
});

test('nothing but the ranking itself asks the AI', async () => {
  const asked = standIn();
  const { send } = await createLibrary();
  await send('GET', 'papers/p1/references/map');
  await send('POST', 'papers/p1/references/stars', { step: 'find' });
  await send('POST', 'papers/p1/references/map', { step: 'link' });
  await send('PATCH', 'papers/p1/references/picks', { keys: [KEYS[0]] });
  await send('GET', 'picks');
  assert.equal(asked.filter((a) => a.ai).length, 0);
});

test('without a key the order goes by counts', async () => {
  const asked = standIn();
  const { send } = await createLibrary();
  const { map } = await rankAll(send, {}, { key: '' });
  assert.equal(map.rankedBy, 'counts');
  assert.deepEqual(map.order.slice(0, 2), [{ key: KEYS[1] }, { key: KEYS[0] }], 'the landmark, and then the one that two others cite');
  assert.equal(asked.filter((a) => a.ai).length, 0);
});

test('of a long list the AI is asked for the first 60', async () => {
  const asked = [];
  standIn();
  const inner = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('openrouter.ai')) asked.push(JSON.parse(init.body).messages[0].content);
    return inner(url, init);
  };
  const { send } = await createLibrary(listOf(80, (i) => `[${i + 1}] Lee A. Work number ${i} on drops. J Mem 2001;1:${i}. doi:10.1234/z${i}`));
  const { map } = await rankAll(send);
  assert.match(asked.at(-1), /the 60 most important of the 80/);
  assert.equal(map.order.length, 80);
});

test('picks are kept with what is known of them, go with their paper, and stay with their reader', async () => {
  standIn();
  const { send, add } = await createLibrary();
  await add('p2');
  const pick = (paper, body, options) => send('PATCH', `papers/${paper}/references/picks`, body, options);
  const { picks } = await pick('p1', { keys: [KEYS[1], KEYS[0], 'nothing'] });
  assert.deepEqual(picks.map((p) => [p.key, p.place, p.work]), [[KEYS[0], 0, null], [KEYS[1], 1, null]]);
  assert.match(picks[0].entry, /^Lee A\. Drops of oil/);
  await pick('p2', { keys: [KEYS[3]] });
  await rankAll(send);
  const [first, second, other] = (await send('GET', 'picks')).picks;
  assert.deepEqual([first.work.title, first.rank, first.stars], [TITLES[0], 1, 0]);
  assert.deepEqual([second.rank, second.stars], [0, 2]);
  assert.deepEqual([other.paperId, other.rank], ['p2', undefined]);

  // Read, picked again without a word about that, not read, and by its shelf
  for (const [body, done] of [[{ done: true }, true], [{}, true], [{ done: false }, false], [{ done: null }, undefined]]) {
    assert.equal((await pick('p1', { keys: [KEYS[0]], ...body })).picks[0].done, done);
  }
  assert.deepEqual((await pick('p1', { keys: [KEYS[0]], isPicked: false })).picks.map((p) => p.key), [KEYS[1]]);
  assert.equal((await pick('p1', { keys: ['nothing'] })).status, 400);
  assert.equal((await pick('p1', { keys: [KEYS[0]] }, { who: 'b@x.y' })).status, 404);
  assert.deepEqual((await send('GET', 'picks', undefined, { who: 'b@x.y' })).picks, []);
  assert.deepEqual((await send('GET', 'papers/p1/references/map', undefined, { who: 'b@x.y' })).map, { links: null, order: null });
  await send('DELETE', 'papers/p1');
  assert.deepEqual((await send('GET', 'picks')).picks.map((p) => p.paperId), ['p2']);
});
