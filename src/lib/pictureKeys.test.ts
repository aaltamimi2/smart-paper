import assert from 'node:assert/strict';
import test from 'node:test';
import { pagesNeeded, pictureKeys, picturesThatFit } from './pictureKeys.ts';
import type { PaperAssetRecord, PaperDocument, PaperSegment } from '../types/paper.ts';

const figure = (n: number, pageNumber = n) =>
  ({ type: 'figure', assetKey: `figure_${n}`, figureLabel: `Figure ${n}`, pageNumber, pageAssetKey: `page_${pageNumber}` }) as PaperSegment;
const paper = (id: string, segments: PaperSegment[]) => ({ id, segments, pageCount: 3 }) as PaperDocument;
const picture = (assetKey: string) => ({ assetKey, paperId: 'new' }) as PaperAssetRecord;

test('a paper needs each figure once, and only the pages that something shows', () => {
  assert.deepEqual(pictureKeys(paper('a', [figure(1), figure(1), figure(2, 60), figure(3, 61)])), ['figure_1', 'figure_2', 'figure_3', 'page_1']);
  // The text begins behind a cover, and the notes of the cover come later
  assert.deepEqual(pictureKeys(paper('a', [figure(1, 2), figure(2, 1), figure(3, 3)])), ['figure_1', 'figure_2', 'figure_3', 'page_2', 'page_1']);
  // No picture was kept of a page after the 60th, unless it stands in for a figure
  assert.deepEqual(pictureKeys(paper('a', [figure(1, 61), { ...figure(2, 70), assetKey: 'page_70' }])), ['figure_1', 'page_70']);
});

test('a paper that was read again needs the same pages, by their new names', () => {
  const again = [figure(1), figure(2)].map((s) => ({ ...s, assetKey: `${s.assetKey}_e2`, pageAssetKey: `${s.pageAssetKey}_e2` }));
  assert.deepEqual(pictureKeys(paper('a', again)), ['figure_1_e2', 'figure_2_e2', 'page_1_e2']);
});

test('a paper names only the pages that were kept, and needs no other', () => {
  const { pageAssetKey: _, ...unnamed } = figure(2);
  assert.deepEqual(pictureKeys(paper('a', [figure(1), unnamed])), ['figure_1', 'figure_2', 'page_1']);
});

test('a new import for the pictures of an older paper draws the pages that the older one shows', () => {
  assert.deepEqual(pagesNeeded(paper('a', [figure(1, 2), { ...figure(2, 7), assetKey: 'page_7_e2' }, figure(3, 9)])), [7, 2]);
});

test('a picture is restored only where both imports number the same figure', () => {
  const old = paper('old', [figure(1), figure(2)]);
  const again = paper('new', [figure(1), { ...figure(2), figureLabel: 'Figure 7' }, figure(3)]);
  const fitting = picturesThatFit(old, again, ['figure_1', 'figure_2', 'figure_3', 'page_1'].map(picture));
  assert.deepEqual(fitting.map((p) => [p.assetKey, p.paperId]), [['figure_1', 'old'], ['page_1', 'old']]);
  assert.deepEqual(picturesThatFit(old, { ...again, pageCount: 4 }, [picture('page_1')]), []);
});
