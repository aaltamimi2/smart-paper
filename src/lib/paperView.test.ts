import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../types/paper.ts';
import { ownedCopy, searchPapers } from './paperView.ts';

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

test('the search finds papers by their tags', () => {
  const papers = [paper('1', { tags: ['classics'] }), paper('2')];
  assert.deepEqual(searchPapers(papers, 'Classics vaswani')?.map((p) => p.id), ['1']);
});
