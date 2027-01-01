/*
 * Where each word of a paper stands on the pages of its PDF. Lengths are in widths of the page, from its top left corner.
 */

import type { PaperSegment } from '../../types/paper';
import type { ReaderBlock } from '../reader/document.ts';
import { shownText, tokenText } from '../reader/notes.ts';
import { tokenizeDisplay, type DisplayToken } from '../reader/wordMap.ts';
import { createFinder } from './find.ts';
import { bare, type Letters } from './letters.ts';

/** A stretch of one line that a passage takes up */
export interface PlacedLine {
  /** From 1 */
  page: number;
  top: number;
  height: number;
}

/** A word, or the part of it that stands on one line */
export interface PlacedPiece {
  line: number;
  x0: number;
  x1: number;
  /** How many characters of the word come before the end of this piece */
  end: number;
}

export interface PlacedText {
  lines: PlacedLine[];
  /** For each word of the passage as the page shows it. Empty where the PDF has something else. */
  words: PlacedPiece[][];
}

export interface Box {
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

const NAMED: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', varrho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', ell: 'l', hbar: 'h',
};
const SAID = /^(?:log|ln|exp|sin|cos|tan|cot|sinh|cosh|tanh|max|min|sup|inf|lim|det|dim|arg|Pr|deg|gcd|ker)$/;

/** The letters that a formula prints */
export const lettersOfTex = (tex: string): string =>
  tex
    .replace(/\\(?:begin|end|color|textcolor|hspace|vspace|phantom|label|tag)\s*\{[^}]*\}/g, ' ')
    .replace(/\\([a-zA-Z]+)/g, (_, name: string) => NAMED[name] ?? NAMED[name.toLowerCase()] ?? (SAID.test(name) ? name : ' '));

/** The letters of a word, and for each of them how many characters of the word end with it */
function lettersOf(token: DisplayToken): { text: string; ends: number[] } {
  let text = '';
  const ends: number[] = [];
  let before = 0;
  for (const part of token.parts) {
    const shown = part.math ? lettersOfTex(part.text) : part.text;
    let at = 0;
    for (const char of shown) {
      at += char.length;
      const left = bare(char);
      for (let i = 0; i < left.length; i++) ends.push(part.math ? before + part.text.length : before + at);
      text += left;
    }
    before += part.text.length;
  }
  return { text, ends };
}

/** What a word of the page is sized as, above and below its baseline */
const ABOVE = 0.8;
const BELOW = 0.25;

interface Passage {
  tokens: DisplayToken[];
  text: string;
  /** For each letter, its word */
  word: number[];
  ends: number[];
}

function passageOf(tokens: DisplayToken[]): Passage {
  const passage: Passage = { tokens, text: '', word: [], ends: [] };
  tokens.forEach((token, i) => {
    const { text, ends } = lettersOf(token);
    passage.text += text;
    for (const end of ends) {
      passage.word.push(i);
      passage.ends.push(end);
    }
  });
  return passage;
}

/** Words without a letter of their own get those that the PDF has between their neighbours, as many as they are long */
function fillGaps({ tokens, word }: Passage, found: Int32Array, letters: Letters): Map<number, number[]> {
  const of = new Map<number, number[]>();
  found.forEach((p, i) => {
    if (p < 0) return;
    const mine = of.get(word[i]);
    if (mine) mine.push(p);
    else of.set(word[i], [p]);
  });
  const isMath = (i: number) => tokens[i].parts.some((p) => p.math);
  for (let i = 0; i < tokens.length; i++) {
    if (of.has(i) && !isMath(i)) continue;
    let to = i;
    while (to + 1 < tokens.length && (!of.has(to + 1) || isMath(to + 1))) to++;
    const first = of.get(i - 1)?.at(-1);
    const next = of.get(to + 1)?.[0];
    if (first !== undefined && next !== undefined && next > first + 1 && next - first < 90) {
      const between = Array.from({ length: next - first - 1 }, (_, k) => first + 1 + k).filter((p) => letters.page[p] === letters.page[first] || letters.page[p] === letters.page[next]);
      const long = (k: number) => Math.max(1, lettersOf(tokens[k]).text.length);
      const all = Array.from({ length: to - i + 1 }, (_, k) => i + k);
      // Those that were found hold the others in place
      let at = 0;
      for (const [k, t] of all.entries()) {
        const rest = all.slice(k).reduce((sum, o) => sum + long(o), 0);
        const own = of.get(t);
        const share = own ? between.filter((p) => p <= own[own.length - 1]).length - at : Math.max(1, Math.round(((between.length - at) * long(t)) / rest));
        const mine = between.slice(at, at + Math.max(0, share));
        at += Math.max(0, share);
        const whole = [...new Set([...(own ?? []), ...mine])].sort((a, b) => a - b);
        if (whole.length) of.set(t, whole);
      }
    }
    i = to;
  }
  return of;
}

