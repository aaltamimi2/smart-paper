import type { PdfGraphic } from './pdfLines.ts';

/**
 * Some publishers (ACS among them) place each formula as a drawing of its own and write its letters
 * font by font: "G(z)dz" arrives as "G z dz" and "( )". Put back in the order they stand in, each
 * with its own place, they can be read.
 */

/** A piece of text in the form in which PDF.js gives it. Its marks for the structure of a document lack all of this. */
export interface RawText {
  str: string;
  transform: number[];
  width: number;
  fontName: string;
  /** The drawing it is in */
  form?: number;
  hasEOL?: boolean;
}

const MOST_LETTERS = 250;

/** The page's text, letter by letter where a formula is jumbled or holds signs that are drawn */
export function splitFormulas(items: RawText[], formulas: Map<number, RawText[]>, withSigns: Set<number | undefined>): RawText[] {
  let out = items;
  for (const [form, letters] of formulas) {
    if (!letters.length || letters.length > MOST_LETTERS || !(withSigns.has(form) || isJumbled(letters))) continue;
    const place = (l: { transform: number[] }) => ({ x: l.transform[4], y: l.transform[5] });
    const starts = (it: RawText) => typeof it.str === 'string' && letters.some((l) => l.fontName === it.fontName && Math.abs(place(l).x - place(it).x) < 0.6 && Math.abs(place(l).y - place(it).y) < 0.6);
    const first = out.findIndex(starts);
    if (first < 0) continue;
    const last = out.length - 1 - [...out].reverse().findIndex(starts);
    const xs = letters.map((l) => place(l).x);
    const ys = letters.map((l) => place(l).y);
    const isInside = (it: RawText) => {
      const { x, y } = place(it);
      return x > Math.min(...xs) - 1 && x < Math.max(...xs) + 12 && y > Math.min(...ys) - 2 && y < Math.max(...ys) + 2;
    };
    const within = out.slice(first, last + 1);
    const others = within.filter((it) => !starts(it) && (it.str?.trim() || !it.transform || !isInside(it)));
    // Text of another kind between the letters: the two lists don't tell of the same thing
    if (others.some((it) => it.str?.trim())) continue;
    out = [...out.slice(0, first), ...letters.filter((l) => l.str.trim()), ...out.slice(last + 1)];
  }
  return out;
}

/** Whether a letter stands left of one that came before it on the same line */
function isJumbled(letters: RawText[]): boolean {
  return letters.some((a, i) => letters.slice(i + 1).some((b) => b.transform[4] < a.transform[4] - 0.5 && Math.abs(a.transform[5] - b.transform[5]) < 0.5));
}

interface Piece {
  str: string;
  x: number;
  y: number;
  width: number;
  size: number;
  font: string;
  form?: number;
}

/** Signs that hang from their top, and those set over a letter */
const isTall = (p: Piece) => p.font.endsWith('Extension');
const isAccent = (p: Piece) => /^[˜⃗˘˙¨]$/u.test(p.str);

/** The page's text with the letters of those formulas in reading order, and words put together again */
export function orderFormulas<T extends Piece>(items: T[], graphics: PdfGraphic[]): T[] {
  const bars = graphics.filter((g) => !g.image && g.y1 - g.y0 < 1.2 && g.x1 - g.x0 > 2);
  let out = items;
  for (const form of new Set(items.flatMap((it) => it.form ?? []))) {
    const own = out.filter((it) => it.form === form);
    const at = out.findIndex((it) => it.form === form);
    out = [...out.slice(0, at), ...joinWords(inOrder(own, bars)), ...out.slice(at).filter((it) => it.form !== form)];
  }
  return out;
}

/** The signs on the line from left to right, each followed by what is set below and above the line behind it */
function inOrder<T extends Piece>(pieces: T[], bars: PdfGraphic[]): T[] {
  const letters = pieces.filter((p) => !isTall(p) && !isAccent(p));
  if (!letters.length) return [...pieces].sort((a, b) => a.x - b.x);
  const size = Math.max(...letters.map((p) => p.size));
  const large = letters.filter((p) => p.size > size * 0.88);
  const weight = (y: number) => large.reduce((s, p) => s + (Math.abs(p.y - y) < 0.6 ? p.width : 0), 0);
  const line = large.reduce((best, p) => (weight(p.y) > weight(best) + 0.01 ? p.y : best), large[0].y);
  const isOnLine = (p: T) => (isTall(p) ? p.y > line + size * 0.25 && p.y - p.size * 1.2 < line + size * 0.25 : p.size > size * 0.88 && Math.abs(p.y - line) < size * 0.3);
  const main = pieces.filter((p) => isOnLine(p) && !isAccent(p)).sort((a, b) => a.x - b.x);
  const behind = new Map<T | null, T[]>();
  for (const p of pieces) {
    if (isAccent(p) || main.includes(p)) continue;
    const middle = p.x + p.width / 2;
    const after = main.filter((m) => m.x <= middle).at(-1) ?? null;
    behind.set(after, [...(behind.get(after) ?? []), p]);
  }
  const both = (others: T[] = []) => {
    const byX = (l: T[]) => l.sort((a, b) => a.x - b.x);
    const above = byX(others.filter((p) => p.y > line));
    const below = byX(others.filter((p) => p.y <= line));
    // A fraction reads from the top, an index comes before a power
    const isFraction = others.some((p) => p.size > size * 0.88 || bars.some((b) => b.x0 - 1 < p.x && b.x1 + 1 > p.x + p.width && Math.abs(b.y0 - p.y - p.size * 0.25) < p.size * 1.2 && Math.abs(b.y0 - line - size * 0.25) < size * 0.2));
    return isFraction ? [...above, ...below] : [...below, ...above];
  };
  const out = [...both(behind.get(null)), ...main.flatMap((m) => [m, ...both(behind.get(m))])];
  for (const accent of pieces.filter(isAccent)) {
    const middle = accent.x + accent.width / 2;
    const under = out.find((p) => p.x <= middle && p.x + p.width >= middle && Math.abs(p.y - accent.y) < 0.5);
    out.splice(under ? out.indexOf(under) : out.length, 0, accent);
  }
  return out;
}

function joinWords<T extends Piece>(pieces: T[]): T[] {
  const out: T[] = [];
  for (const p of pieces) {
    const before = out[out.length - 1];
    if (before && before.font === p.font && !/Drawn/.test(p.font) && Math.abs(before.y - p.y) < 0.1 && Math.abs(before.size - p.size) < 0.1 && Math.abs(p.x - before.x - before.width) < p.size * 0.2) {
      before.str += p.str;
      before.width = p.x + p.width - before.x;
    } else out.push({ ...p });
  }
  return out;
}
