import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Recommendation } from './rank.ts';
import { arrange, dismiss, EMPTY_LIST, refill, type UpNextList } from './upNext.ts';

const picks = (...refs: string[]) => refs.map((ref) => ({ ref, title: ref }) as Recommendation);
const refs = (list: UpNextList) => list.picks.map((p) => p.ref).join('');
const none = () => false;

test('the list is filled to ten, best first', () => {
  assert.equal(refs(refill(EMPTY_LIST, picks(...'abcdefghijkl'), false, none)), 'abcdefghij');
});

test('a new ranking replaces the list, but not while it is in view', () => {
  const list = refill(EMPTY_LIST, picks('a', 'b'), false, none);
  assert.equal(refs(refill(list, picks('b', 'c'), false, none)), 'bc');
  assert.equal(refs(refill(list, picks('b', 'c'), true, none)), 'abc');
});

test('an order the reader made stays, and new papers go behind it', () => {
  const list = arrange(refill(EMPTY_LIST, picks('a', 'b', 'c'), false, none), ['c', 'a', 'b']);
  assert.equal(refs(refill(list, picks('d', 'a'), false, none)), 'cabd');
});

test('a paper that was already downloaded keeps its turn', () => {
  const list = refill(EMPTY_LIST, picks('a', 'b'), false, none);
  const ready = { ...list, picks: list.picks.map((p) => (p.ref === 'a' ? { ...p, paperId: 'paper1' } : p)) };
  assert.equal(refs(refill(ready, picks('c', 'b'), false, none)), 'acb');
});

test('taken and dismissed papers are left out', () => {
  const list = dismiss(refill(EMPTY_LIST, picks('a', 'b', 'c'), false, none), 'a');
  assert.equal(refs(refill(list, picks('a', 'b', 'c', 'd'), false, (p) => p.ref === 'b')), 'cd');
});

test('a refill that changes nothing returns the same list', () => {
  const list = refill(EMPTY_LIST, picks('a', 'b'), false, none);
  assert.equal(refill(list, picks('a', 'b'), false, none), list);
});