/** Puts the letters of a passage together to words and lines */
function laid(passage: Passage, found: Int32Array, letters: Letters): PlacedText {
  const { page, x0, x1, base, size } = letters;
  const of = fillGaps(passage, found, letters);
  const endAt = new Map<number, number>();
  found.forEach((p, i) => p >= 0 && endAt.set(p, passage.ends[i]));
  interface Open {
    page: number;
    base: number;
    size: number;
    right: number;
    /** How many letters stand on each baseline, at each size */
    votes: Map<string, { n: number; base: number; size: number }>;
  }
  const lines: Open[] = [];
  const words = passage.tokens.map((token, t): PlacedPiece[] => {
    const pieces: PlacedPiece[] = [];
    const length = tokenText(token).length;
    for (const p of of.get(t) ?? []) {
      const line = lines.at(-1);
      const last = pieces.at(-1);
      const isInFormula = last && token.parts.some((o) => o.math);
      const goesOn =
        line && line.page === page[p] && Math.abs(line.base - base[p]) < Math.max(line.size, size[p]) * (isInFormula ? 1.6 : 0.75) && (isInFormula ? x0[p] > last.x0 - 2 * size[p] : x0[p] > line.right - size[p] * 0.6) && x0[p] < line.right + 0.22;
      if (!goesOn) lines.push({ page: page[p], base: base[p], size: size[p], right: x1[p], votes: new Map() });
      const now = lines[lines.length - 1];
      now.right = Math.max(now.right, x1[p]);
      const key = `${Math.round(base[p] * 2000)} ${Math.round(size[p] * 1000)}`;
      const vote = now.votes.get(key) ?? { n: 0, base: base[p], size: size[p] };
      vote.n++;
      now.votes.set(key, vote);
      const most = [...now.votes.values()].reduce((a, b) => (b.n > a.n ? b : a));
      [now.base, now.size] = [most.base, most.size];
      const end = endAt.get(p) ?? last?.end ?? 0;
      if (last && last.line === lines.length - 1) {
        last.x0 = Math.min(last.x0, x0[p]);
        last.x1 = Math.max(last.x1, x1[p]);
        last.end = Math.max(last.end, end);
      } else pieces.push({ line: lines.length - 1, x0: x0[p], x1: x1[p], end });
    }
    if (pieces.length) pieces[pieces.length - 1].end = length;
    return pieces;
  });
  return { lines: lines.map((l) => ({ page: l.page, top: l.base - l.size * ABOVE, height: l.size * (ABOVE + BELOW) })), words };
}

export interface PlacedPaper {
  /** By the number of a passage, or the key of a block that isn't read aloud */
  texts: Map<number | string, PlacedText>;
  /** Equations, figures and tables, by the number of their passage */
  boxes: Map<number, Box>;
  /** What else stands on the first page, such as the title, the authors and where they work */
  cover: { text: string; x0: number; x1: number; top: number; height: number }[];
}

