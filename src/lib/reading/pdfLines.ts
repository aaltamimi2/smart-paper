import { joinAccents } from './accents.ts';
import type { Box } from './blocks.ts';
import { ACCENT_CHAR, BIG_FONT, decodeBig, MATH_FONT } from './mathLayout.ts';

export interface PdfTextItem {
  str: string;
  /** Left edge and baseline in PDF points, y pointing up */
  x: number;
  y: number;
  width: number;
  size: number;
  /** The PDF's own font name, e.g. "CMMI10" or "NimbusRomNo9L-Medi" */
  font: string;
  rotated?: boolean;
  /** Rotated text that runs down the page, as the name of an axis on the right often does */
  isDown?: boolean;
  /** The drawing it is in */
  form?: number;
  /** The page's own item, of which this is a copy set into its line */
  drawn?: PdfTextItem;
}

/** The box of a drawn shape or image, y pointing up */
export interface PdfGraphic {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  image: boolean;
}

export interface PdfPageText {
  pageNumber: number;
  width: number;
  height: number;
  items: PdfTextItem[];
  graphics: PdfGraphic[];
}

export type Role = 'body' | 'heading' | 'caption' | 'equation' | 'float' | 'footnote' | 'header' | 'margin' | 'front' | 'toc' | 'references';

/** Text set on one baseline without a large horizontal jump, scripts included. */
export interface Line {
  items: PdfTextItem[];
  page: number;
  x0: number;
  x1: number;
  /** Baseline and extent, y pointing up */
  y: number;
  top: number;
  bottom: number;
  size: number;
  text: string;
  col: number; // 0 = whole width, 1 = left, 2 = right
  role: Role;
  bold: boolean;
  /** The font of most of its characters */
  font: string;
  /** Set in another typeface than the running text */
  styled?: boolean;
  /** An abstract without a title starts here */
  opensAbstract?: boolean;
  /** Small print at the foot of the first page, which still tells where a column runs */
  isNotice?: boolean;
  /** A section title cut off the paragraph that follows it on the same line */
  runIn?: boolean;
  /** Text in a frame of its own, beside or between the columns */
  inBox?: 'beside' | 'across';
  /** The word on the left of a list of symbols and what they mean */
  term?: boolean;
  /** Share of characters set in mathematics */
  math: number;
  /** Ordinary words of three letters or more */
  words: number;
  float?: Float;
  sheet: PdfPageText;
  /** The separate pieces of a displayed equation */
  parts?: Line[];
}

export interface Float {
  kind: 'figure' | 'table';
  label: string;
  page: number;
  caption: Line[];
  lines: Line[];
  col: number;
  box?: Box;
  /** The drawing sits above its caption */
  up?: boolean;
  /** The caption stands beside the figure */
  beside?: boolean;
}

export const BOLD_FONT = /bold|medi\b|-medi|black|heavy|demi|CMBX|-B$|semibold|smbd|\.B$|SFBX|\bBd\b/i;
export const MATH_CHAR = /[\ue100=<>≤≥≈≠≡⋠⪯∼≃∝∈∉⊂⊆∪∩∑∏∫√∂∇∞±×·⋅∗∘⊙⊗⊕→←↦⇒⇔∀∃‖∥⟨⟩α-ωΑ-Ωϵϕϑ𝐀-𝟿ℝℒℓ−+]/u;
export const EQ_NUMBER = /\(\s*(?:[A-Z]\.?)?\d+(?:\.\d+)*[a-z]?\s*\)\s*$/;
export const NUMBERED_HEADING = /^(?!I\s)(?:\d+(?:\.\d+)*\.?|[A-Z](?:\.\d+)+\.?|[A-Z]\.?|[IVX]+\.|S\d+(?:\.\d+)*\.?)\s+\S/;
export const NAMED_HEADING = /^(abstract|summary|introduction|background|related works?|preliminaries|methods?|materials and methods|(?:computational|experimental) (?:methods?|details|section|procedures?)|methodology|approach|experiments?|results(?: and discussion)?|discussion|conclusions?|conclusions? and future work|limitations|references|bibliography|literature cited|acknowledge?ments?|author contributions?|competing interests?|conflicts? of interest|data availability|code availability|funding|supplementary (?:material|information)|appendix|appendices|contents|table of contents|checklist|broader impacts?|ethics statement|reproducibility statement)\s*:?\.?$/i;
export const REFERENCES = /^(?:(?:\d+|[IVX]+|[A-Z])\.?\s+|\d+\.?|[IVX]+\.)?(?:references(?: cited| and notes)?|notes and references|bibliography|literature cited)\s*[:.]?$/i;
export const AFFILIATION = /universit|institut|department|laborator|\bschool\b|college|faculty|\bresearch\b|hospital|\bcent(?:er|re)s?\b|academy|corresponding author|\binc\b|\bltd\b|e-?mail|@/i;
export const BACK_MATTER = /^(?:(?:\d+|[A-Z])\.?\s*)?(acknowledge?ments?|declaration of (?:conflicts? of )?(?:competing )?interests?|additional information|author contributions?|competing interests?|conflicts? of interest|funding|checklist|neurips paper checklist|associated content|author information|supporting information|data availability)\b/i;

