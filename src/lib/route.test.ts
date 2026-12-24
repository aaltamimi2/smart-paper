import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readingScreen } from './route.ts';

test('only an open paper is remembered as the last screen, without the passage a link named', () => {
  assert.equal(readingScreen('#/paper/p%201/read'), '#/paper/p%201/read');
  assert.equal(readingScreen('#/paper/p1/read/b3'), '#/paper/p1/read');
  for (const other of ['', '#/', '#/library', '#/paper/p1', '#/paper/%E0%A4%A/read']) assert.equal(readingScreen(other), null);
});
