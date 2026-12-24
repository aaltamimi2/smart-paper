import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../types/paper.ts';
import { mergeQueues, undoOf, withPatch } from './unsent.ts';

const paper = { id: 'a', title: 'A paper', shelf: 'reading', startedOn: '2026-12-01' } as PaperDocument;

test('a change to a paper can be made and taken back', () => {
  const patch = { shelf: 'read', finishedOn: '2026-12-24', startedOn: null } as const;
  const changed = withPatch(paper, patch);
  assert.deepEqual(changed, { id: 'a', title: 'A paper', shelf: 'read', finishedOn: '2026-12-24' });
  assert.deepEqual(withPatch(changed, undoOf(paper, patch)), paper);
  assert.equal(withPatch(paper, undefined), paper);
});

test('a queue changed without a signal keeps what other devices did', () => {
  const base = ['a', 'b', 'c'];
  // Nothing happened elsewhere
  assert.deepEqual(mergeQueues({ base, mine: ['c', 'b'] }, base), ['c', 'b']);
  // Another device added one and took one out
  assert.deepEqual(mergeQueues({ base, mine: ['c', 'b', 'e'] }, ['a', 'b', 'd']), ['b', 'e', 'd']);
  // The change had arrived after all, only the answer was lost
  assert.deepEqual(mergeQueues({ base, mine: ['b', 'e'] }, ['b', 'e']), ['b', 'e']);
  // The library's queue was never seen
  assert.deepEqual(mergeQueues({ base: [], mine: ['e'] }, base), ['e', 'a', 'b', 'c']);
});
