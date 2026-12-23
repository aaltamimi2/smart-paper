import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeCue, mapSpokenToDisplay, spokenWords, tokenizeDisplay } from './wordMap.ts';

/** The printed text highlighted while each word is spoken */
function follow(display: string, spoken: string): string[] {
  const tokens = tokenizeDisplay(display);
  return mapSpokenToDisplay(spokenWords(spoken), tokens).tokenOf.map((i) => tokens[i].parts.map((p) => p.text).join(''));
}
const sentences = (text: string) => tokenizeDisplay(text).filter((t) => t.startsSentence).length;

test('a citation is skipped and an abbreviation keeps its place', () => {
  assert.deepEqual(follow('As in Fig. 2 [12, 14] we scale', 'As in Figure 2 we scale'), ['As', 'in', 'Fig.', '2', 'we', 'scale']);
});

test('a formula stays highlighted for all the words it takes to say', () => {
  assert.deepEqual(follow('of dimension $d_k$, and values', 'of dimension d sub k, and values'), [
    'of', 'dimension', 'd_k,', 'd_k,', 'd_k,', 'and', 'values',
  ]);
});

test('text around a repeated word does not jump ahead', () => {
  assert.deepEqual(follow('the $x$ the $y$ end', 'the x the y end'), ['the', 'x', 'the', 'y', 'end']);
});

test('a formula with spaces inside is one token, and money is not a formula', () => {
  assert.equal(tokenizeDisplay('let $a + b$ be').length, 3);
  assert.deepEqual(tokenizeDisplay('a 3$\\times$3 layer, $32$ wide')[1].parts.map((p) => p.math), [false, true, false]);
  assert.ok(tokenizeDisplay('costs $5 and $10 each').every((t) => t.parts.every((p) => !p.math)));
});

test('sentences split at full stops only where one really ends', () => {
  assert.equal(sentences('We follow Smith et al. (2017). It works, e.g. on text. See Fig. 3 for more.'), 3);
  assert.equal(sentences('It is fast. [12] We use it.'), 2);
});

test('commentary on a figure is not taken for its caption', () => {
  const tokens = tokenizeDisplay('Figure 1: The Transformer model architecture.');
  const read = mapSpokenToDisplay(spokenWords('Figure 1: The Transformer model architecture.'), tokens);
  const talk = mapSpokenToDisplay(spokenWords('Here we see an encoder on the left side'), tokens);
  assert.deepEqual([read.isReading, talk.isReading], [true, false]);

  // Commentary that happens to use the caption's words
  const caption = tokenizeDisplay('Figure 2: (left) Scaled Dot-Product Attention. (right) Multi-Head Attention.');
  const long = 'Looking at Figure 2 on the left, queries enter the scaled block and softmax. On the right, Multi-Head Attention runs eight heads in parallel before projecting';
  assert.equal(mapSpokenToDisplay(spokenWords(long), caption).isReading, false);
});

test('a cue starts when its phrase is reached', () => {
  const spoken = spokenWords('the dot product, divided by the square root');
  const cues = [{ spokenCue: 'dot product' }, { spokenCue: 'square root' }];
  assert.deepEqual([0, 1, 5, 6].map((w) => activeCue(spoken, cues, w)), [-1, 0, 0, 1]);
});

test('a raised citation number does not keep a word from being matched', () => {
  const spoken = spokenWords('Water moves inwards, as shown before.');
  assert.deepEqual(mapSpokenToDisplay(spoken, tokenizeDisplay('Water moves inwards,^12,13 as shown before.^4')).tokenOf, [0, 1, 2, 3, 4, 5]);
});
