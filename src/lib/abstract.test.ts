import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument, PaperSegment } from '../types/paper.ts';
import { abstractOf } from './abstract.ts';

const passage = (type: PaperSegment['type'], displayText: string, more: Partial<PaperSegment> = {}) =>
  ({ type, displayText, spokenText: `said: ${displayText}`, ...more }) as PaperSegment;
const paper = (segments: PaperSegment[], abstract = 'The first piece, as said.') => ({ abstract, segments }) as PaperDocument;

test('an abstract has its formulas and all of its paragraphs', () => {
  const read = paper([
    passage('heading', 'Abstract'),
    passage('prose', 'We bound $O(n^2)$.', { blockId: 'p1' }),
    passage('prose', 'It holds.', { blockId: 'p1' }),
    passage('figure', 'Graphical abstract'),
    passage('prose', 'More follows from', { blockId: 'p2' }),
    passage('equation', '', { latex: 'E = mc^2' }),
    passage('prose', 'at once.', { blockId: 'p2', continuesBlock: true }),
    passage('prose', 'Keywords: bounds', { blockId: 'p3' }),
    passage('heading', '1 Introduction'),
    passage('prose', 'Not this.', { blockId: 'p4' }),
  ]);
  assert.deepEqual(abstractOf(read), ['We bound $O(n^2)$. It holds.', 'More follows from $E = mc^2$ at once.']);
});

test('an abstract without a title is the text above the first heading', () => {
  const read = paper([
    passage('prose', 'One.', { blockId: 'p1' }),
    passage('prose', 'Two.', { blockId: 'p2' }),
    passage('heading', 'I. INTRODUCTION'),
    passage('prose', 'Not this.'),
  ]);
  assert.deepEqual(abstractOf(read), ['One.', 'Two.']);
});

test('a paper that begins with a section shows no more of it than its first paragraph', () => {
  const read = paper([
    passage('heading', 'Introduction'),
    passage('prose', 'One.', { blockId: 'p1' }),
    passage('prose', 'Still one.', { blockId: 'p1' }),
    passage('prose', 'Two.', { blockId: 'p2' }),
  ]);
  assert.deepEqual(abstractOf(read), ['One. Still one.']);
});

test('a document without an abstract has none, and one without headings shows only its opening', () => {
  assert.deepEqual(abstractOf(paper([passage('heading', 'Notes'), passage('prose', 'Text.')], '')), []);
  assert.deepEqual(abstractOf(paper([passage('prose', 'One.', { blockId: 'p1' }), passage('prose', 'Two.', { blockId: 'p2' })])), ['One.']);
  assert.deepEqual(abstractOf(paper([passage('heading', 'Abstract')])), ['The first piece, as said.']);
});
