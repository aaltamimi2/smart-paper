import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperNote, PaperSegment } from '../../types/paper.ts';
import { inPaperOrder, marksOf, quoteBetween, sentenceAt, spokenWordAt, wordsBetween } from './notes.ts';
import { sentencesHtml } from './render.ts';
import { tokenizeDisplay } from './wordMap.ts';

const prose = (displayText: string, spokenText = displayText) => ({ type: 'prose', displayText, spokenText }) as PaperSegment;
const note = (id: string, place: PaperNote['place'], createdAt = 0): PaperNote => ({
  id,
  paperId: 'p',
  quote: '',
  note: '',
  place,
  createdAt,
  updatedAt: 0,
});
const segments = [
  prose('We set $x = 2$ here. Then we go on.', 'We set x equals two here. Then we go on.'),
  { type: 'equation', displayText: '', latex: 'E = mc^2', spokenText: 'E equals m c squared' } as PaperSegment,
  prose('Last words of all.'),
];

test('a quote runs over formulas and equations', () => {
  assert.equal(quoteBetween(segments, [0, 1], [0, 2]), 'set $x = 2$');
  assert.equal(quoteBetween(segments, [0, 7], [2, 1]), 'on. $E = mc^2$ Last words');
});

test('the sentence the voice is in is found from its spoken word, and back', () => {
  const second = sentenceAt(segments, 0, 8);
  assert.equal(quoteBetween(segments, second.from, second.to), 'Then we go on.');
  assert.equal(spokenWordAt(segments[0], second.from[1]), 6);
  assert.deepEqual(sentenceAt(segments, 1, 3), { from: [1, 0], to: [1, 0] });
});

test('a note over several passages marks each of them', () => {
  const marks = marksOf([note('a', { from: [0, 4], to: [2, 1] }), note('b', { block: 'ref3' }), note('c', undefined)]);
  assert.deepEqual(marks.get(0), [{ id: 'a', from: 4, to: Infinity }]);
  assert.deepEqual(marks.get(1), [{ id: 'a', from: 0, to: Infinity }]);
  assert.deepEqual(marks.get(2), [{ id: 'a', from: 0, to: 1 }]);
  assert.equal(marks.get('ref3')?.length, 1);
});

test('notes follow the paper, and those without a place come last', () => {
  const list = [note('d', { block: 'x' }), note('c', { from: [3, 1], to: [3, 2] }), note('a', { from: [0, 5], to: [0, 6] })];
  assert.deepEqual(inPaperOrder(list).map((n) => n.id), ['a', 'c', 'd']);
});

test('a selection grows to whole words', () => {
  const words = [{ start: 0, end: 3 }, { start: 4, end: 8 }, { start: 9, end: 12 }];
  assert.deepEqual(wordsBetween(words, 5, 10), [1, 2]);
  assert.deepEqual(wordsBetween(words, 0, 3), [0, 0]);
  assert.equal(wordsBetween(words, 3, 4), null);
});

test('a highlight sits inside its sentences and changes none of the text', () => {
  const tokens = tokenizeDisplay('One two. Three four five.');
  const plain = sentencesHtml(tokens, true);
  const marked = sentencesHtml(tokens, true, [{ id: 'n"1', from: 1, to: 3 }]);
  assert.equal(marked.match(/<mark /g)?.length, 2);
  assert.ok(marked.includes('data-note="n&quot;1"'));
  assert.equal(marked.replace(/<\/?mark[^>]*>/g, ''), plain);
  assert.ok(!/<mark[^>]*>(?:(?!<\/mark>).)*rd-sentence/.test(marked));
});
