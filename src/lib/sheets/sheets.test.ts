import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PaperDocument, PaperSegment } from '../../types/paper.ts';
import { buildReaderBlocks } from '../reader/document.ts';
import { tokenizeDisplay } from '../reader/wordMap.ts';
import { fragmentOf, groundOf, laneOf, placeAt } from './ground.ts';
import { placedHtml } from './html.ts';
import { readLetters, type PageText } from './letters.ts';
import { placePaper, type PlacedPaper } from './place.ts';

/** A page of 600 by 800 points with lines of 10 point type, each from `x` and `y` (from the top) and 5 points a letter */
const pageOf = (...lines: [x: number, y: number, str: string][]): PageText => ({
  width: 600,
  height: 800,
  transform: [1, 0, 0, -1, 0, 800],
  items: lines.map(([x, y, str]) => ({ str, transform: [10, 0, 0, 10, x, 800 - y], width: str.length * 5 })),
});

const segment = (index: number, type: PaperSegment['type'], displayText: string, more: Partial<PaperSegment> = {}) =>
  ({ id: `s${index}`, index, type, displayText, spokenText: displayText, chapterId: 'c', chapterTitle: 'Part', pageNumber: 1, estimatedDurationMs: 1, ...more }) as PaperSegment;

function placed(segments: PaperSegment[], pages: PageText[], unread: PaperDocument['unread'] = []) {
  const paper = { title: 'No title here', segments, unread } as unknown as PaperDocument;
  const blocks = buildReaderBlocks(paper);
  const heights = pages.map((p) => p.height / p.width);
  const steps = placePaper(blocks, segments, readLetters(pages), heights);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return { blocks, heights, paper: step.value as PlacedPaper };
}

/** The words that stand on each line of a passage */
function linesOf(paper: PlacedPaper, key: number | string, text: string): string[] {
  const { lines, words } = paper.texts.get(key)!;
  const tokens = text.split(' ');
  return lines.map((_, l) => tokens.filter((_, i) => words[i].some((w) => w.line === l)).join(' '));
}

const LEFT = 'Honey flows from the spoon in a thread that becomes thinner as it falls into the jar below.';
const RIGHT = 'Cold honey needs far longer, and the thread breaks up into drops before it gets there.';
const TWO_COLUMNS = [
  pageOf(
    [60, 100, '1 Introduction'],
    [60, 120, 'Honey flows from the spoon in a thread that be-'],
    [60, 132, 'comes thinner as it falls into the jar below.'],
    [320, 100, 'Cold honey needs far longer, and the thread'],
    [320, 112, 'breaks up into drops before it gets there.'],
    [280, 780, '17']
  ),
];
const TWO = [segment(0, 'heading', '1 Introduction', { headingLevel: 1 }), segment(1, 'prose', LEFT), segment(2, 'prose', RIGHT)];

test('finds each passage on its lines, and a word that is divided on both of its', () => {
  const { paper } = placed(TWO, TWO_COLUMNS);
  assert.deepEqual(linesOf(paper, 1, LEFT), ['Honey flows from the spoon in a thread that becomes', 'becomes thinner as it falls into the jar below.']);
  assert.deepEqual(linesOf(paper, 2, RIGHT), ['Cold honey needs far longer, and the thread', 'breaks up into drops before it gets there.']);
  const { lines, words } = paper.texts.get(2)!;
  assert.equal(lines[0].page, 1);
  assert(Math.abs(words[0][0].x0 - 320 / 600) < 0.01, 'The first word begins where its line does');
  assert(lines[0].top < 100 / 600 && lines[0].top + lines[0].height > 100 / 600, 'The baseline is in the line');
});

test('finds a passage that goes on after the head of the next page, and the same words where they are said again', () => {
  const said = 'The drops were counted by hand.';
  const long = 'Every jar was weighed before and after the spoon went in, and nothing else was touched at all during that time.';
  const segments = [segment(0, 'prose', said), segment(1, 'prose', long), segment(2, 'prose', said, { pageNumber: 2 })];
  const { paper } = placed(segments, [
    pageOf([60, 100, said], [60, 130, 'Every jar was weighed before and after the spoon went in,'], [60, 780, 'Journal of Honey 12']),
    pageOf([60, 40, 'A. Bee and B. Bee'], [60, 100, 'and nothing else was touched at all during that time.'], [60, 130, said]),
  ]);
  assert.deepEqual(paper.texts.get(1)!.lines.map((l) => l.page), [1, 2]);
  assert.equal(paper.texts.get(0)!.lines[0].page, 1);
  assert.equal(paper.texts.get(2)!.lines[0].page, 2);
});

