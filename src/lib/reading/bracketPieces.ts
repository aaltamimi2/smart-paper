/**
 * ACS journals build tall brackets, braces and wide accents from the pieces of the Mathematica fonts, whose text is
 * "i", "j", "j", "k" for "(" and "Ä", "Å", "Å", "Ç" for "[". This puts each back together as one sign.
 */
import { SIGN_FONT, TALL_SIGN_FONT } from './drawnSigns.ts';
import type { PdfTextItem } from './pdfLines.ts';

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

export function joinPieces(items: PdfTextItem[]): PdfTextItem[] {
  if (!items.some((it) => /^Mathematica\d/.test(it.font))) return items;
  const out: PdfTextItem[] = [];
  const used = new Set<PdfTextItem>();
  const isPiece = (it: PdfTextItem) => it.font.startsWith('Mathematica2');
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

/** "≳" made of two signs, one set above the other */
export function joinStacked(items: PdfTextItem[]): PdfTextItem[] {
  if (!items.some((it) => /^\s*[≈∼~]\s*$/.test(it.str))) return items;
  const ink = items.filter((it) => it.str.trim());
  const at = new Map(ink.map((it, i) => [it, i]));
  return items.flatMap((it) => {
    const i = at.get(it);
    if (i === undefined) return [it];
    const isOver = (sign: PdfTextItem | undefined, low: PdfTextItem | undefined) =>
      sign !== undefined && low !== undefined && /^\s*[<>]\s*$/.test(sign.str) && /^\s*[≈∼~]\s*$/.test(low.str) && sign.y > low.y && sign.y - low.y < low.size && Math.abs(sign.x + sign.width / 2 - low.x - low.width / 2) < low.size * 0.15;
    const [before, after] = [ink[i - 1], ink[i + 1]];
    if (isOver(it, after) || isOver(it, before)) return [];
    const sign = isOver(before, it) ? before : isOver(after, it) ? after : undefined;
    return [sign ? { ...it, str: sign.str.trim() === '>' ? '≳' : '≲' } : it];
  });
}

/** The line that the letter under a wide accent stands on */
function baseBelow(items: PdfTextItem[], accent: PdfTextItem): number | undefined {
  const middle = accent.x + accent.width / 2;
  return items.filter((it) => it !== accent && it.str.trim() && it.x < middle && it.x + it.width > middle && it.y < accent.y && accent.y - it.y < it.size * 1.4).sort((a, b) => b.y - a.y)[0]?.y;
}
