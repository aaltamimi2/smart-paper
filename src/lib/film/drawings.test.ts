import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ringIn, sizeOfDrawing } from './drawings.ts';

test('a small panel is enlarged, and a large picture made smaller, both in their own shape', () => {
  assert.deepEqual(sizeOfDrawing({ w: 300, h: 150 }), { w: 900, h: 450 });
  assert.deepEqual(sizeOfDrawing({ w: 1000, h: 3000 }), { w: 300, h: 900 });
});

test('a circle keeps its place in the picture when only a part of it is drawn', () => {
  // The right half of a picture, and a box in the middle of that half
  const { x, y, rx, ry } = ringIn([0.7, 0.4, 0.1, 0.2], [0.5, 0, 0.5, 1], { w: 500, h: 500 });
  assert.deepEqual([x, y].map(Math.round), [250, 250]);
  assert.ok(rx > 50 && rx < 60 && ry > 50 && ry < 60, 'and stands a little off');
});
