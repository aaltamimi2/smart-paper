import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captionText } from '../../src/lib/reader/document.ts';
import type { PaperSegment } from '../../src/types/paper.ts';

const caption = (figureLabel: string, figureCaption: string) => captionText({ figureLabel, figureCaption, displayText: figureCaption } as PaperSegment);

test('a caption shows its label once', () => {
  assert.equal(caption('Figure 2', 'Fig. 2. A slow drop.'), 'Fig. 2. A slow drop.');
  assert.equal(caption('Figure S2', 'SI Figure 2. A slow drop.'), 'SI Figure 2. A slow drop.');
  assert.equal(caption('Figure 2', 'Figure 2: A slow drop.'), 'Figure 2: A slow drop.');
  assert.equal(caption('Figure 2', 'A slow drop.'), 'Figure 2: A slow drop.');
});
