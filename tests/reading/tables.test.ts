import test from 'node:test';
import assert from 'node:assert/strict';
import type { Box, ReadingBlock } from '../../src/lib/reading/blocks.ts';
import { pairFloats } from '../../src/lib/reading/floatPairs.ts';
import { findOnPage, plainCell, readHtmlTable, type HtmlTable } from '../../src/lib/reading/htmlTable.ts';
import type { PdfPageText, PdfTextItem } from '../../src/lib/reading/pdfLayout.ts';
import { readPdfTable, UNREAD } from '../../src/lib/reading/pdfTable.ts';
import { bandsIn } from '../../src/lib/reading/script.ts';

/* ---------------------------------------------------------------- a printed table */

const X = [60, 160, 260, 360];
const item = (str: string, x: number, y: number): PdfTextItem => ({ str, x, y, width: str.length * 5, size: 10, font: 'Times' });
const rule = (y: number) => ({ x0: 55, x1: 420, y0: y, y1: y + 0.5, image: false });

function printed(rows: string[][]): PdfPageText {
  const top = 700;
  return {
    pageNumber: 1,
    width: 600,
    height: 800,
    items: rows.flatMap((row, r) => row.flatMap((cell, c) => (cell ? [item(cell, X[c], top - r * 14)] : []))),
    graphics: [rule(top + 12), rule(top - 4), rule(top - (rows.length - 1) * 14 - 5)],
  };
}
const BOX: Box = [0.05, 0.08, 0.8, 0.5];
const textOf = (items: PdfTextItem[]) => items.map((i) => i.str).join('');

const LIPIDS = [
  ['Lipid', 'Area', 'Thickness', 'Error'],
  ['POPC', '64.3', '38.1', '0.4'],
  ['DPPC', '63.0', '39.0', '0.3'],
  ['DOPC', '67.4', '36.7', '0.5'],
];

test('a printed table is read cell by cell, with the place of its rows', () => {
  const table = readPdfTable(printed(LIPIDS), BOX, textOf);
  assert.deepEqual(table?.rows, LIPIDS);
  assert.deepEqual(table?.headers, [0]);
  const bands = table?.pageBands as [number, number][];
  assert.equal(bands.length, 4);
  // DPPC stands at 672 of 800 points from the bottom
  assert.ok(bands[2][0] < 1 - 672 / 800 && bands[2][1] >= 1 - 672 / 800);
});

test('a table is given up when a column of numbers has no heading', () => {
  assert.equal(readPdfTable(printed([['Lipid', 'Area', '', 'Error'], ...LIPIDS.slice(1)]), BOX, textOf), null);
});

test('a sign that is drawn and not written marks its value', () => {
  const page = printed(LIPIDS);
  // A short dash in front of 63.0
  page.graphics.push({ x0: 153, x1: 158, y0: 675, y1: 675.6, image: false });
  const table = readPdfTable(page, BOX, textOf);
  assert.match(table?.rows[2][1] ?? '', /63\.0/);
  assert.ok(table?.rows[2][1].includes(UNREAD));
});

/* ---------------------------------------------------------------- the table in arXiv's HTML */

/** A DOM of the parts that the reader looks at */
type Fake = { nodeType: number; tagName: string; attrs: Record<string, string>; childNodes: Fake[]; parentNode: Fake | null; textContent: string; getAttribute(n: string): string | null };
function el(tagName: string, attrs: Record<string, string>, ...children: (Fake | string)[]): Fake {
  const node: Fake = { nodeType: 1, tagName, attrs, childNodes: [], parentNode: null, textContent: '', getAttribute: (n) => attrs[n] ?? null };
  for (const c of children) {
    const child = typeof c === 'string' ? { ...el('', {}), nodeType: 3, textContent: c } : c;
    child.parentNode = node;
    node.childNodes.push(child);
    node.textContent += child.textContent;
  }
  return node;
}
const td = (text: string, attrs: Record<string, string> = {}) => el('td', { class: 'ltx_td', ...attrs }, text);
const top = { class: 'ltx_td ltx_border_t' };
const grid = (...rows: Fake[][]) => el('table', { class: 'ltx_tabular' }, ...rows.map((cells) => el('tr', { class: 'ltx_tr' }, ...cells)));
const read = (g: Fake) => readHtmlTable([{ grid: g as unknown as Node, name: '' }], (n) => (n.textContent ?? '').trim()) as HtmlTable;

