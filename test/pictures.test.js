// Structures and figures in answers: what a model may ask for, and what the page then gets

import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { asAsked, inWords, withPictures } from '../cloudflare/pictures.js';
import { chebiMatches, createDrawings, findStructure } from '../server/structures.js';

const realFetch = globalThis.fetch;
afterEach(() => (globalThis.fetch = realFetch));

const SEGMENTS = [
  { type: 'prose' },
  { type: 'figure', figureLabel: 'Figure 1', assetKey: 'a' },
  { type: 'figure', figureLabel: 'Fig. 12.', assetKey: 'b' },
  { type: 'table', figureLabel: 'Table 1', assetKey: 'c' },
  { type: 'figure', figureLabel: 'Figure 3' },
];
const svg = () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } });
const noDrawings = { get: async () => null };

/** Answers by a part of the address, a function getting the whole of it */
function web(answers) {
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    const [, answer] = Object.entries(answers).find(([part]) => String(url).includes(part)) ?? [];
    return answer ? answer(new URL(url)) : new Response('', { status: 404 });
  };
  return asked;
}

const ols = (entries) => (url) => {
  const q = url.searchParams.get('q').toLowerCase();
  return Response.json({ response: { docs: entries.filter((e) => [e.label, ...(e.synonym ?? [])].some((n) => n.toLowerCase() === q)) } });
};

test('figures are found by their label, whatever its form, and an unknown one is left out', async () => {
  assert.equal(await withPictures('See:\n[[figure: Fig. 1A]]', SEGMENTS, noDrawings), 'See:\n\n![Figure 1](figure:1)');
  assert.equal(await withPictures('[[figure: Table 1]]\n[[Figure: figure 12b]]', SEGMENTS, noDrawings), '![Table 1](figure:3)\n\n![Fig. 12.](figure:2)');
  assert.equal(await withPictures('Words. [[figure: Figure 2]]', SEGMENTS, noDrawings), 'Words.');
  // One that the app has no picture of
  assert.equal(await withPictures('[[figure: Figure 3]]', SEGMENTS, noDrawings), 'This picture is not in the paper as the app has it.');
});

test('figures with a decimal number or a prefix are not taken for others', async () => {
  const shown = async (labels, wanted) => {
    const answer = await withPictures(`[[figure: ${wanted}]]`, labels.map((figureLabel) => ({ type: 'figure', figureLabel, assetKey: 'a' })), noDrawings);
    return answer.match(/^!\[(.*)\]/)?.[1];
  };
  assert.equal(await shown(['Figure 2.1', 'Figure 2.2'], 'Fig. 2.2b'), 'Figure 2.2');
  assert.equal(await shown(['Algorithm 1'], 'Algorithm 1'), 'Algorithm 1');
  // As the readers of web pages and Word files name them, and as that of PDFs does
  for (const [first, second] of [['Extended Data Fig. 1', 'Supplementary Figure 1'], ['Figure E1', 'Figure S1']]) {
    const labels = ['Figure 1', first, second];
    assert.equal(await shown(labels, 'Fig. 1'), 'Figure 1');
    for (const wanted of ['Extended Data Figure 1a', 'Fig. E1']) assert.equal(await shown(labels, wanted), first);
    for (const wanted of ['Supplementary Fig. 1', 'Supplementary Data Figure 1', 'SI Figure S1']) assert.equal(await shown(labels, wanted), second);
  }
  assert.equal(await shown(['Figure 1'], 'Extended Data Fig. 1'), undefined);
  assert.equal(await shown(['Figure 2', 'Figure 2—figure supplement 1'], 'Figure 2—figure supplement 1'), 'Figure 2—figure supplement 1');
});

test('a picture that a model makes up is taken out', async () => {
  assert.equal(await withPictures('Here: ![x](structure:CHEBI:1) and ![y](figure:0).', SEGMENTS, noDrawings), 'Here:  and .');
});

test('a structure is what ChEBI has under exactly that name, or another name for the same', async () => {
  web({ 'ols4/api/search': ols([{ obo_id: 'CHEBI:29583', label: 'fengycin', synonym: ['Fengycins'] }]), 'chebi/backend': svg });
  const drawings = createDrawings();
  const line = '![fengycin](structure:CHEBI:29583)';
  assert.equal(await withPictures('[[structure: Fengycin]]', SEGMENTS, drawings), line);
  assert.equal(await withPictures('[[structure: plipastatin | fengycins]]', SEGMENTS, drawings), line);
  assert.equal(await withPictures('[[structure: fengycin X]]', SEGMENTS, drawings), 'ChEBI and PubChem have no structure under the name fengycin X, so none is drawn here.');
});

test('a search that finds something similar is not a match, and an entry by that name comes first', () => {
  const docs = [
    { obo_id: 'CHEBI:2', label: 'cholesterol ester' },
    { obo_id: 'CHEBI:3', label: 'other', synonym: ['cholesterol'] },
    { obo_id: 'CHEBI:4', label: 'Cholesterol' },
    { obo_id: 'GO:5', label: 'cholesterol' },
  ];
  assert.deepEqual(chebiMatches({ response: { docs } }, 'cholesterol').map((m) => m.ref), ['CHEBI:4', 'CHEBI:3']);
  assert.deepEqual(chebiMatches({}, 'cholesterol'), []);
});

test('PubChem is asked for what ChEBI lacks or has no drawing of', async () => {
  const asked = web({
    'ols4/api/search': ols([{ obo_id: 'CHEBI:7', label: 'lipid' }]),
    '/name/lipid/': () => Response.json({ PropertyTable: { Properties: [{ CID: 42, Title: 'Lipid' }] } }),
    '/cid/42/PNG': () => new Response('png', { headers: { 'content-type': 'image/png' } }),
  });
  assert.deepEqual(await findStructure(['lipid'], createDrawings()), { ref: 'CID:42', name: 'Lipid' });
  assert(asked.some((url) => url.includes('/compound/7/structure/')));
});

test('a database that is down is not taken for one without the structure', async () => {
  web({ 'ols4/api/search': () => new Response('', { status: 503 }) });
  assert.match(await withPictures('[[structure: fengycin]]', SEGMENTS, noDrawings), /could not be looked up just now/);
});

test('a drawing is fetched again after a failure, then kept, and only pictures are let through', async () => {
  const kept = new Map();
  const kv = {
    getWithMetadata: async (key) => kept.get(key) ?? { value: null },
    put: async (key, value, { metadata }) => void kept.set(key, { value, metadata }),
  };
  let failures = 1;
  const asked = web({ 'chebi/backend': () => (failures-- > 0 ? new Response('', { status: 504 }) : svg()) });
  const drawings = createDrawings(kv);
  assert.equal((await drawings.get('CHEBI:9')).type, 'image/svg+xml');
  await drawings.get('CHEBI:9');
  assert.equal(asked.length, 2);
  web({ 'chebi/backend': () => new Response('<script>', { headers: { 'content-type': 'text/html' } }) });
  await assert.rejects(drawings.get('CHEBI:10'));
  assert.equal(await drawings.get('../secrets'), null);
});

test('the model sees its earlier pictures as it asked for them', () => {
  assert.equal(asAsked('A.\n\n![fengycin](structure:CHEBI:29583)\n\n![Figure 2](figure:14)'), 'A.\n\n[[structure: fengycin]]\n\n[[figure: Figure 2]]');
  assert.equal(asAsked(undefined), '');
  assert.equal(inWords('Dock [[structure: fengycin | plipastatin]] as in [[figure: Figure 2]].'), 'Dock (structure of fengycin) as in (Figure 2).');
});
