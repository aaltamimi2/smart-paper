import assert from 'node:assert/strict';
import test from 'node:test';
import { allKeys, figureKeys, pageKeys, picturesThatFit } from './pictureKeys.ts';
import { withPositions } from './positions.ts';
import type { PaperAssetRecord, PaperDocument, PaperSegment } from '../types/paper.ts';

const passage = (part: Partial<PaperSegment>) => ({ type: 'prose', pageNumber: 1, pageAssetKey: 'page_1', ...part }) as PaperSegment;
const figure = (n: number, pageNumber = n) => passage({ type: 'figure', assetKey: `figure_${n}`, figureLabel: `Figure ${n}`, pageNumber, pageAssetKey: `page_${pageNumber}` });
const paper = (id: string, segments: PaperSegment[], part: Partial<PaperDocument> = {}) =>
  ({ id, segments, pageCount: 3, progressSegmentIndex: 0, createdAt: 100, updatedAt: 100, ...part }) as PaperDocument;
const picture = (assetKey: string) => ({ assetKey, paperId: 'new' }) as PaperAssetRecord;

test('the figures from the reading position on come first, each once', () => {
  const p = paper('a', [figure(1), passage({}), figure(2), figure(2), figure(3)], { progressSegmentIndex: 2 });
  assert.deepEqual(figureKeys(p), ['figure_2', 'figure_3', 'figure_1']);
});

test('only pages that were kept are asked for', () => {
  assert.deepEqual(pageKeys(paper('a', [figure(1), passage({}), figure(2, 60), figure(3, 61)])), ['page_1', 'page_60']);
  assert.deepEqual(allKeys(paper('a', [figure(1)])), ['figure_1', 'page_1', 'page_2', 'page_3']);
  assert.equal(allKeys(paper('a', [], { pageCount: 500 })).length, 60);
});

test('a picture is restored only where both imports number the same figure', () => {
  const old = paper('old', [figure(1), figure(2)]);
  const again = paper('new', [figure(1), { ...figure(2), figureLabel: 'Figure 7' }, figure(3)]);
  const fitting = picturesThatFit(old, again, ['figure_1', 'figure_2', 'figure_3', 'page_1'].map(picture));
  assert.deepEqual(fitting.map((p) => [p.assetKey, p.paperId]), [['figure_1', 'old'], ['page_1', 'old']]);
  assert.deepEqual(picturesThatFit(old, { ...again, pageCount: 4 }, [picture('page_1')]), []);
});

test('the latest reading position counts, and the paper read last comes first', () => {
  const papers = [
    paper('a', [figure(1), figure(2)], { updatedAt: 300, progressSegmentIndex: 1 }),
    paper('b', [figure(1), figure(2)]),
  ];
  const joined = withPositions(papers, { a: { index: 0, at: 200 }, b: { index: 9, at: 400 }, gone: { index: 1, at: 900 } });
  assert.deepEqual(joined.map((p) => [p.id, p.progressSegmentIndex, p.updatedAt]), [['b', 1, 400], ['a', 1, 300]]);
});