/** Finds all blocks of a paper on its pages. Gives the page a turn between two of them. */
export function* placePaper(blocks: ReaderBlock[], segments: PaperSegment[], letters: Letters, heights: number[]): Generator<void, PlacedPaper> {
  const finder = createFinder(letters);
  const texts: PlacedPaper['texts'] = new Map();
  const boxes: PlacedPaper['boxes'] = new Map();
  const pages = heights.length;
  let near = 0;
  let at = 1;
  const place = (key: number | string, text: string, from: number, within: [number, number], isLine = false, skip = 0): number | null => {
    const passage = passageOf(tokenizeDisplay(text));
    const silent = skip && passage.ends.length - passageOf(tokenizeDisplay(text.slice(skip))).ends.length;
    const wanted = passage.text.slice(silent);
    const rest = finder.find(wanted, from, within, isLine && !skip ? 'rather' : undefined) ?? (isLine || wanted.length > 24 ? finder.find(wanted, from, [1, pages], isLine ? 'only' : undefined) : null);
    if (!rest) return null;
    const found = new Int32Array(passage.text.length).fill(-1);
    found.set(rest, silent);
    texts.set(key, laid(passage, found, letters));
    return found.reduce((end, p) => Math.max(end, p + 1), 0);
  };
  const isFloat = (b: ReaderBlock) => b.kind === 'figure' || b.kind === 'table';

  // Text first, so that a caption can't take what belongs to it
  const inOrder = blocks.filter((b) => !isFloat(b));
  for (const [i, block] of inOrder.entries()) {
    if (block.kind === 'paragraph') {
      for (const { segment, index } of block.segments) {
        at = segment.pageNumber;
        const end = place(index, segment.displayText, near, [at, at + 2]);
        if (end !== null) near = end;
      }
    } else if (block.kind === 'heading') {
      const { segment, index } = block.placed;
      at = segment.pageNumber;
      // arXiv numbers the sections in its own way: "II.2.1 MP2" for "1. MP2"
      const number = /^[\dA-Z]+(?:\.\d+)*\.?\s+(?=\S{3})/.exec(segment.displayText)?.[0].length ?? 0;
      const end = place(index, segment.displayText, near, [at - 1, at + 1], true) ?? (number ? place(index, segment.displayText, near, [at - 1, at + 1], true, number) : null);
      if (end !== null) near = end;
    } else if (block.kind === 'unread') {
      const end = place(block.key, block.block.text, near, [block.block.kind === 'footnote' ? 1 : at, pages], block.block.kind === 'heading');
      if (end !== null && block.block.kind !== 'footnote') near = end;
    }
    if (i % 8 === 7) yield;
  }
  for (const block of blocks) {
    if (block.kind !== 'figure' && block.kind !== 'table' && block.kind !== 'equation') continue;
    const { segment, index } = block.placed;
    const { cropBox, pageNumber } = segment;
    if (cropBox) {
      const high = heights[pageNumber - 1] ?? 1;
      boxes.set(index, { page: pageNumber, x: cropBox[0], y: cropBox[1] * high, w: cropBox[2], h: cropBox[3] * high });
    }
    if (block.kind !== 'equation') {
      // Captions stand below or above their picture, wherever the file has them
      place(index, shownText(segment), nearestLetter(letters, boxes.get(index), pageNumber), [pageNumber, pageNumber + 1]);
      yield;
    }
  }
  placeEquations(blocks, texts, boxes, letters);
  trimEquations(blocks, texts, boxes);
  const inPicture = (x: number, y: number) => [...boxes.values()].some((b) => b.page === 1 && x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h);
  const cover = letters.cover
    .filter((it) => finder.isFree(it.first, it.end - it.first) && !inPicture(it.x0, it.base))
    .map((it) => ({ text: it.str, x0: it.x0, x1: it.x1, top: it.base - it.size * ABOVE, height: it.size * (ABOVE + BELOW) }));
  return { texts, boxes, cover };
}

