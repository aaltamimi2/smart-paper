import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutTex } from '../../src/lib/reading/mathLayout.ts';
import { readSymbolFont } from '../../src/lib/reading/symbolFont.ts';
import { readPdfLayout } from '../../src/lib/reading/pdfLayout.ts';
import { column, item, long, page } from './support.ts';

test('a letterspaced abstract beside its keywords opens the paper', () => {
  const doc = readPdfLayout([page([
    item('A Study of Slow Water', 60, 720, 18, 'Body-Bold'),
    item('Ada Example', 60, 690, 12),
    item('Keywords:', 40, 600, 7),
    item('A B S T R A C T', 220, 620, 8),
    ...column([`We show that ${long}`.slice(0, 80), `${long}`.slice(0, 80), 'the end.'], 220, 600),
    ...column(Array.from({ length: 12 }, () => long.slice(0, 98)), 60, 480),
  ])]);
  assert.equal(doc.blocks[0].kind, 'heading');
  assert.match(doc.blocks[0].text, /abstract/i);
  assert.equal(doc.audit.unaccounted, 0);
});

test('a list of symbols keeps one entry on each line', () => {
  const rows = [['ANS', 'a small dye'], ['CMC', 'critical concentration'], ['DOP', 'a long lipid'], ['EO', 'an oxide'], ['FA', 'fatty acid'], ['LUV', 'large vesicles']];
  const doc = readPdfLayout([page([
    ...column(Array.from({ length: 12 }, () => long.slice(0, 98)), 60, 700),
    ...rows.flatMap(([a, b], i) => [item(a, 60, 500 - i * 13), item(b, 140, 500 - i * 13)]),
  ])]);
  const texts = doc.blocks.map((b) => b.text);
  for (const [a, b] of rows) assert.ok(texts.includes(`${a} ${b}`), `${a} stands with its meaning`);
});

test('a raised label over a lowered one is read as a pair, and swapped brackets are not trusted', () => {
  const g = (str: string, x: number, y: number, size = 10, font = 'CMMI10') => ({ str, x, y, width: str.length * size * 0.5, size, font });
  assert.equal(layoutTex([g('α', 0, 0), g('min', 6, 4, 7, 'CMR7'), g('C', 6, -3, 7, 'CMMI7'), g('=', 20, 0, 10, 'CMR10'), g('1', 28, 0, 10, 'CMR10')], []), '\\alpha_{C}^{\\min}=1');
  assert.equal(layoutTex([g(')', 0, 0, 10, 'CMR10'), g('x', 6, 0), g('(', 12, 0, 10, 'CMR10')], []), null);
});

test('Greek letters and signs from Word\'s Symbol font are read', () => {
  assert.equal(readSymbolFont('\uf044G \uf0a3 5 \uf0b1 1 \uf06dM'), 'ΔG ≤ 5 ± 1 μM');
  assert.equal(readSymbolFont('ΔG and x'), 'ΔG and x');
});

test('a supplementary figure keeps its own number beside the paper\'s figure', () => {
  const at = (label: string, y: number) => [item(label, 60, y), item('A drawing of the sample.', 60 + label.length * 4.5 + 4, y)];
  const pages = [1, 2].map((n) => ({ ...page([...at(n === 1 ? 'Figure 1.' : 'SI Figure 1.', 400), ...column(Array.from({ length: 12 }, () => long.slice(0, 98)), 60, 300)], n), graphics: [{ x0: 60, y0: 430, x1: 400, y1: 600, image: true }] }));
  assert.deepEqual(readPdfLayout(pages).blocks.filter((b) => b.kind === 'figure').map((b) => b.label), ['Figure 1', 'Figure S1']);
});

test('an abstract without a heading is read, and the foot of the page is not', () => {
  const doc = readPdfLayout([page([
    item('A Study of Slow Water', 180, 720, 14, 'Body-Bold'),
    item('A. Example and B. Sample', 220, 700),
    ...column(['We held a sample in water for a day and saw it settle. The drops', 'slowed as the water cooled, and the last of them stopped before', 'the evening. Our record of the drops is the longest that anyone', 'has kept, and it agrees with the simple model.'], 110, 670),
    item('I. INTRODUCTION', 120, 590, 10, 'Body-Bold'),
    ...column(Array.from({ length: 30 }, () => long.slice(0, 98)), 60, 560),
    item('0031-9007/16/116(6)/061102(16)', 60, 40),
  ])]);
  assert.match(doc.blocks.find((b) => b.kind === 'prose')?.text ?? '', /^We held a sample.*simple model\.$/);
  assert.ok(!doc.blocks.some((b) => /0031/.test(b.text)));
  assert.equal(doc.audit.unaccounted, 0);
});

test('a list without numbers whose entries begin set in is cut where they begin', () => {
  const entries = ['Akk, G.,', 'Alsop, R. J., Khondker, A.', 'Borst, A. K.,', 'Chen, L.,', 'Dowhan, W.,', 'Evans, E.,', 'Fahy, E.,'].map((names, i) => [`${names} ${2001 + i} One work of a long name on lipids and`, `the drops that they make in water, vol. ${i + 1}. 12`]);
  const lines = entries.flatMap(([first, second], i) => [item(first, 72, 640 - i * 24), item(second, 60, 628 - i * 24)]);
  const doc = readPdfLayout([page([item('A Study of Drops', 60, 740, 16), ...column([long, long, long], 60, 710), item('References', 60, 660, 12, 'Body-Bold'), ...lines])]);
  assert.deepEqual(doc.references, entries.map((e) => e.join(' ')));
});

test('"Abstract" that is printed twice is there once', () => {
  const doc = readPdfLayout([page([item('A Study of Drops', 60, 740, 16), item('Abstract', 280, 700, 11, 'Body-Bold'), item('Abstract', 60, 672, 11, 'Body-Bold'), ...column(Array.from({ length: 30 }, () => long.slice(0, 98)), 60, 650)])]);
  assert.deepEqual(doc.blocks.filter((b) => b.kind === 'heading').map((b) => b.text), ['Abstract']);
});
