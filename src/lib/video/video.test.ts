import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperSegment } from '../../types/paper';
import { figureScenes, figuresBeside } from './figures.ts';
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

const fig = seg({ type: 'figure', assetKey: 'f2', figureLabel: 'Figure 2' });
const scenes = (spokenText: string) => figureScenes({ segments: [seg({ type: 'prose', spokenText }), fig] })[0].map(({ from, to }) => spokenText.split(' ').slice(from, to).join(' '));

test('a figure takes the stage for the sentence that names it', () => {
  const naming = 'As shown in Fig. 2 on the left, the two inputs meet here.';
  assert.deepEqual(scenes(`We start with the inputs. ${naming} The output is then scaled by the square root of the size.`), [naming]);
});

test('a figure stays through a short sentence, and between two that name it', () => {
  assert.deepEqual(scenes('See Figure 2. It has two inputs, both large. Then we train the model on eight cards.'), ['See Figure 2. It has two inputs, both large.']);
  assert.deepEqual(scenes('Figure 2 shows the two inputs and how both of them meet. They are large. Figure 2 also has a mask.'), [
    'Figure 2 shows the two inputs and how both of them meet. They are large. Figure 2 also has a mask.',
  ]);
});

test('only a figure of the paper takes the stage, and its caption always does', () => {
  assert.deepEqual(scenes('Table 2 and Figure 9 are in the other paper, which has many more of them.'), []);
  assert.deepEqual(figureScenes({ segments: [fig] })[0].map(({ from, to }) => [from, to]), [[0, Infinity]]);
});
