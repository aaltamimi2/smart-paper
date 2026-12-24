import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../types/paper.ts';
import { ownedCopy, readArxivIds, searchPapers } from './paperView.ts';

const paper = (sourceRef: string, more: Partial<PaperDocument> = {}) =>
  ({ id: sourceRef, sourceRef, sourceType: 'arxiv', title: 'Attention', authors: 'A. Vaswani', venue: 'arXiv', ...more }) as PaperDocument;

test('an arXiv paper is known by its number, unless another version is asked for', () => {
  const papers = [paper('1706.03762v7'), paper('1312.6114'), paper('tiny.pdf', { sourceType: 'pdf' })];
  assert.equal(ownedCopy(papers, '1706.03762')?.id, '1706.03762v7');
  assert.equal(ownedCopy(papers, '1706.03762v7')?.id, '1706.03762v7');
  assert.equal(ownedCopy(papers, '1706.03762v5'), undefined);
  assert.equal(ownedCopy(papers, '1312.6114v2')?.id, '1312.6114');
  assert.equal(ownedCopy(papers, 'tiny.pdf'), undefined, 'two files can have the same name');
});

test('every arXiv paper of a pasted list is found, once', () => {
  assert.deepEqual(readArxivIds('2603.14482, 2603.19312 2605.26379v2'), ['2603.14482', '2603.19312', '2605.26379v2']);
  assert.deepEqual(
    readArxivIds('https://arxiv.org/abs/2603.14482 https://arxiv.org/pdf/2603.19312v1.pdf; arXiv: hep-th/9901001, https://arxiv.org/abs/cond-mat/0112017.'),
    ['2603.14482', '2603.19312v1', 'hep-th/9901001', 'cond-mat/0112017']
  );
  assert.deepEqual(readArxivIds('V-JEPA (2603.14482) and LeJEPA (2603.19312)'), ['2603.14482', '2603.19312']);
  assert.deepEqual(readArxivIds('2603.14482 2603.14482v2'), ['2603.14482']);
  assert.deepEqual(readArxivIds('https://arxiv.org/abs/2603.14482'), ['2603.14482']);
  for (const search of ['JEPA 2603.14482', '10.1021/1234567 and 10.1021/7654321', 'from 1990.1234 to 2026.99123', '']) {
    assert.deepEqual(readArxivIds(search), [], search);
  }
});

test('the search finds papers by their tags', () => {
  const papers = [paper('1', { tags: ['classics'] }), paper('2')];
  assert.deepEqual(searchPapers(papers, 'Classics vaswani')?.map((p) => p.id), ['1']);
});
