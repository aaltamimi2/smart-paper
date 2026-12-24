import assert from 'node:assert/strict';
import test from 'node:test';
import { FASTEST, SLOWEST, SPEEDS, stepSpeed } from './speeds.ts';

test('small steps reach every speed in between, without rounding errors', () => {
  const speeds = [SLOWEST];
  while (speeds.at(-1)! < FASTEST) speeds.push(stepSpeed(speeds.at(-1)!, 1));
  assert.equal(speeds.length, 51);
  assert(speeds.every((speed) => String(speed).length <= 4), speeds.join());
  assert(speeds.includes(1.35));
  assert(SPEEDS.every((speed) => speeds.includes(speed)));
  assert.deepEqual([...speeds].reverse().slice(1), speeds.slice(1).reverse().map((speed) => stepSpeed(speed, -1)));
});

test('small steps end at the slowest and the fastest speed', () => {
  assert.equal(stepSpeed(SLOWEST, -1), SLOWEST);
  assert.equal(stepSpeed(FASTEST, 1), FASTEST);
});