test('merged cells of the HTML count for every row and column they cover', () => {
  const table = read(
    grid(
      [td(''), td('Bilayer', { colspan: '2' }), td('')],
      [td('Lipid'), td('Area'), td('Thickness'), td('Error')],
      [td('PC', { ...top, rowspan: '2' }), td('64.3', top), td('38.1', top), td('0.4', top)],
      [td('63.0'), td('39.0'), td('0.3')]
    )
  );
  assert.deepEqual(table.rows, [
    ['Lipid', 'Bilayer Area', 'Bilayer Thickness', 'Error'],
    ['PC', '64.3', '38.1', '0.4'],
    ['PC', '63.0', '39.0', '0.3'],
  ]);
});

const lipidsHtml = (rows = LIPIDS) => read(grid(rows[0].map((c) => td(c)), rows[1].map((c) => td(c, top)), ...rows.slice(2).map((r) => r.map((c) => td(c)))));

test('a table of the HTML counts once the page confirms it, and gets the place of its rows', () => {
  const found = findOnPage(lipidsHtml(), [printed(LIPIDS)], 1, BOX);
  assert.deepEqual(found?.cells?.rows, LIPIDS);
  assert.equal(found?.cells?.pageBands?.length, 4);
});

test('a number that the page prints differently, or in another row or column, rejects the table', () => {
  const changed = (r: number, c: number, text: string) => LIPIDS.map((row, i) => row.map((cell, k) => (i === r && k === c ? text : cell)));
  assert.equal(findOnPage(lipidsHtml(changed(2, 1, '63.1')), [printed(LIPIDS)], 1, BOX), null);
  const rowsSwapped = [LIPIDS[0], ['POPC', '63.0', '38.1', '0.4'], ['DPPC', '64.3', '39.0', '0.3'], LIPIDS[3]];
  assert.equal(findOnPage(lipidsHtml(rowsSwapped), [printed(LIPIDS)], 1, BOX), null);
  const columnsSwapped = LIPIDS.map(([a, b, c, d], i) => (i ? [a, c, b, d] : [a, b, c, d]));
  assert.equal(findOnPage(lipidsHtml(columnsSwapped), [printed(LIPIDS)], 1, BOX), null);
});

test('a table that the PDF reader placed elsewhere is found on the page by its rows', () => {
  const found = findOnPage(lipidsHtml(), [printed(LIPIDS)], 1, [0.1, 0.6, 0.6, 0.2]);
  const [x, y, w, h] = found?.box as Box;
  assert.ok(x < 60 / 600 && x + w > 375 / 600 && y < 1 - 710 / 800 && y + h > 1 - 658 / 800 && h < 0.12);
});

test('digits that only keep a space free are not read, and plain numbers lose their mathematics', () => {
  assert.equal(plainCell('$\\phantom{0}9.1$'), '9.1');
  assert.equal(plainCell('$\\mathbf{0.8\\pm 0.1}$'), '0.8± 0.1');
  assert.equal(plainCell('$-0.5$'), '−0.5');
  assert.equal(plainCell('$x_{1}$'), '$x_{1}$');
});

test('tables are paired by their caption when arXiv counts them differently than the PDF', () => {
  const block = (label: string, text: string): ReadingBlock => ({ kind: 'table', page: 1, label, text: `${label}: ${text}` });
  const [zero, copy] = ['Zero-shot evaluations of every model size', 'Selective copying accuracy for each architecture'];
  const pairs = pairFloats([block('Table 1', zero)], [block('Table 1', copy), block('Table 3', zero)]);
  assert.deepEqual([...pairs], [[0, 1]]);
  // Printed in Roman numerals
  assert.deepEqual([...pairFloats([block('Table 2', copy)], [block('Table I', zero), block('Table II', copy)])], [[0, 1]]);
});

test('the places of rows are given as parts of the picture', () => {
  assert.deepEqual(bandsIn([[0.2, 0.3], [0.3, 0.5]], 0.1, 0.5), [[0.25, 0.5], [0.5, 1]]);
});
