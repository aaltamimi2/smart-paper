// How a table reaches a language model

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layOutSources, passagesOf, tablesMeant } from '../cloudflare/ask.js';
import { tableForModel, tablePassages } from '../server/tableText.js';

const segment = (table) => ({ id: 's1', type: 'table', figureLabel: 'Table 2', figureCaption: 'Table 2: Bilayers at 303 K.', table });
const lipids = {
  rows: [
    ['Lipid', 'Area', 'Error', 'Error'],
    ['Saturated', '', '', ''],
    ['DPPC', '63.0', '0.3', '[?]0.1'],
    ['POPC', '64.3', '', '0.2'],
  ],
  headers: [0],
  notes: 'Errors are standard errors.',
};

test('every value stands next to the heading of its column', () => {
  const text = tableForModel(segment(lipids));
  assert.match(text, /^Table 2: Bilayers at 303 K\.\n/);
  assert.match(text, /- Lipid: DPPC; Area: 63\.0; Error \(column 3\): 0\.3; Error \(column 4\): \[\?\]0\.1/);
  assert.match(text, /- Lipid: POPC; Area: 64\.3; Error \(column 4\): 0\.2/);
  assert.match(text, /\n- Saturated\n/);
  assert.match(text, /sign that could not be read/);
  assert.match(text, /Printed under the table: Errors are standard errors\./);
});

test('a later heading counts for the rows below it', () => {
  const text = tableForModel(
    segment({ rows: [['', 'Length (nm)'], ['a', '0.47'], ['', 'Angle (deg)'], ['b', '120']], headers: [0, 2] })
  );
  assert.match(text, /- a; Length \(nm\): 0\.47/);
  assert.match(text, /- b; Angle \(deg\): 120/);
});

test('a table that could not be read, or was added before tables were read, says so', () => {
  assert.match(tableForModel(segment(null)), /could not read the values of this table reliably/);
  assert.match(tableForModel(segment(undefined)), /added before the app could read tables/);
});

test('a long table is cut into parts that each keep the caption and headings', () => {
  const rows = [['Atom', 'Charge'], ...Array.from({ length: 200 }, (_, i) => [`A${i}`, `0.${i}`])];
  const parts = tablePassages(segment({ rows, headers: [0] }), 1000);
  assert.ok(parts.length > 3);
  for (const p of parts) assert.match(p, /Bilayers at 303 K[\s\S]*Atom: A\d+; Charge: 0\.\d+/);
  assert.equal(parts.join('\n').match(/Atom: A/g).length, 200);
});

test('questions get the open table, the one the passage mentions and the ones they name', () => {
  const other = { ...segment(lipids), id: 's2', figureLabel: 'Table 3' };
  const prose = { id: 'p', type: 'prose', displayText: 'See Table 2.', referencedFigureLabel: 'Table 2' };
  const segments = [segment(lipids), prose, other];
  assert.deepEqual(tablesMeant(segments, prose, 'What does table 3 say?').map((s) => s.id), ['s1', 's2']);
  assert.deepEqual(tablesMeant(segments, other, 'Why?').map((s) => s.id), ['s2']);
  assert.deepEqual(tablesMeant([], segment(lipids), 'Why?').map((s) => s.id), ['s1']);
  assert.deepEqual(tablesMeant(segments, { ...prose, referencedFigureLabel: undefined }, 'Why?'), []);
});

test('a supplementary table is not taken for the table of the same number', () => {
  const labelled = ['Table 1', 'Table S1', 'Extended Data Table 1'].map((figureLabel, i) => ({ ...segment(lipids), id: `t${i}`, figureLabel }));
  const meant = (question) => tablesMeant(labelled, { id: 'open', type: 'prose' }, question).map((s) => s.id);
  assert.deepEqual(meant('What is in Supplementary Table 1?'), ['t1']);
  assert.deepEqual(meant('What is in Extended Data Table 1?'), ['t2']);
  assert.deepEqual(meant('What is in Table 1?'), ['t0']);
});

test('in a project the model reads the cells, and the source shown to the reader is the caption', () => {
  const passages = passagesOf({ segments: [segment(lipids)] });
  const { text, sources } = layOutSources([{ id: 'a', title: 'A', notes: [], exchanges: [], passages }], 'area of POPC');
  assert.match(text, /Lipid: POPC; Area: 64\.3/);
  assert.equal(sources[0].quote, 'Table 2: Bilayers at 303 K.');
  assert.equal(sources[0].label, 'Table 2');
});
