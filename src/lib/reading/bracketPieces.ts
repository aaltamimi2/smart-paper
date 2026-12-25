/**
 * ACS journals build tall brackets, braces and wide accents from the pieces of the Mathematica fonts, whose text is
 * "i", "j", "j", "k" for "(" and "Ä", "Å", "Å", "Ç" for "[". This puts each back together as one sign.
 */
import { SIGN_FONT, TALL_SIGN_FONT } from './drawnSigns.ts';

interface Piece {
  str: string;
  x: number;
  y: number;
  width: number;
  size: number;
  font: string;
}

/** The top piece, the pieces that can follow below it, and the sign they form */
const TOPS: Record<string, [string, string]> = {
  i: ['jk', '('],
  y: ['z{', ')'],
  Ä: ['ÅÇ', '['],
  É: ['ÑÖ', ']'],
  l: ['omn', '{'],
  '|': ['o}~', '}'],
};
const WIDE: Record<string, string> = { '÷': 'ˆ', Ù: '˜' };

export function joinPieces<T extends Piece>(items: T[]): T[] {
  if (!items.some((it) => /^Mathematica\d/.test(it.font))) return items;
  const out: T[] = [];
  const used = new Set<T>();
  const isPiece = (it: T) => it.font.startsWith('Mathematica2');
  for (const it of items) {
    if (used.has(it)) continue;
    const top = isPiece(it) ? [...it.str.trim()][0] : '';
    if (WIDE[top]) out.push({ ...it, str: WIDE[top], y: baseBelow(items, it) ?? it.y, font: SIGN_FONT });
    else if (/^Mathematica4/.test(it.font) && it.str.trim() === 'F') out.push({ ...it, str: '⇌', font: SIGN_FONT });
    else if (/^Mathematica4/.test(it.font) && it.str.trim() === 'μ') out.push({ ...it, str: '⋯', font: SIGN_FONT });
    else out.push(it);
  }
  for (const first of items.filter((it) => isPiece(it) && TOPS[it.str.trim()[0]])) {
    const [rest, str] = TOPS[first.str.trim()[0]];
    const column = items.filter((it) => isPiece(it) && it !== first && !used.has(it) && Math.abs(it.x - first.x) < 0.5 && it.y < first.y && rest.includes(it.str.trim()[0]));
    const end = column.filter((it) => it.str.trim()[0] === rest.at(-1)).sort((a, b) => b.y - a.y)[0];
    if (!end) continue;
    const own = [first, ...column.filter((it) => it.y >= end.y)];
    own.forEach((it) => used.add(it));
    const top = first.y + first.size * 0.8;
    const at = Math.min(...own.map((it) => out.indexOf(it)));
    out.splice(at, 0, { ...first, str, y: top, size: (top - end.y) / 1.2, font: TALL_SIGN_FONT });
  }
  return out.filter((it) => !used.has(it));
}

/** The line that the letter under a wide accent stands on */
function baseBelow<T extends Piece>(items: T[], accent: T): number | undefined {
  const middle = accent.x + accent.width / 2;
  return items.filter((it) => it !== accent && it.str.trim() && it.x < middle && it.x + it.width > middle && it.y < accent.y && accent.y - it.y < it.size * 1.4).sort((a, b) => b.y - a.y)[0]?.y;
}
