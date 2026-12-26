import { joinAccents } from './accents.ts';
import { ACCENT_CHAR, type Bar, decodeBig, layoutTex, ROMAN_MATH_FONT } from './mathLayout.ts';
import { isMathItem, type Line, MATH_CHAR, type PdfTextItem } from './pdfLines.ts';

export const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/\s+([,.;:!?)\]])/g, '$1').replace(/([([])\s+/g, '$1').trim();

function barsNear(l: Line): Bar[] {
  return l.sheet.graphics
    .filter((g) => !g.image && g.y1 - g.y0 < 1.6 && g.x1 - g.x0 > 1.5 && g.x0 > l.x0 - 4 && g.x1 < l.x1 + 6 && g.y0 > l.bottom - 3 && g.y1 < l.top + 5)
    .map((g) => ({ x0: g.x0, x1: g.x1, y: (g.y0 + g.y1) / 2 }));
}

/** Writes one line with its mathematics as `$TeX$`, scripts, roots and small fractions included. */
export function lineText(l: Line): string {
  type Part = { math: boolean; items: PdfTextItem[]; space: boolean; note?: boolean };
  const parts: Part[] = [];
  const items = apart(l.items);
  let end: number | null = null;
  let pendingSpace = false;
  let out = '';
  // What stands under a root is part of its formula, whatever its font
  const roots = items.some((it) => /√/.test(it.str)) ? barsNear(l).filter((b) => items.some((it) => /√/.test(it.str) && Math.abs(it.x + it.width - b.x0) < 2 && Math.abs(it.y - b.y) < it.size * 0.5)) : [];
  const isUnderRoot = (it: PdfTextItem) => roots.some((b) => it.x > b.x0 - 1 && it.x + it.width < b.x1 + 1 && it.y < b.y);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const s = decodeBig(it);
    if (!s.trim() && !/[\u0000-\u001f]/.test(s.replace(/\s/g, ''))) {
      pendingSpace = pendingSpace || it.width > 0;
      end = Math.max(end ?? 0, it.x + it.width);
      continue;
    }
    const prev = previousInk(items, i);
    // A script sits close to its letter, whatever space the PDF reports between them
    const script = it.size < l.size * 0.88 && Math.abs(it.y - l.y) > l.size * 0.06 && prev !== undefined && prev.size > l.size * 0.88 && it.x - (prev.x + prev.width) < l.size * 0.3;
    const space = !script && (pendingSpace || (end !== null && it.x - end > l.size * 0.16));
    pendingSpace = false;
    const dy = it.y - l.y;
    const small = it.size < l.size * 0.88;
    const raised = small && dy > l.size * 0.18;
    const cur = parts[parts.length - 1];
    // A raised number after a word or full stop is a footnote mark; after mathematics it is a power
    const next = nextInk(items, i);
    const overDenominator = next && next.size < l.size * 0.88 && next.y < l.y && next.x < it.x + it.width;
    // The charge of an ion, "Ca2+", in two pieces; "9−" at the end of a line can go on as "9−11"
    const isCharge = raised && /^\d$/.test(s.trim()) && next !== undefined && next.size < l.size * 0.88 && next.y - l.y > l.size * 0.18 && next.x - (it.x + it.width) < l.size * 0.3
      && (/^\+/.test(next.str.trim()) || (/^[−–-]$/.test(next.str.trim()) && prev !== undefined && /(?:^|[^\p{L}])\p{Lu}\p{Ll}?$|[\d\])]$/u.test(prev.str.trim()) && !isRaisedDigit(items, items.indexOf(next), l)));
    const noteMark = raised && !isCharge && !isUnderRoot(it) && !(cur?.math && prev && carriesAccent(prev, previousInk(items, items.indexOf(prev)))) && /^(?:[\d∗*†‡§¶,\s]+|\d[\d,\s−–-]*)$/.test(s) && !overDenominator && !(prev && isMathItem(prev)) && !(cur?.math && prev && (prev.size < l.size * 0.88 || /[\d)\]]$/.test(prev.str.trim())));
    const mathy = !noteMark && ((small && Math.abs(dy) > l.size * 0.06) || isMathItem(it) || isUnderRoot(it) || carriesAccent(it, prev) || (cur?.math ? continuesMath(it, items, i, l.size) : opensMath(it, items, i)));
    // "4−11" can arrive in three pieces, and a table's notes are marked with letters
    const range = raised && cur?.note && prev !== undefined && prev.size < l.size * 0.88 && (/^\d[\d,\s−–-]*$/.test(s.trim()) || (/^[−–,-]$/.test(s.trim()) && next !== undefined && next.size < l.size * 0.88 && /^\d/.test(next.str.trim())));
    const letterMark = raised && /^[a-f]$/.test(s.trim()) && prev !== undefined && /\p{L}{4,}$/u.test(prev.str.trim()) && !isMathItem(prev) && !(next && next.size < l.size * 0.88);
    if (range) cur.items.push({ ...it, str: s.trim() });
    else if (letterMark) parts.push({ math: false, items: [{ ...it, str: `^${s.trim()}` }], space: false });
    else if (noteMark) parts.push({ note: true, math: false, items: [{ ...it, str: `^${s.trim()}` }], space: false });
    else if (cur && cur.math === mathy && !(mathy && space && separatePhrase(cur.items, it))) {
      if (!mathy && space) cur.items.push({ ...it, str: ` ${s}` });
      else cur.items.push(it);
    } else {
      const part: Part = { math: mathy, items: [it], space };
      // An accent takes the text letter under it into the formula
      const under = cur && !cur.math && ACCENT_CHAR.test(s.trim()) ? cur.items[cur.items.length - 1] : undefined;
      if (under && under.str.trim().length === 1 && under.x < it.x + it.width && under.x + under.width > it.x) {
        cur.items.pop();
        part.items.unshift({ ...under, str: under.str.trim() });
        part.space = cur.items.length ? /^\s/.test(under.str) : cur.space;
        if (!cur.items.length) parts.pop();
      }
      parts.push(part);
    }
    end = Math.max(end ?? 0, it.x + it.width);
  }

  const bars = parts.some((p) => p.math) ? barsNear(l) : [];
  for (const p of parts) {
    const plain = p.items.map((it) => decodeBig(it)).join('');
    if (!p.math) {
      if (p.space && out && !/[\s]$/.test(out)) out += ' ';
      out += plain.replace(/\$/g, '＄');
      continue;
    }
    let glyphs = p.items;
    let lead = '';
    let trail = '';
    if (p.space && out && !/\s$/.test(out)) out += ' ';
    // Punctuation at the ends belongs to the sentence
    const first = glyphs[0].str.trimStart().match(/^[,.;:]+/)?.[0];
    if (first) {
      lead = `${first} `;
      glyphs = [{ ...glyphs[0], str: glyphs[0].str.trimStart().slice(first.length) }, ...glyphs.slice(1)];
    }
    const last = glyphs[glyphs.length - 1];
    const close = last.str.trimEnd().match(/[,.;:]+$/)?.[0];
    if (close) {
      trail = close;
      glyphs = [...glyphs.slice(0, -1), { ...last, str: last.str.trimEnd().slice(0, -close.length) }];
    }
    const ink = glyphs.filter((g) => g.str.trim() || /[\u0000-\u001f]/.test(g.str));
    const core = ink.map((g) => decodeBig(g)).join('');
    if (lead) out = out.replace(/\s+$/, '');
    if (!ink.length) out += lead.trim() + trail;
    // The dot before an entry of a list
    else if (core.trim() === '•' && !/\S$/.test(out)) out += `${lead}•${trail}`;
    else if (/^[\d.,%\s()[\]+\-–−/:]*$/.test(core) && ink.every((g) => g.size > l.size * 0.88)) out += lead + plain.trim().replace(/^[,.;:]+/, '').replace(/[,.;:]+$/, '').trim() + trail;
    else if (ink[0].size < l.size * 0.88 && /^\+$/.test(core.trim()) && /\p{Lu}{2,}$/u.test(out)) out += core.trim(); // citation keys such as "RWC+19"
    else {
      // "d" set in the text font right before its subscript is part of the formula
      let word = '';
      if (!p.space && ink[0].size < l.size * 0.88) {
        word = out.match(/[\p{L}\d]+$/u)?.[0] ?? '';
        out = out.slice(0, out.length - word.length);
      }
      const tex = layoutTex(ink, bars, { size: l.size, y: l.y });
      const base = word ? (word.length > 1 ? `\\text{${word}}` : word) : '';
      if (tex === null) {
        // The layout can't be read safely: keep the characters, as plain text where KaTeX has no text form for them
        const chars = core.replace(/[\\{}$_^%#&\u0000-\u001f\ue100]/g, ' ').trim();
        out += /[∑∏∫∬∭√⋃⋂⨁⨂≠∉≔\u0300-\u036f\u2110-\u2133\u{1d400}-\u{1d7ff}]/u.test(chars) ? `${lead}${word}${chars}${trail}` : `${lead}$${base}\\text{${chars}}$${trail}`;
      } else out += `${lead}$${base}${base ? tex.replace(/^\{\}/, '') : tex}$${trail}`;
    }
  }
  // "<S>" is an average
  return tidy(joinAccents(out).replace(/\$<\$\s*(\p{L}{1,3})\s*\$>\$/gu, '$\\langle $1\\rangle$'));
}

/** A letter with an accent above it that the PDF stores before the letter: "ˆ", "G" */
function carriesAccent(it: PdfTextItem, accent: PdfTextItem | undefined): boolean {
  if (!accent || !ACCENT_CHAR.test(decodeBig(accent).trim()) || it.str.trim().length !== 1 || !/\p{L}/u.test(it.str)) return false;
  const middle = accent.x + accent.width / 2;
  return middle > it.x - 1.2 && middle < it.x + it.width + 1.2;
}

/** Sets a letter under an accent apart from the words it is stored with: "˜", "n over time" */
function apart(items: PdfTextItem[]): PdfTextItem[] {
  return items.flatMap((it, i) => {
    const accent = items.slice(0, i).reverse().find((x) => x.str.trim());
    const [, letter, rest] = it.str.match(/^(\p{L})([\s,.;:()=<>−+-].*)$/u) ?? [];
    if (!letter || !accent) return [it];
    const width = it.width / Math.max(2, it.str.length);
    const first = { ...it, str: letter, width };
    return carriesAccent(first, accent) ? [first, { ...it, str: rest, x: it.x + width, width: it.width - width }] : [it];
  });
}

function previousInk(items: PdfTextItem[], i: number): PdfTextItem | undefined {
  for (let j = i - 1; j >= 0; j--) if (items[j].str.trim()) return items[j];
  return undefined;
}

function isRaisedDigit(items: PdfTextItem[], after: number, l: Line): boolean {
  const it = nextInk(items, after);
  return it !== undefined && it.size < l.size * 0.88 && it.y > l.y && /^\d/.test(it.str.trim());
}

function nextInk(items: PdfTextItem[], i: number): PdfTextItem | undefined {
  return items.slice(i + 1).find((x) => x.str.trim());
}

/** "α and β": two formulas, not one, when a wide space and no operator joins them. */
function separatePhrase(sofar: PdfTextItem[], it: PdfTextItem): boolean {
  const last = sofar[sofar.length - 1];
  return it.x - (last.x + last.width) > it.size * 1.1;
}

/** Digits, brackets, commas and roman function names inside a formula. */
function continuesMath(it: PdfTextItem, items: PdfTextItem[], i: number, size: number): boolean {
  const s = it.str.trim();
  if (ROMAN_MATH_FONT.test(it.font) && !/\p{L}{3,}\s+\p{L}{2,}/u.test(s)) return true;
  if (/^[\d.()[\],;:+\-–/'!|]+$/.test(s)) {
    // Closing punctuation belongs to the sentence unless more mathematics follows
    const next = nextInk(items, i);
    return Boolean(next && next.x - (it.x + it.width) < size * 0.9 && isMathItem(next)) || (/^[\d)\]]+$/.test(s) && /[([\d]/.test(s));
  }
  return false;
}

/** "(x" or "2x": a digit or bracket glued to the formula that follows. */
function opensMath(it: PdfTextItem, items: PdfTextItem[], i: number): boolean {
  if (ROMAN_MATH_FONT.test(it.font) && !/\p{L}{4,}/u.test(it.str)) {
    const next = nextInk(items, i);
    return MATH_CHAR.test(it.str) || Boolean(next && isMathItem(next) && next.x - (it.x + it.width) < it.size * 0.5);
  }
  return false;
}

/** TeX for a displayed equation, or null when its layout can't be read with confidence. */
export function displayTex(l: Line, squareNumber: PdfTextItem[] = []): string | null {
  const parts = l.parts ?? [l];
  const items = parts.flatMap((p) => p.items).filter((it) => it.str.trim() || /[\u0000-\u001f]/.test(it.str));
  // The number at the right edge is a label, not mathematics
  const right = [...items].sort((a, b) => b.x - a.x);
  let number = squareNumber;
  const NUMBER = /^\((?:[A-Z]\.?)?\d+(?:\.\d+)*[a-z]?\)$/;
  // One that is printed lower can begin left of the equation's end
  const lower = items.filter((it) => NUMBER.test(it.str.trim()) && items.every((o) => o === it || (o.x + o.width < it.x + it.width + 1 && o.y > it.y + 1)));
  if (lower.length) number = lower;
  for (let n = 1; n <= Math.min(5, right.length); n++) {
    const tail = right.slice(0, n).sort((a, b) => a.x - b.x);
    if (NUMBER.test(tail.map((t) => t.str.trim()).join(''))) number = tail;
  }
  const rest = items.filter((it) => !number.includes(it));
  if (rest.length < 2) return null;
  const tex = layoutTex(rest, barsNear(l));
  return tex && tex.length > 3 ? tex.replace(/(?:\\quad\s*)+$/, '').replace(/\s*[,.]\s*$/, '') : null;
}
