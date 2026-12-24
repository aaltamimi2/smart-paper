import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperSegment } from '../types/paper.ts';
import { readQuestion, withQuote } from './question.ts';
import { answerNote } from './reader/notes.ts';

test('the words asked about go before the question, and come apart again', () => {
  const asked = withQuote('the loss\n falls', 'Why?\n\nReally?');
  assert.deepEqual(readQuestion(asked), { quote: 'the loss falls', question: 'Why?\n\nReally?' });
  assert.deepEqual(readQuestion('“Why” is asked here'), { question: '“Why” is asked here' });
  assert.equal(withQuote(undefined, 'Why?'), 'Why?');
  assert(withQuote('word '.repeat(2000), 'Why?').length < 4000);
});

test('an answer kept as a note stands at the words that were asked about, also across passages', () => {
  const prose = (text: string) => ({ type: 'prose', displayText: text, spokenText: text }) as PaperSegment;
  const segments = [prose('One thing first.'), prose('The loss $L$ falls. It stays low.'), prose('Then it rises again.')];
  const note = (quote: string | undefined, segmentIndex: number) =>
    answerNote({ segments }, { id: 'e', model: '', question: withQuote(quote, 'Why?'), answer: 'So.', segmentIndex, createdAt: 0 });
  assert.deepEqual(note('loss $L$ falls. It', 1).place, { from: [1, 1], to: [1, 4] });
  assert.deepEqual(note('stays low. Then it', 1).place, { from: [1, 5], to: [2, 1] });
  // Without words to find, it is the sentence there
  assert.deepEqual(note(undefined, 1).place, { from: [1, 0], to: [1, 3] });
  assert.equal(note('not in the paper', 2).quote, 'Then it rises again.');
});
