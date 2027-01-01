import type { PagePlace } from '../../types/paper.ts';
import type { ReaderBlock } from '../reader/document.ts';
import type { PlacedPaper, PlacedText } from './place.ts';

/*
 * The paper as it lies on its pages: which block stands where, and how wide its column is. Lengths are in widths of
 * the page, except for `tops`, which are thousandths of it.
 */

/** Between two pages */
const GAP = 18;

/** A part of a block that stands in one piece, in one column of one page */
export interface Fragment {
  /** Its block, by its place in the paper */
  block: number;
  page: number;
  top: number;
  bottom: number;
  x0: number;
  x1: number;
  /** The share of the block that comes before it, and the share up to its end */
  from: number;
  to: number;
}

/** Where a page of the paper is looked at: how far down it, and what is at the left edge of the view */
export interface SheetSpot {
  page: number;
  y: number;
  x?: number;
}

export interface Ground {
  /** Where each page begins, by its number from 1 */
  tops: number[];
  /** All pages together */
  height: number;
  fragments: Fragment[];
  /** The usual column of the text */
  column: number;
  /** The usual height of a line */
  line: number;
  /** The first line of a word, or of the passage it is in */
  spotOf: (key: number | string, word?: number) => SheetSpot | undefined;
}

interface Piece {
  page: number;
  top: number;
  bottom: number;
  x0: number;
  x1: number;
}

/** The lines of a text, as long as its words on them */
function linesOf({ lines, words }: PlacedText): Piece[] {
  const pieces = lines.map(({ page, top, height }): Piece => ({ page, top, bottom: top + height, x0: Infinity, x1: -Infinity }));
  for (const { line, x0, x1 } of words.flat()) {
    pieces[line].x0 = Math.min(pieces[line].x0, x0);
    pieces[line].x1 = Math.max(pieces[line].x1, x1);
  }
  return pieces.filter((p) => p.x1 > p.x0);
}

/** The middle one, when each counts as much as its weight */
function median(values: { value: number; weight: number }[], otherwise: number): number {
  const sorted = [...values].sort((a, b) => a.value - b.value);
  let left = sorted.reduce((sum, v) => sum + v.weight, 0) / 2;
  for (const { value, weight } of sorted) {
    left -= weight;
    if (left <= 0) return value;
  }
  return otherwise;
}

export function groundOf(blocks: ReaderBlock[], { texts, boxes }: PlacedPaper, heights: number[]): Ground {
  const tops = [0];
  let height = 0;
  for (const h of heights) {
    tops.push(height);
    height += h * 1000 + GAP;
  }
  const piecesOf = (key: number | string): Piece[] => {
    const text = texts.get(key);
    return text ? linesOf(text) : [];
  };
  const boxOf = (index: number): Piece[] => {
    const box = boxes.get(index);
    return box ? [{ page: box.page, top: box.y, bottom: box.y + box.h, x0: box.x, x1: box.x + box.w }] : [];
  };
  const fragments: Fragment[] = [];
  const lineHeights: { value: number; weight: number }[] = [];
  blocks.forEach((b, block) => {
    const pieces =
      b.kind === 'paragraph'
        ? b.segments.flatMap((s) => piecesOf(s.index))
        : b.kind === 'unread'
          ? piecesOf(b.key)
          : [...boxOf(b.placed.index), ...piecesOf(b.placed.index)];
    if (b.kind === 'paragraph') lineHeights.push(...pieces.map((p) => ({ value: p.bottom - p.top, weight: 1 })));
    const own: Fragment[] = [];
    for (const p of pieces) {
      const last = own.at(-1);
      // A line that is higher up than the one before it is in the next column. The caption can stand above its figure.
      const goesOn = last && last.page === p.page && (p.top >= last.bottom - (p.bottom - p.top) * 2 || b.kind === 'figure' || b.kind === 'table');
      if (goesOn) {
        last.top = Math.min(last.top, p.top);
        last.bottom = Math.max(last.bottom, p.bottom);
        last.x0 = Math.min(last.x0, p.x0);
        last.x1 = Math.max(last.x1, p.x1);
      } else own.push({ block, ...p, from: 0, to: 1 });
    }
    const all = own.reduce((sum, f) => sum + f.bottom - f.top, 0);
    let before = 0;
    for (const f of own) {
      f.from = before / all;
      before += f.bottom - f.top;
      f.to = before / all;
    }
    fragments.push(...own);
  });
  const column = median(
    fragments.flatMap((f) => (blocks[f.block].kind === 'paragraph' ? [{ value: f.x1 - f.x0, weight: f.bottom - f.top }] : [])),
    0.8
  );
  return {
    tops,
    height: height - GAP,
    fragments,
    column,
    line: median(lineHeights, 0.02),
    spotOf: (key, word = 0) => {
      const text = texts.get(key);
      const piece = text && (text.words.slice(word).find((w) => w.length) ?? text.words.find((w) => w.length))?.[0];
      if (text && piece) return { page: text.lines[piece.line].page, y: text.lines[piece.line].top };
      const box = typeof key === 'number' ? boxes.get(key) : undefined;
      return box && { page: box.page, y: box.y };
    },
  };
}

