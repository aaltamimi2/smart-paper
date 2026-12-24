import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../types/paper.ts';
import {
  arrived,
  dequeue,
  enqueue,
  listenMs,
  MAX_QUEUE,
  rearrange,
  refEntry,
  resumeIndex,
  savedQueue,
} from './queue.ts';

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

// Shown as: a, b, the divider, x, y, z
const list = { own: ['a', 'b'], recommended: ['x', 'y', 'z'] };

test('papers move within their own part of the queue', () => {
  assert.deepEqual(rearrange(list, 0, 1), { own: ['b', 'a'], recommended: ['x', 'y', 'z'] });
  assert.deepEqual(rearrange(list, 5, 3), { own: ['a', 'b'], recommended: ['z', 'x', 'y'] });
  assert.deepEqual(rearrange(list, 3, 99), { own: ['a', 'b'], recommended: ['y', 'z', 'x'] });
  assert.deepEqual(rearrange({ own: [], recommended: ['x', 'y'] }, 2, 1), { own: [], recommended: ['y', 'x'] });
});

test('a recommendation carried up becomes an own pick', () => {
  assert.deepEqual(rearrange(list, 4, 1), { own: ['a', 'y', 'b'], recommended: ['x', 'z'] });
  assert.deepEqual(rearrange(list, 3, 2), { own: ['a', 'b', 'x'], recommended: ['y', 'z'] });
});

test('an own pick carried down keeps the order shown', () => {
  assert.deepEqual(rearrange(list, 0, 4), { own: ['b', 'x', 'y', 'a'], recommended: ['z'] });
  assert.deepEqual(rearrange(list, 0, 2), { own: ['b', 'a'], recommended: ['x', 'y', 'z'] });
});

test('the divider and rows that do not exist stay put', () => {
  assert.deepEqual(rearrange(list, 2, 0), list);
  assert.deepEqual(rearrange(list, -1, 0), list);
  assert.deepEqual(rearrange(list, 9, 0), list);
});

test('a paper takes the place its download held, and only then is saved', () => {
  const queue = ['a', refEntry('2512.01234'), 'b'];
  assert.deepEqual(savedQueue(queue), ['a', 'b']);
  assert.deepEqual(arrived(queue, '2512.01234', 'p'), ['a', 'p', 'b']);
  assert.deepEqual(arrived(queue, '2512.01234', 'b'), ['a', 'b']);
  assert.equal(arrived(queue, 'PMC1', 'p'), queue);
});

test('changes that do nothing return the same queue, so nothing is saved', () => {
  const queue = ['a', 'b'];
  assert.equal(dequeue(queue, 'z'), queue);
  assert.equal(enqueue(queue, 'a'), queue);
});

test('a started paper resumes and a finished one starts over', () => {
  assert.equal(resumeIndex(paper('a', 1)), 1);
  assert.equal(listenMs(paper('a', 1)), 2000);
  assert.equal(resumeIndex(paper('a', 2)), 0);
  assert.equal(listenMs(paper('a', 2)), 3000);
});
