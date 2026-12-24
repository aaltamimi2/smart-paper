import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperSegment } from '../../types/paper';
import { figuresBeside } from './figures.ts';
import { subtitleLines } from './subtitles.ts';

const seg = (s: Partial<PaperSegment>) => s as PaperSegment;
const beside = (...segments: PaperSegment[]) => figuresBeside({ segments }).map((f) => f?.segment.assetKey);

test('a mentioned figure stays beside the text until its paragraph ends', () => {
  assert.deepEqual(
    beside(
      seg({ type: 'prose', blockId: 'a' }),
      seg({ type: 'prose', blockId: 'a', referencedFigureKey: 'f1' }),
      seg({ type: 'equation' }),
      seg({ type: 'prose', blockId: 'b', continuesBlock: true }),
      seg({ type: 'prose', blockId: 'b' }),
      seg({ type: 'prose', blockId: 'c' }),
      seg({ type: 'figure', assetKey: 'f1' }),
      seg({ type: 'prose', blockId: 'd' })
    ),
    [undefined, 'f1', 'f1', 'f1', 'f1', undefined, undefined, undefined]
  );
});

test('passages without a paragraph of their own do not share a figure', () => {
  assert.deepEqual(beside(seg({ type: 'prose', referencedFigureKey: 'f1' }), seg({ type: 'prose' }), seg({ type: 'figure', assetKey: 'f1' })), ['f1', undefined, undefined]);
});

test('subtitles break at a clause and keep every word', () => {
  const words = 'the attention of Q, K and V, equals the softmax of Q times K transpose, over the square root of d sub k'.split(' ');
  const lines = subtitleLines(words, 10);
  assert.deepEqual(lines.map(([a, b]) => words.slice(a, b).join(' ')).join(' '), words.join(' '));
  assert.ok(lines.every(([a, b]) => b > a && b - a <= 10));
  assert.equal(words[lines[0][1] - 1], 'V,');
});

test('subtitles leave no line of one or two words after a longer one', () => {
  for (let n = 3; n < 60; n++) {
    const lines = subtitleLines(Array(n).fill('word'), 12);
    assert.ok(lines.every(([a, b]) => b - a >= 3 && b - a <= 12), `${n} words: ${JSON.stringify(lines)}`);
  }
  assert.deepEqual(subtitleLines([], 12), []);
});
