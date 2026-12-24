import assert from 'node:assert/strict';
import test from 'node:test';
import { allAtOnce, inSteps, type Steps } from '../../src/lib/reading/steps.ts';

function* count(to: number, ms: number): Steps<number> {
  let n = 0;
  while (n < to) {
    const until = performance.now() + ms;
    while (performance.now() < until);
    n++;
    yield;
  }
  return n;
}

test('long work rests between its steps, and short work goes through at once', async () => {
  let rests = 0;
  const rest = async () => void rests++;
  assert.equal(await inSteps(count(4, 15), rest), 4);
  assert.equal(rests, 4);
  rests = 0;
  assert.equal(await inSteps(count(4, 0), rest), 4);
  assert.equal(rests, 0);
  assert.equal(allAtOnce(count(4, 0)), 4);
});
