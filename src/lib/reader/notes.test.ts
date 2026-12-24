import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperNote, PaperSegment } from '../../types/paper.ts';
import type { ReaderBlock } from './document.ts';
import { inPaperOrder, labNotesOn, marksOf, noteHere, notesByBlock, quoteBetween, sentenceAt, shownSentenceAt, spokenWordAt, stackNotes, wordsBetween } from './notes.ts';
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
  assert.deepEqual(marks.get(0), [{ id: 'a', hasWords: false, from: 4, to: Infinity }]);
  assert.deepEqual(marks.get(1), [{ id: 'a', hasWords: false, from: 0, to: Infinity }]);
  assert.deepEqual(marks.get(2), [{ id: 'a', hasWords: false, from: 0, to: 1 }]);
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
  const marked = sentencesHtml(tokens, true, [{ id: 'n"1', hasWords: false, from: 1, to: 3 }]);
  assert.equal(marked.match(/<mark /g)?.length, 2);
  assert.ok(marked.includes('data-note="n&quot;1"'));
  assert.equal(marked.replace(/<\/?mark[^>]*>/g, ''), plain);
  assert.ok(!/<mark[^>]*>(?:(?!<\/mark>).)*rd-sentence/.test(marked));
});

test('a spoken note is about the sentence at the voice', () => {
  assert.deepEqual(noteHere({ segments }, { segmentIndex: 0, wordIndex: 8 }), { quote: 'Then we go on.', place: { from: [0, 4], to: [0, 7] } });
  assert.deepEqual(noteHere({ segments }, { segmentIndex: 0, wordIndex: -1 }).place, { from: [0, 0], to: [0, 3] });
  assert.equal(noteHere({ segments }, { segmentIndex: 1, wordIndex: 3 }).quote, '$E = mc^2$');
  assert.deepEqual(shownSentenceAt(segments, 0, 5), { from: [0, 4], to: [0, 7] });
});

test('a note stands at the block where its highlight ends', () => {
  const blocks = [
    { kind: 'paragraph', key: 'p1', segments: [{ index: 0 }, { index: 2 }] },
    { kind: 'equation', key: 'eq', placed: { index: 1 } },
    { kind: 'unread', key: 'unread_0' },
  ] as unknown as ReaderBlock[];
  const list = [
    note('b', { from: [2, 0], to: [2, 1] }),
    note('a', { from: [0, 0], to: [1, 0] }),
    note('r', { block: 'unread_0' }),
    note('gone', { block: 'unread_9' }),
    note('none', undefined),
  ];
  const at = Object.fromEntries([...notesByBlock(list, blocks)].map(([key, notes]) => [key, notes.map((n) => n.id)]));
  assert.deepEqual(at, { p1: ['b'], eq: ['a'], unread_0: ['r'], '': ['gone', 'none'] });
});

test('notes in the margin never overlap, and the one being written stays at its line', () => {
  const boxes = [{ anchor: 100, height: 50 }, { anchor: 120, height: 40 }, { anchor: 400, height: 20 }];
  assert.deepEqual(stackNotes(boxes, -1, 10), [100, 160, 400]);
  assert.deepEqual(stackNotes(boxes, 1, 10), [60, 120, 400]);
  assert.deepEqual(stackNotes([], -1, 10), []);
});

test('a tap on words that several labs marked finds all their notes, the tapped one first', () => {
  const by = (lab: PaperNote['lab'], id: string, place: PaperNote['place'], more = {}): PaperNote => ({ ...note(id, place), by: 'ai', lab, ...more });
  const notes = [
    by('dft', 'before', { from: [1, 0], to: [2, 3] }),
    by('ai', 'over two passages', { from: [2, 6], to: [3, 1] }),
    by('vanlehn', 'tapped', { from: [2, 4], to: [2, 9] }),
    by('dft', 'answer', { from: [2, 4], to: [2, 9] }, { replyTo: 'tapped' }),
    note('own', { from: [2, 4], to: [2, 9] }),
    by('dft', 'block', { block: 'b1' }),
    by('ai', 'same block', { block: 'b1' }),
  ];
  const found = (id: string) => labNotesOn(notes, id).map((n) => n.id);
  assert.deepEqual(found('tapped'), ['tapped', 'over two passages']);
  assert.deepEqual(found('before'), ['before']);
  assert.deepEqual(found('same block'), ['same block', 'block']);
  assert.deepEqual(found('gone'), []);
});
