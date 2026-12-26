// Roadmaps: how a list of papers is read, which paper comes next, and what the server finds out and keeps.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createWorkerHandler } from '../cloudflare/worker.js';
import { pauses } from '../server/archives.js';
import { MOST_STEPS, readList } from '../src/lib/roadmap/readList.ts';
import { asRun, authorsOf, linkOfStep, nextOf, roadmapIn, shortName, stepOf, stepsOn, titleOf, viewSteps } from '../src/lib/roadmap/steps.ts';
import { createBlobs, createDatabase } from './support/storage.js';

const realFetch = globalThis.fetch;
pauses.wait = async () => {};
afterEach(() => {
  globalThis.fetch = realFetch;
});

const RANKED = `# Top 4 papers on drops

A ranked list, made for one afternoon.

## Mastery map
| Phase | Papers | Pace | What you will know |
|---|---|---|---|
| Tier 1 — The Core | #1 – #2 | Week 1 | How drops form |

## Tier 1 — The Core (#1 – #2)
Read these first.

### [x] #1 — The Definitive Review ✓ Read
Lee, K.; Wu, M. (2020). Drops of oil in water and wine. Journal of Drops, 4(2), 10–20. DOI: 10.1234/lee
**Why #1:** Explains the **surface tension** $\\gamma$ of every drop.

### [ ] #2 — Rafts → Up next
Poe, E. (2001). Rafts in the sea of lipids. Journal of Drops, 3(1).

## Tier 2 — More
### [ ] #3 — Networks
Ray, A. (2019). Learned nets for drops and bubbles. arXiv:1901.00001.

### [ ] #4 — Old
Kim, S. (1973). On the shape of very small drops. Z. Drops, 1, 1.

## Fast tracks
- **Sprint A — Only theory:** \`#4 → #1 → #2\`
`;

test('a ranked list keeps its order, parts, reasons, ticks and shorter ways', () => {
  const list = readList(RANKED);
  assert.equal(list.name, 'Top 4 papers on drops');
  assert.match(list.about, /made for one afternoon/);
  assert.deepEqual(list.papers.map((p) => [p.number, p.title, p.year, p.part, Boolean(p.isDone)]), [
    [1, 'Drops of oil in water and wine', 2020, 0, true],
    [2, 'Rafts in the sea of lipids', 2001, 0, false],
    [3, 'Learned nets for drops and bubbles', 2019, 1, false],
    [4, 'On the shape of very small drops', 1973, 1, false],
  ]);
  const [first, , third] = list.papers;
  assert.equal(first.headline, 'The Definitive Review');
  assert.equal(first.doi, '10.1234/lee');
  assert.match(first.why, /\*\*surface tension\*\* \$\\gamma\$/);
  assert.equal(third.arxiv, '1901.00001');
  assert.match(list.parts[0].name, /The Core/);
  assert.equal(list.parts[0].pace, 'Week 1');
  assert.equal(list.parts[0].goal, 'How drops form');
  assert.deepEqual(list.paths.map((p) => p.numbers), [[4, 1, 2]]);
});

test('lists in other forms are read too', () => {
  const titles = (text) => readList(text).papers.map((p) => p.title);
  const both = ['Drops of oil in water and wine', 'Rafts in the sea of lipids'];
  assert.deepEqual(titles(`1. **${both[0]}** — Lee et al. (2020)\n   Explains drops.\n2. **${both[1]}** (Poe, 2001) – The first on rafts.`), both);
  assert.deepEqual(titles(`| # | Paper | Authors | Year |\n|---|---|---|---|\n| 1 | [${both[0]}](https://doi.org/10.1234/lee) | Lee et al. | 2020 |\n| 2 | ${both[1]} | Poe | 2001 |`), both);
  assert.deepEqual(titles(`- ${both[0]} (Lee et al., 2020)\n- *${both[1]}*, Poe 2001`), both);
  // Points about a paper are no papers
  assert.deepEqual(titles(`### 1. ${both[0]}\n**Lee et al., 2020**\n\nKey takeaways:\n1. Drops merge\n2. Oil floats\n\n### 2. ${both[1]} (Poe, 2001)\nOn rafts.`), both);
  assert.equal(readList('https://arxiv.org/abs/1901.00001\n10.1234/lee').papers.length, 2);
  assert.equal(titles('Thanks, that is great. Can you tell me more?').length, 0);
  assert.equal(titles('').length, 0);
  assert.equal(titles(Array.from({ length: MOST_STEPS + 20 }, (_, i) => `${i + 1}. Drops of oil number ${i + 1} (Lee, 2020)`).join('\n')).length, MOST_STEPS);
});

