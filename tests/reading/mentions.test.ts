import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReadingBlock } from '../../src/lib/reading/blocks.ts';
import { mentionOf } from '../../src/lib/reading/mentions.ts';
import { buildScript } from '../../src/lib/reading/script.ts';

const read = (...blocks: ReadingBlock[]) =>
  buildScript({ title: '', authors: '', blocks, references: [], audit: { source: 'pdf', totalWords: 0, readWords: 0, leftOut: {}, unaccounted: 0 } }, { skipBackMatter: false }).segments;
const prose = (text: string, page = 1): ReadingBlock => ({ kind: 'prose', page, text });
const figure = (label: string, page = 1): ReadingBlock => ({ kind: 'figure', page, text: `${label}. A drop.`, label, box: [0, 0, 1, 0.5] });

test('a sentence is linked to the figure that it names', () => {
  const figures = ['Figure 1', 'Extended Data Fig. 1', 'Figure E2', 'Scheme 1', 'Figure 2', 'Figure 2—figure supplement 2', 'Table I', 'Table II'].map((l) => figure(l));
  const linked = (text: string) => read(prose(text), ...figures)[0].referencedFigureLabel;
  assert.equal(linked('As Extended Data Fig. 1 shows, cells grow.'), 'Extended Data Fig. 1');
  assert.equal(linked('As Extended Data Fig. 2 shows, cells grow.'), 'Figure E2');
  assert.equal(linked('See Supplementary Figure 1 for it.'), undefined);
  assert.equal(linked('As Fig. 1b and Scheme 1 show, cells grow.'), 'Figure 1');
  assert.equal(linked('In Scheme 1 we show it.'), 'Scheme 1');
  assert.equal(linked('Cells grow (Figure 2—figure supplement 2).'), 'Figure 2—figure supplement 2');
  assert.equal(linked('Cells grow (Figure 2—figure supplement 1).'), 'Figure 2');
  assert.equal(linked('Cells grow (Table II).'), 'Table II');
});

test('a figure is not placed after a sentence about one of another series', () => {
  const texts = read(prose('Extended Data Fig. 1 is about water.'), prose('Then Figure 1 is about oil.', 2), figure('Figure 1', 2)).map((s) => s.displayText);
  assert.deepEqual(texts, ['Extended Data Fig. 1 is about water.', 'Then Figure 1 is about oil.', 'Figure 1. A drop.']);
});

test('labels with letters, Roman numerals and long names are found whole', () => {
  const names = (label: string, text: string) => mentionOf(label)?.test(text) ?? false;
  assert.ok(names('Table H.7', 'in Table H.7'));
  assert.ok(names('Figure EV1', 'Fig. EV1 shows'));
  assert.ok(names('Figure 3', 'Figs. 1, 2 and 3'));
  assert.ok(names('Figure S2', 'Figures S1 and S2'));
  assert.ok(!names('Appendix 3—figure 2', 'Appendix 3—figure 1'));
  assert.ok(!names('Table I', 'Table III'));
  assert.ok(!names('Figure 1', 'Figure 12'));
  assert.equal(mentionOf('Figure'), null);
});

test('a supplementary figure behind all the text stays there, also when an early page names it', () => {
  // Where the PDF reader leaves it: beside the sentence that names it
  const labels = read(
    prose('Supplementary Fig. 1 shows the fits.', 1), figure('Supplementary Figure 1', 9), prose('Results follow.', 2), figure('Figure 1', 2), prose('We conclude that drops spread.', 3),
    { kind: 'heading', page: 9, text: 'Supplementary Information' }
  ).map((s) => s.figureLabel ?? s.displayText);
  assert.deepEqual(labels.slice(-2), ['Supplementary Information', 'Supplementary Figure 1']);
});
