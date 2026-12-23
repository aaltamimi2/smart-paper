import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../types/paper.ts';
import { dequeue, enqueue, listenMs, MAX_QUEUE, queuedPapers, reorder, resumeIndex } from './queue.ts';

const paper = (id: string, progressSegmentIndex = 0) =>
  ({
    id,
    progressSegmentIndex,
    segments: [1, 2, 3].map(() => ({ estimatedDurationMs: 1000 })),
  }) as unknown as PaperDocument;

test('a paper is queued once, at the end, up to the limit', () => {
  assert.deepEqual(enqueue(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(enqueue(['a', 'b'], 'a'), ['a', 'b']);
  const full = Array.from({ length: MAX_QUEUE }, (_, i) => String(i));
  assert.equal(enqueue(full, 'new'), full);
});

test('papers move both ways and stay inside the queue', () => {
  assert.deepEqual(reorder(['a', 'b', 'c'], 0, 2), ['b', 'c', 'a']);
  assert.deepEqual(reorder(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']);
  assert.deepEqual(reorder(['a', 'b', 'c'], 1, 9), ['a', 'c', 'b']);
  assert.deepEqual(reorder(['a', 'b'], -1, 0), ['a', 'b']);
});

test('changes that do nothing return the same queue, so nothing is saved', () => {
  const queue = ['a', 'b'];
  assert.equal(dequeue(queue, 'z'), queue);
  assert.equal(enqueue(queue, 'a'), queue);
  assert.equal(reorder(queue, 1, 5), queue);
});

test('deleted papers are left out', () => {
  assert.deepEqual(queuedPapers(['b', 'gone', 'a'], [paper('a'), paper('b')]).map((p) => p.id), ['b', 'a']);
});

test('a started paper resumes and a finished one starts over', () => {
  assert.equal(resumeIndex(paper('a', 1)), 1);
  assert.equal(listenMs(paper('a', 1)), 2000);
  assert.equal(resumeIndex(paper('a', 2)), 0);
  assert.equal(listenMs(paper('a', 2)), 3000);
});