const roadmapOf = (steps, more) => ({
  id: 'r',
  name: 'Drops',
  parts: [],
  paths: [],
  createdAt: 1,
  steps: steps.map((s, i) => ({ number: i + 1, title: `Paper number ${i + 1} about membranes`, entry: 'x', work: null, isLookedUp: true, ...s })),
  ...more,
});
const paper = (id, title, more) => ({ id, title, authors: '', sourceRef: `${id}.pdf`, segments: [], progressSegmentIndex: 0, ...more });

test('the next paper is the first that is neither read nor skipped, and the shelf tells what was read', () => {
  const roadmap = roadmapOf([{}, { done: true }, { isSkipped: true }, {}, {}], { paths: [{ name: 'Short', numbers: [5, 1] }] });
  const next = (papers, r = roadmap) => nextOf(viewSteps(r, papers))?.step.number;
  const first = paper('p1', 'Paper number 1 about membranes');
  assert.equal(next([]), 1);
  assert.equal(next([first]), 1);
  assert.equal(next([{ ...first, shelf: 'read' }]), 4);
  assert.equal(next([{ ...first, shelf: 'read' }], { ...roadmap, steps: roadmap.steps.map((s) => (s.number === 1 ? { ...s, done: false } : s)) }), 1, 'what the reader said counts more');
  assert.equal(next([], roadmapOf([{ done: true }, { isSkipped: true }])), 2, 'skipped ones come back at the end');
  assert.equal(next([], roadmapOf([{ done: true }])), undefined);
  assert.deepEqual(stepsOn(roadmap, viewSteps(roadmap, []), 0).map((v) => v.step.number), [5, 1]);
});

test('a step knows its paper of the library by title, by its record, and by having been added here', () => {
  const work = { title: 'Drops of oil in water and wine', authors: 'Kim Lee', arxiv: '1901.00001' };
  const roadmap = roadmapOf([{}, { title: 'Lee on drops', isGuess: true, work }, { paperId: 'p9' }]);
  const views = viewSteps(roadmap, [paper('p1', 'x', { sourceRef: '1901.00001v2' }), paper('p9', 'main.pdf')]);
  assert.deepEqual(views.map((v) => v.owned?.id), [undefined, 'p1', 'p9']);
  assert.equal(titleOf(views[1].step), work.title);
  assert.equal(stepOf(roadmap, paper('p7', 'Paper number 1 about membranes'))?.number, 1);
  assert.equal(stepOf(roadmap, paper('p7', 'Another one')), undefined);
  const run = asRun(roadmap);
  assert.equal(roadmapIn(run.id), 'r');
  assert.equal(roadmapIn('references r'), undefined);
  assert.deepEqual(run.added, { 3: 'p9' });
});

test('names and links of a step come from what is known', () => {
  const [a, b, c, d] = viewSteps(roadmapOf([
    { authors: 'Lee, K. J.; Wu, M.', year: 2020 },
    { authors: 'Marrink SJ, Risselada HJ', year: 2007, doi: '10.1234/m' },
    { authors: 'Ashish Vaswani, Noam Shazeer', pmcid: 'PMC7' },
    { authors: 'van der Berg, A.' },
  ]), []);
  assert.deepEqual([a, b, c, d].map(shortName), ['Lee 2020', 'Marrink 2007', 'Vaswani', 'van der Berg']);
  assert.equal(authorsOf(a), 'K. J. Lee, M. Wu');
  assert.equal(authorsOf(b), 'Marrink SJ, Risselada HJ');
  assert.equal(authorsOf(d), 'A. van der Berg');
  assert.match(linkOfStep(a).url, /scholar\.google/);
  assert.equal(linkOfStep(b).url, 'https://doi.org/10.1234/m');
  assert.match(linkOfStep(c).url, /PMC7/);
});

