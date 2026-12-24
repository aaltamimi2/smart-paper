import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SilenceWatch } from './silence.ts';

/** Plays levels, each for a number of milliseconds, and tells when the note ended */
function endsAt(parts: [level: number, ms: number][]): number | null {
  const watch = new SilenceWatch();
  let at = 0;
  for (const [level, ms] of parts) {
    for (const end = at + ms; at < end; at += 100) if (watch.next(level + (at % 300) / 10_000, at)) return at;
  }
  return null;
}

test('a voice note ends some seconds after the last word', () => {
  const end = endsAt([[0.1, 1000], [0.6, 2000], [0.1, 9000]]);
  assert.ok(end !== null && end >= 6300 && end <= 6700, String(end));
});

test('a pause for thought does not end it', () => {
  assert.equal(endsAt([[0.1, 500], [0.6, 2000], [0.1, 3000], [0.6, 2000], [0.1, 2500]]), null);
});

test('silence before the first word does not end it', () => {
  assert.equal(endsAt([[0.05, 60_000]]), null);
});

test('it works in a noisy room, and with someone who talks at once', () => {
  assert.ok(endsAt([[0.4, 1000], [0.75, 3000], [0.4, 9000]]) !== null);
  assert.ok(endsAt([[0.7, 3000], [0.2, 9000]]) !== null);
});