/** What has to fit on a narrow screen to read a part of the page: its column, or all of it if it is wider */
export function laneOf({ fragments, column }: Ground, { page, x0, x1 }: Pick<Fragment, 'page' | 'x0' | 'x1'>): [number, number] {
  if (x1 - x0 > column * 1.25) return [x0, x1];
  const overlap = (f: Fragment) => Math.min(f.x1, x1) - Math.max(f.x0, x0);
  const isColumn = (f: Fragment) => f.x1 - f.x0 > column * 0.85 && f.x1 - f.x0 < column * 1.15;
  const best = fragments.filter((f) => f.page === page && isColumn(f)).reduce<Fragment | null>((a, f) => (overlap(f) > Math.max(0, a ? overlap(a) : 0) ? f : a), null);
  if (best) return [best.x0, best.x1];
  const middle = Math.min(1 - column / 2, Math.max(column / 2, (x0 + x1) / 2));
  return [middle - column / 2, middle + column / 2];
}

/** All that is printed on a page, between its margins */
export function breadthOf({ fragments }: Ground, page: number): [number, number] {
  const here = fragments.filter((f) => f.page === page);
  return here.length ? [Math.min(...here.map((f) => f.x0)), Math.max(...here.map((f) => f.x1))] : [0, 1];
}

const EDGE = 0.004;

/** The part of a block at a point of the page */
export const fragmentAt = ({ fragments }: Ground, page: number, x: number, y: number): Fragment | undefined =>
  fragments.find((f) => f.page === page && x >= f.x0 - EDGE && x <= f.x1 + EDGE && y >= f.top - EDGE && y <= f.bottom + EDGE);

/** The place in the paper of what is seen at a height of a page, between two edges: the first thing there, as it is read. */
export function placeAt(ground: Ground, blocks: ReaderBlock[], { page, y }: SheetSpot, [left, right]: [number, number] = [0, 1]): PagePlace | null {
  const { fragments } = ground;
  const isSeen = (f: Fragment) => Math.min(f.x1, right) - Math.max(f.x0, left) > Math.min(f.x1 - f.x0, right - left) * 0.3;
  let found: Fragment | undefined;
  const isBefore = (a: Fragment, b: Fragment) => a.block < b.block || (a.block === b.block && a.from < b.from);
  for (const f of fragments) if (f.page === page && f.bottom > y && isSeen(f) && (!found || isBefore(f, found))) found = f;
  found ??= fragments.find((f) => f.page > page) ?? fragments.at(-1);
  if (!found) return null;
  const down = found.page === page ? Math.min(1, Math.max(0, (y - found.top) / (found.bottom - found.top))) : 0;
  return { block: blocks[found.block].key, offset: found.from + down * (found.to - found.from) };
}

/** The way back from `placeAt`. What isn't on the pages is where the next block is that is. */
export function fragmentOf({ fragments }: Ground, blocks: ReaderBlock[], { block, offset }: PagePlace): { fragment: Fragment; y: number } | null {
  const at = blocks.findIndex((b) => b.key === block);
  if (at < 0) return null;
  const own = fragments.filter((f) => f.block === at);
  const fragment = own.find((f) => offset < f.to) ?? own.at(-1);
  if (fragment) {
    const down = Math.min(1, Math.max(0, (offset - fragment.from) / (fragment.to - fragment.from)));
    return { fragment, y: fragment.top + down * (fragment.bottom - fragment.top) };
  }
  const next = fragments.find((f) => f.block > at) ?? fragments.at(-1);
  return next ? { fragment: next, y: next.top } : null;
}
