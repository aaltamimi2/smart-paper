import assert from 'node:assert/strict';
import test from 'node:test';
import { pictureKeys, picturesThatFit } from './pictureKeys.ts';
import type { PaperAssetRecord, PaperDocument, PaperSegment } from '../types/paper.ts';

const figure = (n: number, pageNumber = n) =>
  ({ type: 'figure', assetKey: `figure_${n}`, figureLabel: `Figure ${n}`, pageNumber, pageAssetKey: `page_${pageNumber}` }) as PaperSegment;
const paper = (id: string, segments: PaperSegment[]) => ({ id, segments, pageCount: 3 }) as PaperDocument;
const picture = (assetKey: string) => ({ assetKey, paperId: 'new' }) as PaperAssetRecord;

test('a paper needs each figure once, and only the pages that are kept', () => {
  assert.deepEqual(pictureKeys(paper('a', [figure(1), figure(1), figure(2, 60), figure(3, 61)])), ['figure_1', 'figure_2', 'figure_3', 'page_1', 'page_60']);
});

test('a picture is restored only where both imports number the same figure', () => {
  const old = paper('old', [figure(1), figure(2)]);
  const again = paper('new', [figure(1), { ...figure(2), figureLabel: 'Figure 7' }, figure(3)]);
  const fitting = picturesThatFit(old, again, ['figure_1', 'figure_2', 'figure_3', 'page_1'].map(picture));
  assert.deepEqual(fitting.map((p) => [p.assetKey, p.paperId]), [['figure_1', 'old'], ['page_1', 'old']]);
  assert.deepEqual(picturesThatFit(old, { ...again, pageCount: 4 }, [picture('page_1')]), []);
});
