import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chunkForSpeech, fitTimings, splitWords, wordAt } from './speechChunks.ts';

const TEXT =
  'We train on 1,024 examples (see Figure 2). The state-of-the-art model, in contrast, needs 3.5 times more; it also stops early.';

test('a voice’s character position leads to the word it is in', () => {
  const words = splitWords(TEXT);
  let from = 0;
  words.forEach((word, i) => {
    const at = TEXT.indexOf(word, from);
    for (let c = at; c < at + word.length; c++) assert.equal(wordAt(TEXT, c), i, `${word} at ${c}`);
    from = at + word.length;
  });
});

test('speech can start at any word and leaves nothing out', () => {
  const words = splitWords(TEXT);
  for (let w = 0; w < words.length; w++) {
    const chunks = chunkForSpeech(TEXT, w);
    assert.equal(chunks[0].firstWord, w);
    assert.equal(chunks.map((c) => c.text).join(' '), words.slice(w).join(' '));
  }
});

const timed = (said: string) => splitWords(said).map((word, i) => ({ word, startMs: i * 100, endMs: i * 100 + 90 }));

test('every word gets its time when the voice says numbers in full', () => {
  const fitted = fitTimings(TEXT, timed(
    'We train on one thousand twenty four examples (see Figure two). The state-of-the-art model, in contrast, needs three point five times more; it also stops early.'
  ));
  const words = splitWords(TEXT);
  assert.deepEqual(fitted.map((t) => t.word), words);
  const start = (word: string) => fitted[words.indexOf(word)].startMs;
  assert.equal(start('1,024'), 300);
  assert.equal(start('examples'), 700);
  assert.equal(start('The'), 1100);
  assert.equal(start('times'), 2000);
  fitted.forEach((t, i) => assert.ok(!i || t.startMs >= fitted[i - 1].startMs));
});

test('every word gets a time when the voice leaves some out', () => {
  const fitted = fitTimings('one two three four five six', timed('one two five six'));
  assert.deepEqual(fitted.map((t) => t.startMs), [0, 100, 200, 200, 200, 300]);
});

test('matching timings, and none at all, are left alone', () => {
  const same = timed('one two');
  assert.equal(fitTimings('One, two.', same), same);
  assert.deepEqual(fitTimings('One', undefined), []);
});