export const median = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] : 0);
/** Ordinary words in small letters, which names and addresses hardly have */
export const plainWords = (s: string) => (s.match(/(?<![\p{L}\d])\p{Ll}{3,}(?![\p{L}])/gu) || []).length;
/** The value that most of the text has; of two as common, the one that comes first */
export function mostOf<T, K>(all: T[], valueOf: (it: T) => K, weight: (it: T) => number): K | undefined {
  const count = new Map<K, number>();
  for (const it of all) count.set(valueOf(it), (count.get(valueOf(it)) ?? 0) + weight(it));
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
}
export const isSentenceEnd = (s: string) => /[.!?:]\^?[\d,–-]*["”’)\]]*\^?[\d,–-]*\s*$/.test(s);

export function isMathItem(it: PdfTextItem): boolean {
  return MATH_FONT.test(it.font) || ACCENT_CHAR.test(it.str.trim()) || (it.str.trim().length <= 3 && MATH_CHAR.test(it.str));
}

/** TeX's wide hats and tildes, which are written before the letter that stands under them */
const isWideAccent = (it: PdfTextItem) => BIG_FONT.test(it.font) && ACCENT_CHAR.test(decodeBig(it).trim());
/** An accent of its own comes before its letter, stands over the middle of it and can reach past it */
const isOverNext = (it: PdfTextItem) => ACCENT_CHAR.test(it.str.trim());

/**
 * Joins items into lines. PDF text arrives in the order it was drawn, so an item continues the
 * line when it starts about where the previous one ended. That keeps sub- and superscripts,
 * roots and small fractions with their line, and never joins two columns.
 */
export function buildLines(page: PdfPageText): Line[] {
  const runs: PdfTextItem[][] = [];
  const squares: PdfTextItem[] = [];
  /** The size of lines with fractions in them, which can hold more small signs than letters */
  const sizes = new Map<PdfTextItem[], number>();
  let cur: PdfTextItem[] = [];
  let base: { y: number; size: number; end: number } | null = null;
  /** Where the last full-size glyph ended; small ones never start left of it */
  let mainEnd = -Infinity;
  const close = () => {
    if (cur.some((c) => c.str.trim())) runs.push(cur);
    cur = [];
    base = null;
  };
  const margin = marginNumbers(page);
  const fractions = page.graphics.filter((g) => !g.image && g.y1 - g.y0 < 1.6 && g.x1 - g.x0 > 4 && g.x1 - g.x0 < 120);
  const initials = dropCaps(page);
  for (const drawn of page.items) {
    const it = initials.get(drawn) ?? drawn;
    if (margin.has(it)) {
      close();
      continue;
    }
    // The square before a section title is an ornament, and often far larger than the title
    if (/^[■◼]$/.test(it.str.trim())) {
      close();
      squares.push(it);
      continue;
    }
    if (it.rotated || (!it.str.trim() && it.width === 0)) continue;
    if (!cur.length && !it.str.trim()) continue;
    // Table cells are set apart by one very wide space
    if (!it.str.trim() && it.width > it.size * 1.25) {
      close();
      continue;
    }
    if (base && cur.length) {
      const gap = it.x - base.end;
      const dy = Math.abs(it.y - base.y);
      const ref = Math.max(base.size, it.size);
      const { end, y: level } = base;
      // Large operators and brackets hang from a point well above the line
      const tall = (BIG_FONT.test(it.font) || /^√/.test(it.str)) && it.y > base.y - ref && it.y < base.y + ref * 2.6 && gap > -ref * 1.5 && gap < ref * 1.6;
      if (tall) {
        cur.push(it);
        base.end = Math.max(base.end, isWideAccent(it) ? it.x : it.x + it.width);
        mainEnd = isWideAccent(it) ? it.x : it.x + it.width;
        continue;
      }
      const small = it.size < base.size * 0.88;
      const sameLine = dy < ref * 0.35 && gap > -ref * 0.6 && gap < ref * 1.6;
      // A subscript's own subscript can arrive back to front: "K" before "303"
      const after = page.items[page.items.indexOf(drawn) + 1];
      const filled = small && gap > 0 && gap < ref * 1.5 && after?.str.trim() && after.size === it.size && after.x > base.end - 2 && after.x + after.width < it.x + 1;
      // A short numerator over the middle of its bar, which begins right behind the line so far
      const overBar = it.size < base.size * 0.95 && gap > -1 && it.y > base.y && fractions.some((b) => b.x0 - end < ref * 0.7 && b.x0 > end - 2 && it.x > b.x0 - 1 && it.x + it.width < b.x1 + 1 && b.y0 < it.y && b.y0 > level);
      // Some manuscripts set a power hardly smaller than its letter
      const isPower = it.size < base.size * 0.95 && it.y > base.y && dy < ref * 0.6 && Math.abs(gap) < ref * 0.12 && /^(?:\d{1,2})?$/.test(it.str.trim());
      const script = (small && dy < ref * 0.95 && gap > -ref * 1.3 && (gap < ref * 0.7 || filled)) || (overBar && dy < ref * 0.95) || isPower;
      const stacked = (small || (sizes.has(cur) && it.size < base.size * 0.95)) && dy < ref * 0.95 && it.x > mainEnd - 1.5 && gap < 0;
      if (it.size > base.size * 0.88 && it.str.trim()) mainEnd = -Infinity;
      if (sameLine || script || stacked) {
        cur.push(it);
        if (overBar) sizes.set(cur, Math.max(...cur.filter((o) => /[\p{L}\p{N}]/u.test(o.str) && !BIG_FONT.test(o.font)).map((o) => o.size)));
        base.end = Math.max(base.end, isOverNext(it) ? it.x : it.x + it.width);
        if (!small && !overBar && it.str.trim()) mainEnd = it.x + it.width;
        else if (mainEnd === -Infinity) mainEnd = it.x;
        if (sameLine && it.str.trim() && !isOverNext(it) && it.size >= base.size * 0.95) {
          base.y = it.y;
          base.size = Math.max(base.size, it.size);
        } else if (it.size > base.size * 1.12 && it.str.trim()) base = { y: it.y, size: it.size, end: base.end };
        continue;
      }
      // A line that opened with a script ("4" of a footnote) settles on the text that follows
      const opening = cur.length <= 2 || cur.every((c) => c.size < it.size * 0.88 || BIG_FONT.test(c.font));
      if (opening && (it.size > base.size * 1.12 || BIG_FONT.test(cur[cur.length - 1].font)) && dy < it.size * (BIG_FONT.test(cur[0].font) ? 2.6 : 0.95) && gap > -2 && gap < it.size * 1.3) {
        cur.push(it);
        base = { y: it.y, size: it.size, end: it.x + it.width };
        continue;
      }
    }
    close();
    cur = [it];
    base = { y: it.y, size: it.size, end: isWideAccent(it) || isOverNext(it) ? it.x : it.x + it.width };
    mainEnd = it.x + (it.str.trim() && !isWideAccent(it) ? it.width : 0);
  }
  close();
  const lines = runs.map((r) => makeLine(r, page, sizes.get(r)));
  for (const it of margin) lines.push(Object.assign(makeLine([it], page), { role: 'header' as Role }));
  for (const q of squares) {
    const title = lines.find((l) => l.x0 > q.x && l.x0 - q.x < 30 && Math.abs(l.y - q.y) < l.size);
    if (title) Object.assign(title, { items: [q, ...title.items], x0: q.x });
    else lines.push(makeLine([q], page));
  }
  // The lines beside a large first letter start where it does
  for (const [cap, letter] of initials) {
    for (const l of lines) if (l.y < letter.y - 1 && l.y > cap.y - letter.size * 0.4 && l.x0 > cap.x + cap.width - 1 && l.x0 < cap.x + cap.width + letter.size * 1.2 && Math.abs(l.size - letter.size) < 0.6) l.x0 = cap.x;
  }
  return lines;
}

/** The large first letter of a text, two or more lines high: each as a letter of the line at its top, to which it belongs. */
function dropCaps(page: PdfPageText): Map<PdfTextItem, PdfTextItem> {
  const out = new Map<PdfTextItem, PdfTextItem>();
  page.items.forEach((cap, i) => {
    if (cap.rotated || !/^\p{Lu}$/u.test(cap.str.trim())) return;
    const next = page.items.slice(i + 1).find((it) => it.str.trim());
    if (!next || !/^\p{L}/u.test(next.str) || cap.size < next.size * 2.2) return;
    const right = cap.x + cap.width;
    const isBeside = (it: PdfTextItem) => !it.rotated && Math.abs(it.size - next.size) < 0.6 && it.x > right - 1 && it.x < right + next.size * 1.2;
    const isAtTop = Math.abs(cap.y + cap.size * 0.7 - next.y - next.size * 0.7) < next.size * 0.8;
    if (isAtTop && isBeside(next) && page.items.some((it) => isBeside(it) && it.y < next.y - next.size * 0.8 && it.y > cap.y - next.size * 0.4)) {
      // Only "A" is often a word of its own
      out.set(cap, { ...cap, y: next.y, size: next.size, font: next.font, width: cap.str.trim() === 'A' ? cap.width : next.x - cap.x, drawn: cap });
    };
  });
  return out;
}

/** Manuscripts number their lines down the left margin. */
function marginNumbers(page: PdfPageText): Set<PdfTextItem> {
  const numbers = page.items.filter((it) => /^\s*\d{1,4}\s*$/.test(it.str) && !it.rotated && it.x < page.width * 0.15);
  if (numbers.length < 8) return new Set();
  const left = Math.min(...page.items.filter((it) => /\p{L}{2}/u.test(it.str) && !it.rotated).map((it) => it.x));
  const out = numbers.filter((it) => it.x + it.width < left + 1).sort((a, b) => b.y - a.y);
  // Physical Review raises the numbers of its references, a little above their first line
  const isRaised = (n: PdfTextItem) => page.items.some((it) => it.size > n.size * 1.1 && it.x > n.x && it.x < n.x + n.width + it.size && n.y - it.y > 1 && n.y - it.y < it.size);
  if (out.filter(isRaised).length > out.length / 2) return new Set();
  const rising = out.filter((it, i) => i > 0 && Number(it.str) > Number(out[i - 1].str)).length;
  return new Set(out.length >= 8 && rising >= out.length - 2 ? out : []);
}

export function makeLine(raw: PdfTextItem[], sheet: PdfPageText, known?: number): Line {
  const items = [...raw];
  while (items.length && !items[0].str.trim()) items.shift();
  while (items.length && !items[items.length - 1].str.trim()) items.pop();
  const chars = (it: PdfTextItem) => it.str.trim().length;
  // Of two sizes as common, the larger
  const common = mostOf([...items].sort((a, b) => b.size - a.size), (it) => Math.round(it.size * 2) / 2, chars) || 10;
  const size = known && common < known * 0.8 ? Math.round(known * 2) / 2 : common;
  const level = items.filter((it) => it.size > size * 0.9 && it.str.trim() && !BIG_FONT.test(it.font) && !/^√/.test(it.str));
  const main = level.length ? level : items;
  const y = mostOf(main, (it) => it.y, chars)!;
  const total = items.reduce((n, it) => n + chars(it), 0) || 1;
  // Some journals set a square before each section title
  const plain = plainText(items, size).replace(/^[■◼]\s*/, '');
  // Letterspaced titles: "A B S T R A C T"
  const text = /^(?:\p{Lu}\s+){5,}\p{Lu}$/u.test(plain) ? plain.replace(/\s+/g, '') : plain;
  const wordy = items.filter((it) => !MATH_FONT.test(it.font) && it.size > size * 0.88).map((it) => it.str).join('');
  // Small capitals: "1 INTRODUCTION" with full-size initials is as large as its initials
  const largest = Math.max(...items.filter((it) => it.str.trim()).map((it) => it.size));
  const smallCaps = largest > size * 1.12 && largest < size * 1.45 && /\p{Lu}{3}/u.test(text) && !/\p{Ll}/u.test(text) && !items.some(isMathItem);
  return {
    items,
    sheet,
    page: sheet.pageNumber,
    x0: Math.min(...items.map((i) => i.x)),
    x1: Math.max(...items.map((i) => i.x + i.width)),
    y,
    top: Math.max(...items.map((i) => i.y + (BIG_FONT.test(i.font) ? 0 : i.size * 0.75))),
    bottom: Math.min(...items.map((i) => i.y - i.size * (BIG_FONT.test(i.font) ? 1.2 : 0.22))),
    size: smallCaps ? largest : size,
    text,
    col: 0,
    role: 'body',
    font: mostOf(items, (it) => it.font, chars) ?? '',
    bold: smallCaps || items.filter((it) => BOLD_FONT.test(it.font)).reduce((n, it) => n + chars(it), 0) / total > 0.7,
    math: items.filter(isMathItem).reduce((n, it) => n + chars(it), 0) / total,
    words: (wordy.match(/(?<![\p{L}(])\p{Ll}{3,}(?![\p{L}(])|\b\p{Lu}\p{Ll}{2,}(?=[\s,.])/gu) || []).length,
  };
}

/** Joins items with the spaces their positions imply. */
export function plainText(items: PdfTextItem[], size: number): string {
  let out = '';
  let end: number | null = null;
  for (const it of items) {
    const s = decodeBig(it);
    if (end !== null && it.x - end > size * 0.16 && !/\s$/.test(out) && !/^\s/.test(s)) out += ' ';
    out += s;
    end = it.x + it.width;
  }
  return joinAccents(out.replace(/\s+/g, ' ').trim());
}

export function startsWithMark(l: Line): boolean {
  const first = l.items[0];
  const mark = first.str.trim();
  // Addresses are lettered in some journals: "a", raised, and then the institution
  if (/^[a-z]$/.test(mark) && l.items.length > 1 && AFFILIATION.test(l.text) && (first.size < l.size * 0.88 || first.y > l.y + 1)) return true;
  return /^[∗*†‡§¶‖]/.test(l.text) || (/^\d{1,2}$/.test(mark) && first.size < l.size * 0.88) || /^\d{1,2}(?=https?:|[A-Z])/.test(l.text);
}

export type Rect = { x0: number; y0: number; x1: number; y1: number; rules?: number };

export const union = (a: Rect, b: Rect): Rect => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), rules: (a.rules || 0) + (b.rules || 0) });
export const extent = (ls: Line[]): Rect => ({ x0: Math.min(...ls.map((l) => l.x0)), x1: Math.max(...ls.map((l) => l.x1)), y0: Math.min(...ls.map((l) => l.bottom)), y1: Math.max(...ls.map((l) => l.top)) });

export function toBox(page: { width: number; height: number }, x0: number, top: number, x1: number, bottom: number): Box {
  const l = Math.max(0, x0 / page.width);
  const t = Math.max(0, 1 - top / page.height);
  return [l, t, Math.min(1, x1 / page.width) - l, Math.min(1, 1 - bottom / page.height) - t];
}
