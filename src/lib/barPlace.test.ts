import assert from 'node:assert/strict';
import test from 'node:test';
import { coverOf, HOME, isWide, settle, step } from './barPlace.ts';

const free = { x: 1000, y: 700 };

test('a bar let go near an edge or corner is pulled in, and stays put elsewhere', () => {
  assert.deepEqual(settle({ x: 0.97, y: 0.04 }, free), { x: 1, y: 0 });
  assert.deepEqual(settle({ x: 0.52, y: 0.95 }, free), HOME);
  assert.deepEqual(settle({ x: 0.3, y: 0.4 }, free), { x: 0.3, y: 0.4 });
});

test('a bar as wide as a phone only moves up and down', () => {
  assert.deepEqual(settle({ x: 0, y: 0.4 }, { x: 0, y: 600 }), { x: 0.5, y: 0.4 });
});

test('a pill on a phone reaches both sides although they are close', () => {
  const phone = { x: 50, y: 600 };
  assert.equal(settle({ x: 0.1, y: 0.5 }, phone).x, 0);
  assert.equal(settle({ x: 0.45, y: 0.5 }, phone).x, 0.5);
  assert.equal(settle({ x: 0.9, y: 0.5 }, phone).x, 1);
});

test('arrow keys go from edge to middle to edge', () => {
  assert.deepEqual(step(HOME, 1, 0), { x: 1, y: 1 });
  assert.deepEqual(step(HOME, 0, -1), { x: 0.5, y: 0.5 });
  assert.deepEqual(step({ x: 0.3, y: 0 }, -1, -1), { x: 0, y: 0 });
});

test('only the middle of the top and bottom edge has the wide bar', () => {
  assert.equal(isWide(HOME), true);
  assert.equal(isWide({ x: 1, y: 1 }), false);
  assert.equal(isWide({ x: 0.5, y: 0.5 }), false);
});

test('the bar covers the text from the side that leaves more of it free', () => {
  const view = { top: 64, bottom: 900 };
  const column = { left: 300, right: 1000 };
  const bar = (left: number, top: number) => ({ left, right: left + 370, top, bottom: top + 110 });
  assert.deepEqual(coverOf(bar(400, 780), view, column), { top: 0, bottom: 128 });
  assert.deepEqual(coverOf(bar(400, 70), view, column), { top: 124, bottom: 0 });
  assert.deepEqual(coverOf(bar(1010, 70), view, column), { top: 0, bottom: 0 });
});