/* ------------------------------------------------------ The server */

const RECORDS = [
  { source: 'MED', id: '1', doi: '10.1234/lee', title: 'Drops of oil in water and wine.', authorString: 'Lee K, Wu M.', journalTitle: 'J Drops', pubYear: '2020', citedByCount: 40, abstractText: 'We looked at drops.', pmcid: 'PMC7', isOpenAccess: 'Y' },
  { source: 'MED', id: '2', doi: '10.1234/poe', title: 'Rafts in the sea of lipids.', authorString: 'Poe E.', journalTitle: 'J Drops', pubYear: '2001', citedByCount: 4100 },
];

function standIn({ down = [] } = {}) {
  const asked = [];
  const say = (data) => new Response(typeof data === 'string' ? data : JSON.stringify(data));
  globalThis.fetch = async (url) => {
    const { hostname, pathname, searchParams } = new URL(url);
    asked.push(decodeURIComponent(String(url)));
    if (down.includes(hostname)) return new Response('', { status: 503 });
    if (hostname === 'www.ebi.ac.uk') {
      const query = searchParams.get('query');
      return say({ resultList: { result: RECORDS.filter((r) => query.includes(r.doi) || (query.includes('AUTH:"Poe"') && r.id === '2')) } });
    }
    if (hostname === 'pmc-oa-opendata.s3.amazonaws.com') return say('<Key>PMC7.1/PMC7.1.pdf</Key>');
    if (hostname === 'api.crossref.org') return say({ message: pathname === '/works' ? { items: [] } : {} });
    return say('<feed></feed>');
  };
  return asked;
}

function createServer() {
  const { DB } = createDatabase();
  const handler = createWorkerHandler({ verifyAuth: async (request) => ({ ok: true, user: { uid: request.headers.get('x-who'), email: request.headers.get('x-who') } }) });
  return async (method, path, body, who = 'a@x.y') => {
    const response = await handler(new Request(`http://localhost/api/${path}`, { method, headers: { 'Content-Type': 'application/json', 'x-who': who }, ...(body && { body: JSON.stringify(body) }) }), { DB, BLOBS: createBlobs() });
    return { status: response.status, ...(await response.json()) };
  };
}

test('a roadmap is made from a list, changed step by step and deleted, by its reader alone', async () => {
  const send = createServer();
  const { project } = await send('POST', 'projects', { id: 'p', name: 'Drops' });
  const made = await send('POST', 'roadmaps', { id: 'r1', text: RANKED, projectId: project.id });
  assert.equal(made.status, 201, made.error);
  assert.equal(made.roadmap.name, 'Top 4 papers on drops');
  assert.equal(made.roadmap.projectId, 'p');
  assert.deepEqual(made.roadmap.steps.map((s) => [s.number, s.done, s.isLookedUp]), [[1, true, false], [2, undefined, false], [3, undefined, false], [4, undefined, false]]);
  assert.deepEqual(made.roadmap.paths[0].numbers, [4, 1, 2]);

  assert.equal((await send('PATCH', 'roadmaps/r1/steps/2', { isSkipped: true })).step.isSkipped, true);
  assert.equal((await send('PATCH', 'roadmaps/r1/steps/1', { done: false })).step.done, false);
  assert.equal((await send('PATCH', 'roadmaps/r1/steps/1', { done: null })).step.done, undefined);
  assert.equal((await send('PATCH', 'roadmaps/r1/steps/9', { done: true })).status, 404);
  assert.equal((await send('PATCH', 'roadmaps/r1/steps/1', {})).status, 400);
  assert.equal((await send('PATCH', 'roadmaps/r1/steps/1', { paperId: 'nobodys' })).status, 404);
  assert.equal((await send('PATCH', 'roadmaps/r1', { name: ' Drops  first ' })).name, 'Drops first');
  assert.equal((await send('PATCH', 'roadmaps/r1', { name: ' ' })).status, 400);

  for (const [method, path, body] of [['PATCH', '/r1', { name: 'x' }], ['PATCH', '/r1/steps/1', { done: true }], ['POST', '/r1/look', { numbers: [1] }], ['DELETE', '/r1']]) {
    assert.equal((await send(method, `roadmaps${path}`, body, 'b@x.y')).status, 404, `${method} ${path} of somebody else`);
  }
  assert.deepEqual((await send('GET', 'roadmaps', undefined, 'b@x.y')).roadmaps, []);

  // The papers go into the library alone when their project is gone
  await send('DELETE', 'projects/p');
  const [kept] = (await send('GET', 'roadmaps')).roadmaps;
  assert.equal(kept.name, 'Drops first');
  assert.equal(kept.projectId, undefined);
  assert.equal(kept.steps[1].isSkipped, true);
  assert.equal((await send('DELETE', 'roadmaps/r1')).status, 200);
  assert.deepEqual((await send('GET', 'roadmaps')).roadmaps, []);
});

