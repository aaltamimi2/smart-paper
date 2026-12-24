import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../types/paper.ts';
import { outlineOf, readHeading } from './outline.ts';

/** Headings as [level, text], and other passages as null */
function paper(passages: ([number, string] | null)[], chapters: [string, number][] = []) {
  return {
    segments: passages.map((p) => (p ? { type: 'heading', headingLevel: p[0], displayText: p[1] } : { type: 'prose', displayText: 'Words.' })),
    chapters: chapters.map(([title, startSegmentIndex]) => ({ title, startSegmentIndex })),
  } as unknown as PaperDocument;
}

test('sections hold their parts, and end where the next one begins', () => {
  const outline = outlineOf(paper([[1, '1. Setup'], null, [2, '1.1. Data'], null, [3, 'Sources.'], null, [2, '1.2. Model'], [1, '2. Results'], null]));
  assert.deepEqual(
    outline.map((s) => [s.number, s.title, s.index, s.end]),
    [
      ['1', 'Setup', 0, 7],
      ['2', 'Results', 7, 9],
    ]
  );
  assert.deepEqual(
    outline[0].parts.map((s) => [s.number, s.title, s.depth, s.index, s.end]),
    [
      ['1.1', 'Data', 1, 2, 6],
      ['', 'Sources', 2, 4, 6],
      ['1.2', 'Model', 1, 6, 7],
    ]
  );
});

test('a level that the paper leaves out is not indented twice', () => {
  const [section] = outlineOf(paper([[1, 'Method'], [3, 'Data'], [3, 'Model']]));
  assert.deepEqual(section.parts.map((s) => s.depth), [1, 1]);
});

test('a paper that starts below the first level still has sections', () => {
  const outline = outlineOf(paper([[2, 'Data'], [1, 'Results']]));
  assert.deepEqual(outline.map((s) => s.title), ['Data', 'Results']);
});

test('chapters stand in for headings that the paper does not have', () => {
  const outline = outlineOf(paper([null, null, [1, 'Results'], null], [['Abstract', 0], ['Results', 2]]));
  assert.deepEqual(outline.map((s) => [s.title, s.index, s.end]), [['Abstract', 0, 2], ['Results', 2, 4]]);
  assert.deepEqual(outlineOf(paper([])), []);
});

test('headings are read as a number and a title', () => {
  assert.deepEqual(readHeading('B.1. Feature-Only Restoration'), { number: 'B.1', title: 'Feature-Only Restoration' });
  assert.deepEqual(readHeading('3.2.1 Scaled Dot-Product Attention'), { number: '3.2.1', title: 'Scaled Dot-Product Attention' });
  assert.deepEqual(readHeading('1 Introduction'), { number: '1', title: 'Introduction' });
  assert.deepEqual(readHeading('3 models compared'), { number: '', title: '3 models compared' });
  assert.deepEqual(readHeading('A. Author contributions'), { number: '', title: 'A. Author contributions' });
});

test('capitals are only taken away from common headings', () => {
  assert.equal(readHeading('RESULTS AND DISCUSSION').title, 'Results and Discussion');
  assert.equal(readHeading('MD SIMULATIONS OF DPPC').title, 'MD SIMULATIONS OF DPPC');
  assert.equal(readHeading('Results and Discussion').title, 'Results and Discussion');
});
