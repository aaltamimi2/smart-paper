import assert from 'node:assert/strict';
import test from 'node:test';
import { nextWordAt, resolveActiveWordIndex } from './speechTime.ts';

const TEXT = 'The model learns by reading many sentences aloud';
const COUNT = TEXT.split(' ').length;
const TIMINGS = [0, 310, 640, 640, 1200, 1890, 2400, 3100].map((startMs, i) => ({ word: TEXT.split(' ')[i], startMs, endMs: startMs + 200 }));

test('the next word is looked for at the moment it starts, and not before', () => {
  for (const timings of [undefined, TIMINGS]) {
    const wordAt = (ms: number) => resolveActiveWordIndex(TEXT, ms, 3700, timings);
    let steps = 0;
    for (let word = wordAt(0); word < COUNT - 1; word = wordAt(nextWordAt(TEXT, word, 3700, timings) + 0.01)) {
      const next = nextWordAt(TEXT, word, 3700, timings);
      assert.equal(wordAt(next - 0.01), word);
      assert(wordAt(next + 0.01) > word);
      steps++;
    }
    assert(steps >= COUNT - 2);
    assert.equal(nextWordAt(TEXT, COUNT - 1, 3700, timings), Infinity);
  }
});