test('a text without papers, a taken id and a list without a name make no roadmap', async () => {
  const send = createServer();
  assert.equal((await send('POST', 'roadmaps', { id: 'r1', text: 'Hello there' })).status, 400);
  assert.equal((await send('POST', 'roadmaps', { id: 'r1', text: '1. Drops of oil in water and wine (Lee, 2020)' })).status, 400);
  assert.equal((await send('POST', 'roadmaps', { id: 'r1', name: 'Drops', text: 'x'.repeat(400_001) })).status, 413);
  assert.equal((await send('POST', 'roadmaps', { id: 'r1', name: 'Drops', text: RANKED })).status, 201);
  assert.equal((await send('POST', 'roadmaps', { id: 'r1', name: 'Drops', text: RANKED }, 'b@x.y')).status, 409);
});

test('its papers are looked up once, by number or by author and title, with the copy that can be added', async () => {
  const asked = standIn();
  const send = createServer();
  await send('POST', 'roadmaps', { id: 'r1', text: RANKED });
  const { steps } = await send('POST', 'roadmaps/r1/look', { numbers: [1, 2, 4] });
  assert.deepEqual(steps.map((s) => [s.number, s.isLookedUp, s.work?.title, s.work?.open]), [
    [1, true, 'Drops of oil in water and wine', 'PMC7'],
    [2, true, 'Rafts in the sea of lipids', undefined],
    [4, true, undefined, undefined],
  ]);
  assert.equal(steps[0].work.abstract, undefined);
  const before = asked.length;
  await send('POST', 'roadmaps/r1/look', { numbers: [1, 2, 4] });
  assert.equal(asked.length, before, 'the archives are not asked again');
});

test('a wrong number in the list does not bring in another paper', async () => {
  standIn();
  const send = createServer();
  await send('POST', 'roadmaps', { id: 'r1', name: 'Rafts', text: '1. **Rafts in the sea of lipids** — Poe (2001). https://doi.org/10.1234/lee' });
  const { steps } = await send('POST', 'roadmaps/r1/look', { numbers: [1] });
  assert.equal(steps[0].work.doi, '10.1234/poe');
});

test('a paper stays unknown while the archives are down, and is asked for again', async () => {
  const send = createServer();
  await send('POST', 'roadmaps', { id: 'r1', text: RANKED });
  standIn({ down: ['www.ebi.ac.uk', 'api.crossref.org'] });
  const { steps } = await send('POST', 'roadmaps/r1/look', { numbers: [2] });
  assert.equal(steps[0].isLookedUp, false);
  standIn();
  assert.equal((await send('POST', 'roadmaps/r1/look', { numbers: [2] })).steps[0].work.doi, '10.1234/poe');
});