function nearestLetter({ from, base }: Letters, box: Box | undefined, page: number): number {
  const first = from[Math.min(page, from.length - 2)];
  if (!box) return first;
  for (let p = first; p < (from[page + 1] ?? 0); p++) if (base[p] > box.y + box.h * 0.9) return p;
  return first;
}

/** An equation whose place isn't known stands between the texts before and after it */
function placeEquations(blocks: ReaderBlock[], texts: PlacedPaper['texts'], boxes: PlacedPaper['boxes'], letters: Letters): void {
  blocks.forEach((block, i) => {
    if (block.kind !== 'equation' || boxes.has(block.placed.index)) return;
    const textOf = (b?: ReaderBlock) => (b?.kind === 'paragraph' ? b.segments.map((s) => texts.get(s.index)) : b?.kind === 'heading' ? [texts.get(b.placed.index)] : []);
    const others = (step: number) => {
      for (let k = i + step; blocks[k]; k += step) if (blocks[k].kind === 'paragraph' || blocks[k].kind === 'heading') return { texts: textOf(blocks[k]), apart: Math.abs(k - i) };
      return { texts: [], apart: 1 };
    };
    const [before, after] = [others(-1), others(1)];
    const above = before.texts.at(-1)?.lines.at(-1);
    const below = after.texts[0]?.lines[0];
    if (!above || !below || above.page !== below.page) return;
    const [top, bottom] = [above.top + above.height, below.top];
    // Of several in a row, each has its share of the room
    const count = before.apart + after.apart - 1;
    const high = (bottom - top) / count;
    if (high < above.height * 0.8) return;
    const from = top + high * (before.apart - 1);
    const inRoom: number[] = [];
    for (let p = letters.from[above.page]; p < letters.from[above.page + 1]; p++) if (letters.base[p] > from && letters.base[p] < from + high) inRoom.push(p);
    const words = [...(before.texts.at(-1)?.words ?? []), ...(after.texts[0]?.words ?? [])].flat();
    const [left, right] = [Math.min(...words.map((w) => w.x0)), Math.max(...words.map((w) => w.x1))];
    const own = inRoom.filter((p) => letters.x0[p] > left - 0.01 && letters.x1[p] < right + 0.01);
    if (!own.length) return;
    const pad = above.height * 0.3;
    const x = Math.min(...own.map((p) => letters.x0[p])) - pad;
    boxes.set(block.placed.index, { page: above.page, x, y: from, w: Math.max(...own.map((p) => letters.x1[p])) + pad - x, h: high });
  });
}

/** The box of an equation can reach into the lines above and below it */
function trimEquations(blocks: ReaderBlock[], texts: PlacedPaper['texts'], boxes: PlacedPaper['boxes']): void {
  const linesOn = new Map<number, { top: number; bottom: number; x0: number; x1: number }[]>();
  for (const { lines, words } of texts.values()) {
    const ends = lines.map(() => [Infinity, -Infinity]);
    for (const piece of words.flat()) ends[piece.line] = [Math.min(ends[piece.line][0], piece.x0), Math.max(ends[piece.line][1], piece.x1)];
    lines.forEach((l, i) => (linesOn.get(l.page) ?? linesOn.set(l.page, []).get(l.page)!).push({ top: l.top, bottom: l.top + l.height, x0: ends[i][0], x1: ends[i][1] }));
  }
  for (const block of blocks) {
    const box = block.kind === 'equation' && boxes.get(block.placed.index);
    if (!box) continue;
    const middle = box.y + box.h / 2;
    let [top, bottom] = [box.y, box.y + box.h];
    for (const line of linesOn.get(box.page) ?? []) {
      if (line.x1 < box.x || line.x0 > box.x + box.w) continue;
      const at = (line.top + line.bottom) / 2;
      if (at < middle) top = Math.max(top, Math.min(line.bottom, middle));
      else bottom = Math.min(bottom, Math.max(line.top, middle));
    }
    if (bottom - top > box.h * 0.35) [box.y, box.h] = [top, bottom - top];
  }
}