test('has no place for what the PDF does not say', () => {
  const { paper } = placed([...TWO, segment(3, 'prose', 'Whoever reads this sentence will not see it printed anywhere.')], TWO_COLUMNS);
  assert.equal(paper.texts.has(3), false);
  assert.equal(paper.texts.size, 3);
});

test('puts an equation without a place of its own between the lines around it', () => {
  const segments = [segment(0, 'prose', 'The mass of the honey in the jar is'), segment(1, 'equation', 'm = ρV', { latex: 'm = \\rho V' }), segment(2, 'prose', 'where the density hardly changes with time.')];
  const { paper } = placed(segments, [pageOf([60, 100, 'The mass of the honey in the jar is'], [150, 130, 'm = ρV'], [60, 160, 'where the density hardly changes with time.'])]);
  const box = paper.boxes.get(1)!;
  assert(box.y > 100 / 600 - 0.01 && box.y + box.h < 160 / 600, JSON.stringify(box));
  assert(box.y < 128 / 600 && box.y + box.h > 130 / 600, 'The equation is in its box');
});

test('sets words in boxes that can be counted by their spaces, sentence by sentence', () => {
  const text = 'Honey flows. It is slow.';
  const { paper } = placed([segment(0, 'prose', text)], [pageOf([60, 100, text])]);
  const tokens = tokenizeDisplay(text);
  const measure = (s: string) => s.length / 2;
  const plain = (html: string) => html.replace(/<[^>]*>/g, '');
  const still = placedHtml(tokens, paper.texts.get(0)!, [0, 0], measure, false);
  assert.equal(plain(still), text);
  assert.equal(still.match(/class="rd-sentence"/g)!.length, 2);
  assert.equal(still.match(/class="pl-b"/g)!.length, 2, 'One box for each sentence on the line');
  const spoken = placedHtml(tokens, paper.texts.get(0)!, [0, 0], measure, true, [{ id: 'n', from: 1, to: 2, hasWords: false }]);
  assert.equal(plain(spoken), text);
  assert.deepEqual(spoken.match(/data-w="\d"/g), tokens.map((_, i) => `data-w="${i}"`));
  assert.equal(spoken.match(/<mark /g)!.length, 2, 'A mark over two sentences is closed in between');
  assert.equal(spoken.match(/<span/g)!.length, spoken.match(/<\/span>/g)!.length);
});

test('knows the columns of a page, and the place in the paper at a height of it', () => {
  const { blocks, heights, paper } = placed(TWO, TWO_COLUMNS);
  const ground = groundOf(blocks, paper, heights);
  const [heading, left, right] = ground.fragments;
  // A short heading is read in the column that it stands in
  assert.deepEqual(laneOf(ground, heading), [left.x0, left.x1]);
  assert.deepEqual(laneOf(ground, right), [right.x0, right.x1]);
  assert.deepEqual(laneOf(ground, { page: 1, x0: 0.1, x1: 0.9 }), [0.1, 0.9], 'What is wider than a column is seen as a whole');

  // Halfway down the left column, and the same height with only the right one in view
  const y = (left.top + left.bottom) / 2;
  const there = placeAt(ground, blocks, { page: 1, y })!;
  assert.equal(there.block, 's1');
  assert(Math.abs(there.offset - 0.5) < 0.01);
  assert(Math.abs(fragmentOf(ground, blocks, there)!.y - y) < 0.001, 'The way back leads to the same height');
  assert.equal(placeAt(ground, blocks, { page: 1, y: right.top }, [0.5, 1])!.block, 's2');
  // Below all text, the end of the paper
  assert.equal(placeAt(ground, blocks, { page: 1, y: 1.3 })!.block, 's2');
});
