import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument } from '../../types/paper.ts';
import { passageAt } from './document.ts';

const text = (id: string, blockId: string, length: number) => ({ id, blockId, type: 'prose', chapterTitle: 'One', displayText: 'x'.repeat(length) });
const paper = {
  title: 'A paper',
  segments: [
    { id: 's0', type: 'heading', chapterTitle: 'One', displayText: 'One' },
    text('s1', 'a', 100),
    text('s2', 'a', 300),
    text('s3', 'b', 50),
  ],
  unread: [{ afterSegmentIndex: 2, kind: 'prose', text: 'A table that isn’t read' }],
} as unknown as PaperDocument;

test('listening starts at the passage at the top of the page', () => {
  assert.equal(passageAt(paper, { block: 's0', offset: 0.2 }), 0);
  assert.equal(passageAt(paper, { block: 's1', offset: 0.1 }), 1);
  assert.equal(passageAt(paper, { block: 's1', offset: 0.6 }), 2);
  assert.equal(passageAt(paper, { block: 'unread_0', offset: 0.5 }), 3);
  assert.equal(passageAt(paper, { block: 's1', offset: 1.4 }), 3, 'in the gap below a paragraph');
  assert.equal(passageAt(paper, { block: 'gone', offset: 0 }), null);
});
