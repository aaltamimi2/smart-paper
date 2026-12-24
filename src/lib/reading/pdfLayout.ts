import type { Box, ReadingBlock, ReadingDocument } from './blocks.ts';
import { readPdfTable } from './pdfTable.ts';
import { allAtOnce, type Steps } from './steps.ts';
import { ACCENT_CHAR, BIG_FONT, MATH_FONT, ROMAN_MATH_FONT, decodeBig, layoutTex, type Bar } from './mathLayout.ts';

/**
 * Rebuilds the reading order of a PDF from its positioned text.
 *
 * The central rule: every piece of text on a page gets exactly one role. It is read (heading,
 * prose, caption, footnote), shown as a picture (equation, figure, table), or left out for a
 * named reason (page number, running header, references). The audit at the end counts them all.
 */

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

type Role = 'body' | 'heading' | 'caption' | 'equation' | 'float' | 'footnote' | 'header' | 'margin' | 'front' | 'toc' | 'references';

/** Text set on one baseline without a large horizontal jump, scripts included. */
interface Line {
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

interface Float {
  kind: 'figure' | 'table';
  label: string;
  page: number;
  caption: Line[];
  lines: Line[];
  col: number;
  box?: Box;
  /** The drawing sits above its caption */
  up?: boolean;
}

const BOLD_FONT = /bold|medi\b|-medi|black|heavy|demi|CMBX|-B$|semibold|smbd|\.B$|SFBX|\bBd\b/i;
const MATH_CHAR = /[\ue100=<>≤≥≈≠≡∼≃∝∈∉⊂⊆∪∩∑∏∫√∂∇∞±×·⋅∗∘⊙⊗⊕→←↦⇒⇔∀∃‖∥⟨⟩α-ωΑ-Ωϵϕϑ𝐀-𝟿ℝℒℓ−+]/u;
const CAPTION = /^(Figure|Fig\.|FIGURE|FIG\.|Table|TABLE|Tab\.|Algorithm|Scheme|Chart|Listing|Extended Data Fig\.?|(?:Supplementary|Supporting|SI|ESI) (?:Figure|Fig\.|Table))\s*((?:S|[A-Z]\.?)?\d+(?:\.\d+)*[a-zA-Z]?|[IVXL]+)\s*([:.|–—)]|\s|$)/;
const EQ_NUMBER = /\(\s*(?:[A-Z]\.?)?\d+(?:\.\d+)*[a-z]?\s*\)\s*$/;
const NUMBERED_HEADING = /^(?!I\s)(?:\d+(?:\.\d+)*\.?|[A-Z](?:\.\d+)+\.?|[A-Z]\.?|[IVX]+\.|S\d+(?:\.\d+)*\.?)\s+\S/;
const NAMED_HEADING = /^(abstract|summary|introduction|background|related works?|preliminaries|methods?|materials and methods|(?:computational|experimental) (?:methods?|details|section|procedures?)|methodology|approach|experiments?|results(?: and discussion)?|discussion|conclusions?|conclusions? and future work|limitations|references|bibliography|literature cited|acknowledge?ments?|author contributions?|competing interests?|conflicts? of interest|data availability|code availability|funding|supplementary (?:material|information)|appendix|appendices|contents|table of contents|checklist|broader impacts?|ethics statement|reproducibility statement)\s*:?\.?$/i;
const REFERENCES = /^(?:\d+\.?\s*|[IVX]+\.\s*)?(references|bibliography|literature cited|references and notes)\s*:?$/i;
const AFFILIATION = /universit|institut|department|laborator|\bschool\b|college|faculty|\bresearch\b|hospital|\bcent(?:er|re)s?\b|academy|corresponding author|\binc\b|\bltd\b|e-?mail|@/i;
const BACK_MATTER = /^(?:(?:\d+|[A-Z])\.?\s*)?(acknowledge?ments?|declaration of (?:conflicts? of )?(?:competing )?interests?|additional information|author contributions?|competing interests?|conflicts? of interest|funding|checklist|neurips paper checklist|associated content|author information|supporting information|data availability(?: statement)?)\b/i;

const median = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] : 0);
/** Ordinary words in small letters, which names and addresses hardly have */
const plainWords = (s: string) => (s.match(/(?<![\p{L}\d])\p{Ll}{3,}(?![\p{L}])/gu) || []).length;
const countWords = (s: string) => (s.match(/\S+/g) || []).length;

function isMathItem(it: PdfTextItem): boolean {
  return MATH_FONT.test(it.font) || ACCENT_CHAR.test(it.str.trim()) || (it.str.trim().length <= 3 && MATH_CHAR.test(it.str));
}

/* ------------------------------------------------------------------ lines */

/**
 * Joins items into lines. PDF text arrives in the order it was drawn, so an item continues the
 * line when it starts about where the previous one ended. That keeps sub- and superscripts,
 * roots and small fractions with their line, and never joins two columns.
 */
function buildLines(page: PdfPageText): Line[] {
  const runs: PdfTextItem[][] = [];
  const squares: PdfTextItem[] = [];
  let cur: PdfTextItem[] = [];
  let base: { y: number; size: number; end: number } | null = null;
  /** Where the last full-size glyph ended; small ones never start left of it */
  let mainEnd = -Infinity;
  const margin = marginNumbers(page);
  for (const it of page.items) {
    if (margin.has(it)) {
      if (cur.some((c) => c.str.trim())) runs.push(cur);
      cur = [];
      base = null;
      continue;
    }
    // The square before a section title is an ornament, and often far larger than the title
    if (/^[■◼]$/.test(it.str.trim())) {
      if (cur.some((c) => c.str.trim())) runs.push(cur);
      cur = [];
      base = null;
      squares.push(it);
      continue;
    }
    if (it.rotated || (!it.str.trim() && it.width === 0)) continue;
    if (!cur.length && !it.str.trim()) continue;
    // Table cells are set apart by one very wide space
    if (!it.str.trim() && it.width > it.size * 1.25) {
      if (cur.some((c) => c.str.trim())) runs.push(cur);
      cur = [];
      base = null;
      continue;
    }
    if (base && cur.length) {
      const gap = it.x - base.end;
      const dy = Math.abs(it.y - base.y);
      const ref = Math.max(base.size, it.size);
      // Large operators and brackets hang from a point well above the line
      const tall = (BIG_FONT.test(it.font) || /^√/.test(it.str)) && it.y > base.y - ref && it.y < base.y + ref * 2.6 && gap > -ref * 1.5 && gap < ref * 1.6;
      if (tall) {
        cur.push(it);
        base.end = Math.max(base.end, it.x + it.width);
        mainEnd = it.x + it.width;
        continue;
      }
      const small = it.size < base.size * 0.88;
      const sameLine = dy < ref * 0.35 && gap > -ref * 0.6 && gap < ref * 1.6;
      // A subscript's own subscript can arrive back to front: "K" before "303"
      const after = page.items[page.items.indexOf(it) + 1];
      const filled = small && gap > 0 && gap < ref * 1.5 && after?.str.trim() && after.size === it.size && after.x > base.end - 2 && after.x + after.width < it.x + 1;
      const script = small && dy < ref * 0.95 && gap > -ref * 1.3 && (gap < ref * 0.7 || filled);
      const stacked = small && dy < ref * 0.95 && it.x > mainEnd - 1.5 && gap < 0;
      if (it.size > base.size * 0.88 && it.str.trim()) mainEnd = -Infinity;
      if (sameLine || script || stacked) {
        cur.push(it);
        base.end = Math.max(base.end, it.x + it.width);
        if (!small && it.str.trim()) mainEnd = it.x + it.width;
        else if (mainEnd === -Infinity) mainEnd = it.x;
        if (sameLine && it.str.trim() && it.size >= base.size * 0.95) {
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
    if (cur.some((c) => c.str.trim())) runs.push(cur);
    cur = [it];
    base = { y: it.y, size: it.size, end: it.x + it.width };
    mainEnd = it.x + (it.str.trim() ? it.width : 0);
  }
  if (cur.some((c) => c.str.trim())) runs.push(cur);
  const lines = runs.map((r) => makeLine(r, page));
  for (const it of margin) lines.push(Object.assign(makeLine([it], page), { role: 'header' as Role }));
  for (const q of squares) {
    const title = lines.find((l) => l.x0 > q.x && l.x0 - q.x < 30 && Math.abs(l.y - q.y) < l.size);
    if (title) Object.assign(title, { items: [q, ...title.items], x0: q.x });
    else lines.push(makeLine([q], page));
  }
  return lines;
}

/** Manuscripts number their lines down the left margin. */
function marginNumbers(page: PdfPageText): Set<PdfTextItem> {
  const numbers = page.items.filter((it) => /^\s*\d{1,4}\s*$/.test(it.str) && !it.rotated && it.x < page.width * 0.15);
  if (numbers.length < 8) return new Set();
  const left = Math.min(...page.items.filter((it) => /\p{L}{2}/u.test(it.str) && !it.rotated).map((it) => it.x));
  const out = numbers.filter((it) => it.x + it.width < left + 1).sort((a, b) => b.y - a.y);
  const rising = out.filter((it, i) => i > 0 && Number(it.str) > Number(out[i - 1].str)).length;
  return new Set(out.length >= 8 && rising >= out.length - 2 ? out : []);
}

function makeLine(raw: PdfTextItem[], sheet: PdfPageText): Line {
  const items = [...raw];
  while (items.length && !items[0].str.trim()) items.shift();
  while (items.length && !items[items.length - 1].str.trim()) items.pop();
  const chars = (it: PdfTextItem) => it.str.trim().length;
  const bySize = new Map<number, number>();
  for (const it of items) bySize.set(Math.round(it.size * 2) / 2, (bySize.get(Math.round(it.size * 2) / 2) || 0) + chars(it));
  const size = [...bySize].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] || 10;
  const level = items.filter((it) => it.size > size * 0.9 && it.str.trim() && !BIG_FONT.test(it.font) && !/^√/.test(it.str));
  const main = level.length ? level : items;
  const yCount = new Map<number, number>();
  for (const it of main) yCount.set(it.y, (yCount.get(it.y) || 0) + chars(it));
  const y = [...yCount].sort((a, b) => b[1] - a[1])[0]?.[0] ?? items[0].y;
  const total = items.reduce((n, it) => n + chars(it), 0) || 1;
  // Some journals set a square before each section title
  const plain = plainText(items, y, size).replace(/^[■◼]\s*/, '');
  // Letterspaced titles: "A B S T R A C T"
  const text = /^(?:\p{Lu}\s+){5,}\p{Lu}$/u.test(plain) ? plain.replace(/\s+/g, '') : plain;
  const byFont = new Map<string, number>();
  for (const it of items) byFont.set(it.font, (byFont.get(it.font) || 0) + chars(it));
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
    font: [...byFont].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '',
    bold: smallCaps || items.filter((it) => BOLD_FONT.test(it.font)).reduce((n, it) => n + chars(it), 0) / total > 0.7,
    math: items.filter(isMathItem).reduce((n, it) => n + chars(it), 0) / total,
    words: (wordy.match(/(?<![\p{L}(])\p{Ll}{3,}(?![\p{L}(])|\b\p{Lu}\p{Ll}{2,}(?=[\s,.])/gu) || []).length,
  };
}

/** Joins items with the spaces their positions imply. */
function plainText(items: PdfTextItem[], _y: number, size: number): string {
  let out = '';
  let end: number | null = null;
  for (const it of items) {
    const s = decodeBig(it);
    if (end !== null && it.x - end > size * 0.16 && !/\s$/.test(out) && !/^\s/.test(s)) out += ' ';
    out += s;
    end = it.x + it.width;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/* ---------------------------------------------------------------- columns */

interface Column {
  x0: number;
  x1: number;
}

/** Decides one or two columns from whole lines of prose, not from loose fragments. */
function findColumns(lines: Line[], page: PdfPageText, bodySize: number, prior: number | null): number {
  const mid = page.width / 2;
  let crossing = 0;
  let left = 0;
  let right = 0;
  for (const l of lines) {
    if (Math.abs(l.size - bodySize) > bodySize * 0.25 || l.words < 3) continue;
    const n = l.text.length;
    if (l.x0 < mid - 12 && l.x1 > mid + 12) crossing += n;
    else if (l.x1 <= mid + 12) left += n;
    else right += n;
  }
  const split = left + right;
  // The two columns of a first page can be short, below a long abstract
  const facing = lines.filter((l) => l.words >= 3 && l.x1 <= mid + 12 && lines.some((o) => o.words >= 3 && o.x0 >= mid - 12 && Math.abs(o.y - l.y) < l.size * 0.85)).length;
  if (prior === 2 && facing >= 4) return 2;
  if (crossing + split < 300 && prior) return prior;
  return split > crossing && left > 150 && right > 150 ? 2 : prior === 2 && split > crossing ? 2 : 1;
}

/* ------------------------------------------------------------------- main */

/** Every line with the role it was given, for tests and debugging. */
export function debugRoles(pages: PdfPageText[]): Line[] {
  return allAtOnce(analyse(pages)).ordered.flat();
}

export const readPdfLayout = (pages: PdfPageText[]): ReadingDocument => allAtOnce(pdfLayoutSteps(pages));

export function* pdfLayoutSteps(pages: PdfPageText[]): Steps<ReadingDocument> {
  const { pageLines, ordered, floats, pageColumns, bodySize, title, authors } = yield* analyse(pages);
  const vocabulary = buildVocabulary(pageLines.flat());
  yield;
  const blocks = yield* toBlocks(ordered, floats, pages, pageColumns, bodySize, vocabulary);
  for (const b of blocks) {
    if (b.kind !== 'table') continue;
    b.cells = cellsOf(b, pages);
    yield;
  }
  return { title, authors, blocks, references: readReferences(ordered, vocabulary), audit: audit(pages, pageLines, ordered) };
}

function cellsOf(table: ReadingBlock, pages: PdfPageText[]): ReadingBlock['cells'] {
  const page = pages.find((p) => p.pageNumber === table.page);
  return (page && table.box && readPdfTable(page, table.box, (items) => lineText(makeLine(items, page)).display)) || null;
}

function* analyse(pages: PdfPageText[]) {
  const pageLines: Line[][] = [];
  for (const page of pages) {
    pageLines.push(buildLines(page));
    yield;
  }
  const all = pageLines.flat();
  const sizes = new Map<number, number>();
  for (const l of all) sizes.set(l.size, (sizes.get(l.size) || 0) + l.text.length * (l.words > 2 ? 1 : 0.1));
  const bodySize = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] || 10;

  const fonts = new Map<string, number>();
  for (const l of all) if (Math.abs(l.size - bodySize) < 0.6 && l.words > 2) fonts.set(l.font, (fonts.get(l.font) || 0) + l.text.length);
  const bodyFont = [...fonts].sort((a, b) => b[1] - a[1])[0]?.[0];
  for (const l of all) l.styled = l.font !== bodyFont && l.math < 0.3;

  markRunningHeaders(pages, pageLines);
  markContentsRuns(pageLines);

  const votes = pages.map((p, i) => findColumns(pageLines[i], p, bodySize, null));
  const two = votes.filter((v) => v === 2).length;
  const prior = two > pages.length / 2 ? 2 : null;

  const floats: Float[] = [];
  const ordered: Line[][] = [];
  const pageColumns: Column[][] = [];
  for (const [i, page] of pages.entries()) {
    const live = pageLines[i].filter((l) => l.role === 'body');
    const cols = findColumns(live, page, bodySize, prior);
    const columns = assignColumns(live, page, cols, bodySize);
    pageColumns.push(columns);
    const leading = lineLeading(live, bodySize);
    floats.push(...findFloats(live, page, columns, bodySize, leading, i === 0 ? null : floats));
    const merged = mergeEquations(live, columns, bodySize, leading);
    markFootnotes(merged, bodySize, columns);
    const inOrder = readingOrder(merged);
    markTerms(inOrder);
    ordered.push(inOrder);
    yield;
  }

  // A paragraph line that begins "Table 1." repeats a label that has its own caption elsewhere
  for (const f of floats.filter((q) => q.label && !q.box)) {
    if (!floats.some((o) => o !== f && o.label === f.label && o.box)) continue;
    [...f.caption, ...f.lines].forEach((l) => (l.role = 'body'));
    floats.splice(floats.indexOf(f), 1);
  }

  const { title, authors: names } = markFrontMatter(ordered[0] || [], bodySize, pages[0]);
  const authors = names.replace(/[\s,;]+$/, '');
  // A cover page of its own: the abstract opens the next page
  if (title && ordered[1]?.find((l) => l.role === 'body')?.text.match(/^(?:abstract|summary)\b/i)) ordered[0].forEach((l) => {
    if (l.role === 'body' || l.role === 'footnote') l.role = 'front';
  });
  markAffiliations(ordered);
  markHeadings(ordered, bodySize, pageColumns);

  return { pageLines, ordered, floats, pageColumns, bodySize, title, authors };
}

/** A list of symbols: short words down the left, each with its meaning at the same distance to the right. */
function markTerms(lines: Line[]): void {
  const rows = lines.flatMap((l) => {
    const meaning = l.role === 'body' && l.text.length <= 18 ? lines.find((o) => o !== l && o.role === 'body' && o.col === l.col && Math.abs(o.y - l.y) < 2 && o.x0 > l.x1 + l.size * 1.2) : undefined;
    return meaning ? [{ l, meaning }] : [];
  });
  for (const r of rows) r.l.term = rows.filter((o) => Math.abs(o.meaning.x0 - r.meaning.x0) < 2 && Math.abs(o.l.x0 - r.l.x0) < 2).length >= 5;
}

/** Finds page numbers and lines that repeat at the same height across pages. */
function markRunningHeaders(pages: PdfPageText[], pageLines: Line[][]): void {
  const key = (l: Line) => `${l.text.replace(/\d+/g, '#').toLowerCase()}@${Math.round(l.y / 4)}`;
  const seen = new Map<string, number>();
  pageLines.forEach((lines) => new Set(lines.map(key)).forEach((k) => seen.set(k, (seen.get(k) || 0) + 1)));
  // The first page often sets the same footer a few points higher or lower
  const repeats = (l: Line) => Math.max(...[-1, 0, 1].map((d) => seen.get(key({ ...l, y: l.y + d * 4 })) || 0));
  pageLines.forEach((lines, i) => {
    const h = pages[i].height;
    const ys = lines.map((l) => l.y);
    const lowest = Math.min(...ys);
    const highest = Math.max(...ys);
    for (const l of lines) {
      // Journal dates: "Received: April 30, 2026"
      if (i === 0 && l.text.length < 60 && /^(?:received|revised|accepted|published(?: online)?|available online)\s*:?\s.*\d{4}\b/i.test(l.text)) l.role = 'header';
      const edge = l.y > h * 0.9 || l.y < h * 0.1;
      if (!edge) continue;
      // ChemRxiv's line at the foot of every page is long, and starts with the paper's address
      if (/chemrxiv/i.test(l.text) && /10\.26434|peer-reviewed|licen[sc]e/i.test(l.text)) l.role = 'header';
      // "0031-9007/16/116(6)/061102(16)" and its publisher, under the last lines of the columns
      if (l.y < h * 0.1 && /^(?:\d{4}-\d{3}[\dX](?:\/|=|\b.*[©(])|published by the (?:american|royal|institute|aip)[\p{L} ]*$)/iu.test(l.text)) l.role = 'header';
      const outermost = l.y <= lowest + 2 || l.y >= highest - 2;
      if (outermost && /^(?:page\s*)?[-–—]?\s*(?:\d{1,4}|[ivxl]{1,6})\s*[-–—]?(?:\s*(?:of|\/)\s*\d+)?$/i.test(l.text)) l.role = 'header';
      else if (repeats(l) >= Math.min(3, Math.max(2, pages.length)) && l.text.length < 160) l.role = 'header';
      else if (/^(arXiv:\d|preprint\b|under review\b|published as\b|copyright\b|©|\d+(?:st|nd|rd|th) conference\b)/i.test(l.text) && (i === 0 || outermost)) l.role = 'header';
      else if (i === 0 && lines.some((o) => /^(?:copyright\b|©)/i.test(o.text) && o.y > l.y && o.y - l.y < l.size * 1.6 && Math.abs(o.size - l.size) < 0.6 && o.x0 < l.x1 && o.x1 > l.x0)) l.role = 'header';
    }
  });
}

function assignColumns(lines: Line[], page: PdfPageText, count: number, bodySize: number): Column[] {
  const prose = lines.filter((l) => l.words >= 3 && Math.abs(l.size - bodySize) < bodySize * 0.25);
  const edge = (v: number[], q: number) => (v.length ? [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * q))] : 0);
  const mid = page.width / 2;
  const span = (ls: Line[], fallback: Column): Column => {
    if (ls.length < 3) return fallback;
    return { x0: edge(ls.map((l) => l.x0), 0.25), x1: edge(ls.map((l) => l.x1), 0.8) };
  };
  if (count === 1) {
    lines.forEach((l) => (l.col = 0));
    const whole = span(prose, { x0: page.width * 0.12, x1: page.width * 0.88 });
    return [whole, whole, whole];
  }
  for (const l of lines) {
    const crosses = l.x0 < mid - 14 && l.x1 > mid + 14;
    l.col = crosses ? 0 : (l.x0 + l.x1) / 2 < mid ? 1 : 2;
  }
  const left = span(prose.filter((l) => l.col === 1), { x0: page.width * 0.08, x1: mid - 10 });
  const right = span(prose.filter((l) => l.col === 2), { x0: mid + 10, x1: page.width * 0.92 });
  return [{ x0: left.x0, x1: right.x1 }, left, right];
}

function lineLeading(lines: Line[], bodySize: number): number {
  const gaps: number[] = [];
  const prose = lines.filter((l) => l.words >= 4 && Math.abs(l.size - bodySize) < 0.6);
  for (let i = 1; i < prose.length; i++) {
    const g = prose[i - 1].y - prose[i].y;
    if (prose[i].col === prose[i - 1].col && g > bodySize * 0.9 && g < bodySize * 2.6) gaps.push(g);
  }
  return median(gaps) || bodySize * 1.2;
}

/** A line of running text: many words, and reaching across most of its column. */
function isProseLine(l: Line, columns: Column[], bodySize: number): boolean {
  const c = columns[l.col];
  const width = c.x1 - c.x0;
  return l.words >= 4 && l.math < 0.5 && l.size > bodySize * 0.92 && l.size < bodySize * 1.08 && l.x1 - l.x0 > width * 0.62 && l.x0 < c.x0 + width * 0.12;
}

function looksLikeHeading(l: Line, columns: Column[], bodySize: number): boolean {
  if (l.text === 'ABSTRACT') return true;
  // Manuscripts centre their section titles
  if (l.bold && NAMED_HEADING.test(l.text) && Math.abs(l.x0 + l.x1 - columns[l.col].x0 - columns[l.col].x1) < bodySize * 3) return true;
  if (l.text.length > 110 || l.math > 0.5) return false;
  const c = columns[l.col];
  if (l.x0 > c.x0 + (c.x1 - c.x0) * 0.45) return false;
  if (NAMED_HEADING.test(l.text) && (l.bold || l.size >= bodySize * 1.05)) return true;
  // "2.1. Molecular dynamics" in italics or a sans serif
  if (l.styled && l.size >= bodySize * 0.95 && l.x0 < c.x0 + bodySize * 2.5 && /^\d{1,2}(?:\.\d{1,2}){1,3}\.?\s+\p{Lu}/u.test(l.text) && !/[.,;:]$/.test(l.text)) return true;
  return (l.bold || l.size > bodySize * 1.12) && NUMBERED_HEADING.test(l.text) && /\p{L}{3}/u.test(l.text) && !/[.,;]$/.test(l.text.replace(/\.$/, ''));
}

/* ----------------------------------------------------------------- floats */

/**
 * Finds figures, tables and algorithms by their captions, then claims the text around each one
 * (axis labels, cells) up to the nearest running text. That text is shown as a picture, not read.
 */
function findFloats(lines: Line[], page: PdfPageText, columns: Column[], bodySize: number, leading: number, earlier: Float[] | null): Float[] {
  const floats: Float[] = [];
  const taken = new Set<Line>();
  const byTop = [...lines].sort((a, b) => b.y - a.y || a.x0 - b.x0);
  const overlapsX = (a: Line, x0: number, x1: number) => a.x1 > x0 + 2 && a.x0 < x1 - 2;

  for (const start of byTop) {
    const m = start.text.match(CAPTION);
    if (!m || taken.has(start)) continue;
    // "Figure 2 shows that …" at the start of a sentence is prose, not a caption
    const isAlgorithm = /^Algorithm/.test(m[1]);
    const punct = /[:.|–—)]/.test(m[3]);
    const rest = start.text.slice(m[0].length).trim();
    // Some journals set the label apart by its typeface alone
    const follows = start.items.slice(1).find((it) => it.str.trim());
    const labelApart = new RegExp(`^${m[0].trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`).test(start.items[0].str.trim()) && follows !== undefined && follows.font !== start.items[0].font && /^[\p{Lu}(]/u.test(rest);
    const labelBold = BOLD_FONT.test(start.items[0].font) || labelApart;
    if (!punct && !labelBold && !(isAlgorithm && rest) && rest) continue;
    if (!punct && !rest && !labelBold && start.words > 1) continue;
    // A line of a paragraph that happens to begin with "Table 1."
    const flows = lines.some((o) => o !== start && o.col === start.col && o.words >= 3 && Math.abs(o.size - start.size) < 0.6 && Math.abs(o.x0 - start.x0) < start.size * 2 && o.y > start.y && o.y - start.y < Math.min(leading, start.size * 1.35) * 1.12);
    if (flows && !labelBold) continue;
    const kind: Float['kind'] = /^(?:(?:supplementary|supporting|e?si) )?tab/i.test(m[1]) ? 'table' : 'figure';
    const word = isAlgorithm || /^(Scheme|Chart|Listing)/.test(m[1]) ? m[1] : kind === 'table' ? 'Table' : 'Figure';
    // The paper itself can have a figure of the same number
    const series = /^S/.test(m[2]) ? '' : /^(supp|e?si\b)/i.test(m[1]) ? 'S' : /^extended/i.test(m[1]) ? 'E' : '';
    const f: Float = { kind, label: `${word} ${series}${m[2]}`, page: page.pageNumber, caption: [start], lines: [], col: start.col };
    // The caption runs until a gap, a size change or a new caption
    let last = start;
    if (!isAlgorithm) {
      const minX = start.x0;
      // Manuscripts are often set with wide line spacing, captions included
      let gapLimit = Math.max(start.size * 1.62, Math.min(leading * 1.08, start.size * 2.2));
      for (const l of byTop) {
        if (l === start || taken.has(l) || l.y >= last.y - 1) continue;
        if (!overlapsX(l, start.x0, Math.max(start.x1, minX + 60)) || (l.col !== start.col && start.col !== 0)) continue;
        const gap = last.y - l.y;
        if (gap > gapLimit || Math.abs(l.size - start.size) > start.size * 0.08 || CAPTION.test(l.text)) break;
        if (page.graphics.some((g) => g.y1 - g.y0 < 3 && g.x1 - g.x0 > 70 && g.y0 < last.y && g.y0 > l.y + l.size * 0.4 && g.x0 < l.x1 && g.x1 > l.x0)) break;
        if (l.x0 < minX - start.size * 1.6 && last === start) break;
        if (looksLikeHeading(l, columns, bodySize)) break;
        const full = last.x1 > Math.max(start.x1, last.x1) - start.size * 4;
        if (!full) break;
        f.caption.push(l);
        gapLimit = Math.max(gap * 1.25, start.size * 1.25);
        last = l;
      }
    }
    f.caption.forEach((l) => {
      l.role = 'caption';
      l.float = f;
      taken.add(l);
    });
    floats.push(f);
  }

  // Lines that belong to running text, and so bound a float
  const isBoundary = (l: Line) => l.role !== 'body' || isProseLine(l, columns, bodySize) || looksLikeHeading(l, columns, bodySize);
  // The last short line of a paragraph sits right under full lines
  const isParagraphTail = (l: Line) => l.role === 'body' && l.words >= 1 && l.math < 0.6 && Math.abs(l.size - bodySize) < 0.6 && Math.abs(l.x0 - columns[l.col].x0) < 3
    && lines.some((o) => o.role === 'body' && isProseLine(o, columns, bodySize) && o.col === l.col && o.y > l.y && o.y - l.y < leading * 1.3);
  const neighbours = (f: Float, up: boolean): Line[] => {
    const cap = f.caption;
    const x0 = Math.min(...cap.map((l) => l.x0));
    const x1 = Math.max(...cap.map((l) => l.x1));
    const c = columns[f.col];
    const wide = { x0: Math.min(x0, f.col ? c.x0 : x0), x1: Math.max(x1, f.col ? c.x1 : x1) };
    const beside = lines.some((l) => l.role === 'body' && isProseLine(l, columns, bodySize) && l.y < Math.max(...cap.map((k) => k.top)) && l.y > Math.min(...cap.map((k) => k.bottom)) && !overlapsX(l, x0, x1));
    const zone = beside ? { x0, x1 } : f.col === 0 ? { x0: Math.min(x0, c.x0), x1: Math.max(x1, c.x1) } : wide;
    let edge = up ? Math.max(...cap.map((l) => l.top)) : Math.min(...cap.map((l) => l.bottom));
    const got: Line[] = [];
    const isAlgorithm = /^Algorithm|^Listing/.test(f.label);
    const cands = lines
      .filter((l) => !cap.includes(l) && overlapsX(l, zone.x0, zone.x1) && (up ? l.y > edge - 1 : l.y < edge + 1))
      .sort((a, b) => (up ? a.y - b.y : b.y - a.y));
    for (const l of cands) {
      const gap = up ? l.bottom - edge : edge - l.top;
      if (l.role === 'caption' || l.role === 'float') break;
      if (isAlgorithm) {
        if (gap > leading * 1.1 || looksLikeHeading(l, columns, bodySize)) break;
        if (got.length > 0 && isProseLine(l, columns, bodySize) && !/^\d+:/.test(l.text) && l.x0 <= c.x0 + 1 && gap > leading * 0.45) break;
      } else {
        if (isBoundary(l)) break;
        if (isParagraphTail(l)) break;
        if (!up && gap > leading * 4 && got.length > 0) break;
        // Displayed equations next to a float are not part of it
        if (EQ_NUMBER.test(l.text) && l.math > 0.2) break;
      }
      got.push(l);
      edge = up ? Math.max(edge, l.top) : Math.min(edge, l.bottom);
    }
    return got;
  };

  const drawings = findDrawings(page, lines, isBoundary);
  const claimed = assignDrawings(floats, drawings, lines, isBoundary, earlier || []);

  for (const f of floats) {
    const own = claimed.get(f) || [];
    const c = columns[f.col];
    const algorithm = /^Algorithm|^Listing/.test(f.label);
    const cap = extent(f.caption);
    if (own.length) {
      const art = f.kind === 'figure' ? withDrawnLabels(own.reduce(union), page, lines, isBoundary, drawings.filter((d) => !own.includes(d))) : own.reduce(union);
      f.up = (art.y0 + art.y1) / 2 > (cap.y0 + cap.y1) / 2;
      // Some tables have rules or a tint around their head only, and rows that go on below
      if (f.kind === 'table' && !f.up) {
        const rows = lines.filter((l) => l.role === 'body' && l.y < art.y0 && l.x0 > art.x0 - 8 && l.x1 < art.x1 + 8 && !isBoundary(l)).sort((a, b) => b.y - a.y);
        let edge = art.y0;
        let found = 0;
        for (const l of rows) {
          const cells = rows.filter((o) => Math.abs(o.y - l.y) < 2);
          if (edge - l.top > leading * 1.3 || (cells.length < 2 && l.x1 - l.x0 > (art.x1 - art.x0) * 0.3)) break;
          if (cells.length > 1) found++;
          edge = Math.min(edge, l.bottom);
        }
        if (found > 3) art.y0 = edge - 2;
      }
      const ruled = (art.rules ?? 0) > 1;
      const inside = lines.filter((l) => {
        if (f.caption.includes(l) || l.role === 'caption' || l.role === 'float') return false;
        const cy = (l.top + l.bottom) / 2;
        const cx = (l.x0 + l.x1) / 2;
        // The white margin of a picture can reach over the end of the text above it
        if (f.kind === 'figure' && cy > art.y1 - leading * 1.5 && isParagraphTail(l)) return false;
        const slack = ruled || isBoundary(l) ? 0 : 13;
        const side = ruled ? 8 : f.kind === 'figure' && !isBoundary(l) ? 45 : 30;
        return cy > art.y0 - slack && cy < art.y1 + slack && cx > art.x0 - side && cx < art.x1 + side;
      });
      // Panel titles and legends can sit just outside the drawing, on the far side of the caption
      const loose: Line[] = [];
      if (f.kind === 'figure' && !algorithm) {
        let reach = inside.length ? union(art, extent(inside)) : art;
        const near = (l: Line) => Math.max(l.bottom - reach.y1, reach.y0 - l.top) < 24 && l.x0 > art.x0 - 45 && l.x1 < art.x1 + 45;
        for (const l of neighbours(f, f.up)) {
          if (l.role !== 'body' || inside.includes(l) || !near(l)) continue;
          loose.push(l);
          reach = union(reach, extent([l]));
        }
      }
      f.lines = [...inside, ...loose];
      const text = f.lines.length ? extent(f.lines) : art;
      const beside = drawings.some((d) => !own.includes(d) && d.y0 < art.y1 && d.y1 > art.y0 && (Math.abs(d.x0 - art.x1) < 40 || Math.abs(art.x0 - d.x1) < 40));
      const over = beside ? 0 : 60;
      const side = !ruled ? 5 : beside ? -1.2 : 3;
      // The rules of a table are its edges; a figure's labels may stick out of the drawing
      const all = ruled ? { ...art, x0: Math.max(art.x0 - over, Math.min(art.x0, text.x0)), x1: Math.min(art.x1 + over, Math.max(art.x1, text.x1)) } : union(art, text);
      const textAbove = lines.filter((l) => f.kind === 'figure' && l.role === 'body' && !f.lines.includes(l) && l.bottom < all.y1 + 4 && l.bottom > all.y1 - leading * 2 && l.x1 > all.x0 && l.x0 < all.x1);
      const yTop = f.up ? Math.min(all.y1, ...textAbove.map((l) => l.bottom - 5)) : Math.min(all.y1, cap.y0 - (ruled ? 4 : 3));
      const yBottom = f.up ? Math.max(all.y0, cap.y1 + 2.5) : all.y0;
      // Drawings often carry empty margins that reach a little into the next column
      const spill = (over: number) => f.col !== 0 && over > 0 && over < 60;
      const x0 = spill(c.x0 - all.x0) ? c.x0 : all.x0;
      const x1 = spill(all.x1 - c.x1) ? c.x1 : all.x1;
      f.box = toBox(page, x0 - side, yTop + (ruled ? 1.5 : 4), x1 + side, yBottom - (ruled ? 1.5 : f.up ? 1 : 4));
    } else {
      const above = neighbours(f, true);
      const below = neighbours(f, false);
      const xs = { x0: Math.min(c.x0, cap.x0), x1: Math.max(c.x1, cap.x1) };
      if (algorithm || f.kind === 'table') f.up = !algorithm && above.length > below.length;
      else f.up = above.length > 0 || !below.length;
      f.lines = f.up ? above : below;
      // Running text or a lone page number is not the figure; its whole page is shown instead
      const prose = f.lines.filter((l) => l.words >= 5 && l.x0 < c.x0 + 3 && l.math < 0.2).length;
      if ((algorithm && prose * 2 > f.lines.length) || f.lines.every((l) => /^\d+$/.test(l.text))) f.lines = [];
      if (f.lines.length) {
        const e = extent(f.lines);
        f.box = toBox(page, Math.min(xs.x0, e.x0) - 4, f.up ? e.y1 + 4 : cap.y0 - 1, Math.max(xs.x1, e.x1) + 4, f.up ? cap.y1 + 1 : e.y0 - 5);
      }
    }
    f.lines.forEach((l) => {
      l.role = 'float';
      l.float = f;
    });
  }

  // Two captions side by side under one frame: both show it
  for (const f of floats.filter((q) => !q.box && q.page === page.pageNumber)) {
    const cap = extent(f.caption);
    const beside = floats.find((o) => o !== f && o.box && o.caption.length > 0 && o.kind === f.kind && extent(o.caption).y0 < cap.y1 && extent(o.caption).y1 > cap.y0);
    if (beside) Object.assign(f, { box: beside.box, up: beside.up });
  }

  // Drawings without a caption still show as pictures, unless they frame running text
  for (const d of drawings) {
    if ([...claimed.values()].some((ds) => ds.includes(d)) || d.y1 - d.y0 < 40 || d.x1 - d.x0 < 60) continue;
    if (d.y0 > page.height * 0.88 || d.y1 < page.height * (page.pageNumber === 1 ? 0.2 : 0.12)) continue; // a journal's logo
    const inside = lines.filter((l) => l.role === 'body' && l.y > d.y0 - 2 && l.y < d.y1 && l.x0 > d.x0 - 12 && l.x1 < d.x1 + 12);
    if (page.pageNumber === 1 && d.y0 > page.height * 0.8) {
      // Or its masthead: "Contents lists available at …", the journal's name and address
      if (inside.some((l) => /\bcontents\b|homepage|https?:|www\./i.test(l.text))) inside.forEach((l) => (l.role = 'header'));
      continue;
    }
    if (d.rules && (!inside.length || inside.some((l) => l.size > bodySize * 1.25))) continue; // rules around the title
    const columnsOfText = new Set(inside.map((l) => Math.round(l.x0 / 12))).size;
    if (inside.some(isBoundary) && !(d.rules && d.rules > 2 && columnsOfText > 1 && inside.filter(isBoundary).length < inside.length * 0.5)) continue;
    const f: Float = { kind: d.rules ? 'table' : 'figure', label: '', page: page.pageNumber, caption: [], lines: inside, col: 0, box: toBox(page, d.x0 - 5, d.y1 + 4, d.x1 + 5, d.y0 - 4) };
    inside.forEach((l) => {
      l.role = 'float';
      l.float = f;
    });
    floats.push(f);
  }
  return floats;
}

type Rect = { x0: number; y0: number; x1: number; y1: number; rules?: number };

const union = (a: Rect, b: Rect): Rect => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1), rules: (a.rules || 0) + (b.rules || 0) });
const extent = (ls: Line[]): Rect => ({ x0: Math.min(...ls.map((l) => l.x0)), x1: Math.max(...ls.map((l) => l.x1)), y0: Math.min(...ls.map((l) => l.bottom)), y1: Math.max(...ls.map((l) => l.top)) });

/** Groups a page's shapes, images and table rules into whole drawings. */
function findDrawings(page: PdfPageText, lines: Line[], isBoundary: (l: Line) => boolean): Rect[] {
  const flat = (g: Rect) => g.y1 - g.y0 < 3;
  const barrier = (a: Rect, b: Rect, table = false, top = false) => {
    const lo = Math.min(a.y1, b.y1);
    const hi = Math.max(a.y0, b.y0);
    const x0 = Math.max(a.x0, b.x0);
    const x1 = Math.min(a.x1, b.x1);
    return hi > lo && lines.some((l) => l.y > lo - 1 && l.y < hi && l.x1 > x0 + 2 && l.x0 < x1 - 2 && isBoundary(l)
      // Some journals draw the top rule above the table's caption
      && !(top && l.role === 'caption' && l.float?.kind === 'table' && a.y0 - extent(l.float.caption).y1 < l.size * 2 && a.y0 > l.y)
      // Sentences inside a table stand in from the ends of its rules
      && !(table && l.role === 'body' && l.x0 > x0 + 3 && l.x1 < x1 + 1));
  };
  // Tables: horizontal rules that share both ends
  const segments = page.graphics.filter((g) => flat(g) && !g.image).sort((a, b) => b.y0 - a.y0 || a.x0 - b.x0);
  const joined: Rect[] = [];
  for (const g of segments) {
    // Many tables draw each rule cell by cell
    const same = joined.find((q) => Math.abs(q.y0 - g.y0) < 0.7 && g.x0 < q.x1 + 1.5 && g.x1 > q.x0 - 1.5);
    if (same) Object.assign(same, union(same, g));
    else joined.push({ x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 });
  }
  const hasText = (t: Rect) => lines.some((l) => l.y > t.y0 && l.y < t.y1 && l.x1 > t.x0 && l.x0 < t.x1);
  const rules = joined.filter((g) => g.x1 - g.x0 > 70);
  const tables: (Rect & { n: number; ys: number[] })[] = [];
  for (const r of rules) {
    const t = tables.find((q) => Math.abs(q.x0 - r.x0) < 5 && Math.abs(q.x1 - r.x1) < 5 && !barrier(q, r, true, q.n === 1));
    if (t) {
      Object.assign(t, union(t, r));
      t.n++;
      t.ys.push(r.y0);
    } else tables.push({ ...r, n: 1, ys: [r.y0] });
  }
  // A rule with nothing between it and the rest belongs to the page or to the next float
  for (const t of tables) {
    const empty = (a: number, b: number) => a - b > 8 && !hasText({ ...t, y1: a, y0: b });
    while (t.ys.length > 2 && empty(t.ys[0], t.ys[1])) t.ys.shift();
    while (t.ys.length > 2 && empty(t.ys[t.ys.length - 2], t.ys[t.ys.length - 1])) t.ys.pop();
    Object.assign(t, { n: t.ys.length, y1: Math.max(...t.ys), y0: Math.min(...t.ys) });
  }
  const framed = tables.filter((t) => t.n > 1 && t.y1 - t.y0 > 10 && hasText(t)).map(({ x0, y0, x1, y1, n }) => ({ x0, y0, x1, y1, rules: n }));
  // Figures: everything else that has some size, joined when close together
  const clusters: Rect[] = [];
  const inTable = (g: Rect) => framed.some((t) => g.x0 > t.x0 - 3 && g.x1 < t.x1 + 3 && g.y0 > t.y0 - 3 && g.y1 < t.y1 + 3);
  // A tint behind the text, from edge to edge, is not a drawing
  const tint = (g: PdfGraphic) => !g.image && g.x1 - g.x0 > page.width * 0.9 && lines.filter((l) => l.y > g.y0 && l.y < g.y1 && isBoundary(l)).length > 2;
  // A white or coloured box behind one line of text
  const highlight = (g: PdfGraphic) => !g.image && g.y1 - g.y0 < 22 && lines.some((l) => l.words > 2 && l.y > g.y0 && l.y < g.y1 && g.y1 - g.y0 < l.size * 2 && l.x0 < g.x1 && l.x1 > g.x0 && g.x1 - g.x0 < l.x1 - l.x0 + 12 && (page.pageNumber === 1 || isBoundary(l)));
  const highlights = page.graphics.filter(highlight);
  const highlighted = (g: PdfGraphic) => !g.image && highlights.some((h) => h === g || (Math.abs(h.x0 - g.x0) < 1 && Math.abs(h.x1 - g.x1) < 1));
  // The coloured bar of a running header
  const inMargin = (g: PdfGraphic) => !g.image && (g.y0 > page.height * 0.925 || g.y1 < page.height * 0.07);
  const shapes = page.graphics.filter((g) => !inTable(g) && !tint(g) && !highlighted(g) && !inMargin(g)).filter((g) => g.image || Math.max(g.x1 - g.x0, g.y1 - g.y0) > 4).filter((g) => !(flat(g) && g.x1 - g.x0 < page.width * 0.35 && page.graphics.length < 12 && !framed.length));
  for (const g of shapes.sort((a, b) => (b.x1 - b.x0) * (b.y1 - b.y0) - (a.x1 - a.x0) * (a.y1 - a.y0))) {
    const c = clusters.find((q) => g.x0 < q.x1 + 10 && g.x1 > q.x0 - 10 && g.y0 < q.y1 + 10 && g.y1 > q.y0 - 10 && !barrier(q, g));
    if (c) Object.assign(c, union(c, g));
    else clusters.push({ x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 });
  }
  /** Two tables side by side, or a table that only touches a figure, stay separate */
  const apart = (a: Rect, b: Rect) => {
    if (!a.rules && !b.rules) return false;
    const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
    return w < Math.min(a.x1 - a.x0, b.x1 - b.x0) * 0.3 || h < Math.min(a.y1 - a.y0, b.y1 - b.y0) * 0.3;
  };
  const out: Rect[] = [...framed];
  for (const c of clusters.filter((q) => q.x1 - q.x0 > 24 && q.y1 - q.y0 > 14)) out.push(c);
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = 0; i < out.length && !changed; i++)
      for (let k = i + 1; k < out.length; k++) {
        const a = out[i];
        const b = out[k];
        if (a.x0 < b.x1 + 4 && b.x0 < a.x1 + 4 && a.y0 < b.y1 + 4 && b.y0 < a.y1 + 4 && !barrier(a, b) && !apart(a, b)) {
          out[i] = union(a, b);
          out.splice(k, 1);
          changed = true;
          break;
        }
      }
  }
  return out;
}

/** Axis labels are often drawn as tiny outlines, letter by letter, a little outside the plot itself. */
function withDrawnLabels(art: Rect, page: PdfPageText, lines: Line[], isBoundary: (l: Line) => boolean, others: Rect[]): Rect {
  const text = lines.filter((l) => l.role === 'caption' || l.role === 'header' || isBoundary(l));
  const within = (a: Rect, b: Rect) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
  let grown = art;
  const small = page.graphics.filter((g) => !g.image && Math.max(g.x1 - g.x0, g.y1 - g.y0) < 14 && Math.min(g.x1 - g.x0, g.y1 - g.y0) > 0.5
    && !text.some((l) => within(g, extent([l]))) && !others.some((d) => within(g, d)));
  for (let again = true; again; ) {
    again = false;
    for (const g of small) {
      if (g.x0 >= grown.x0 && g.x1 <= grown.x1 && g.y0 >= grown.y0 && g.y1 <= grown.y1) continue;
      if (g.x0 > grown.x1 + 10 || g.x1 < grown.x0 - 10 || g.y0 > grown.y1 + 10 || g.y1 < grown.y0 - 10) continue;
      const next = union(grown, g);
      if (text.some((l) => within(next, extent([l])) && !within(grown, extent([l])))) continue;
      grown = next;
      again = true;
    }
  }
  return grown;
}

/** Matches captions with drawings: nearest first, with nothing readable in between. */
function assignDrawings(floats: Float[], drawings: Rect[], lines: Line[], isBoundary: (l: Line) => boolean, earlier: Float[]): Map<Float, Rect[]> {
  const result = new Map<Float, Rect[]>();
  const used = new Set<Rect>();
  type Option = { f: Float; d: Rect; up: boolean; gap: number };
  const options: Option[] = [];
  for (const f of floats) {
    const cap = extent(f.caption);
    for (const d of drawings) {
      const overlap = Math.min(cap.x1, d.x1) - Math.max(cap.x0, d.x0);
      if (overlap < Math.min(cap.x1 - cap.x0, d.x1 - d.x0) * 0.3) continue;
      const holds = d.y0 < cap.y0 && d.y1 > cap.y1 - 2;
      const up = !holds && (d.y0 + d.y1) / 2 > (cap.y0 + cap.y1) / 2;
      const gap = holds ? 0 : Math.max(0, up ? d.y0 - cap.y1 : cap.y0 - d.y1);
      const lo = up ? cap.y1 : d.y1;
      const hi = up ? d.y0 : cap.y0;
      if (gap > 170 || (!holds && lines.some((l) => !f.caption.includes(l) && isBoundary(l) && l.y > lo - 1 && l.y < hi + 1 && l.x1 > Math.max(cap.x0, d.x0) && l.x0 < Math.min(cap.x1, d.x1)))) continue;
      options.push({ f, d, up, gap });
    }
  }
  const habit = (kind: Float['kind']): boolean | null => {
    const past = earlier.filter((e) => e.kind === kind && e.box && e.caption.length);
    const clear = floats.filter((f) => f.kind === kind).map((f) => options.filter((o) => o.f === f)).filter((os) => os.length && os.every((o) => o.up === os[0].up)).map((os) => os[0].up);
    const ups = past.filter((e) => e.up).length + clear.filter(Boolean).length;
    const all = past.length + clear.length;
    return all ? ups * 2 > all : null;
  };
  const cost = (o: Option) => {
    const h = habit(o.f.kind);
    // An algorithm's title always stands above it
    const expected = /^Algorithm/.test(o.f.label) ? false : o.f.kind === 'figure' ? (h ?? true) : h;
    return o.gap + (expected !== null && o.up !== expected ? 40 : 0);
  };
  for (const o of options.map((x) => ({ ...x, cost: cost(x) })).sort((a, b) => a.cost - b.cost)) {
    if (used.has(o.d)) continue;
    const have = result.get(o.f);
    // More panels of the same float: beside or beyond the first one
    if (have && (o.f.up ?? o.up) !== o.up) continue;
    if (have && o.f.kind === 'table' && !have.some((h) => h.y0 < o.d.y1 && h.y1 > o.d.y0)) continue;
    o.f.up = o.up;
    used.add(o.d);
    result.set(o.f, [...(have || []), o.d]);
  }
  // Rows of panels further away from the caption join the row they continue
  for (let grown = true; grown; ) {
    grown = false;
    for (const f of floats) {
      const own = f.kind === 'figure' && !/^Algorithm/.test(f.label) ? result.get(f) : undefined;
      if (!own) continue;
      const art = own.reduce(union);
      const next = drawings.find((d) => {
        if (used.has(d) || d.rules) return false;
        const gap = f.up ? d.y0 - art.y1 : art.y0 - d.y1;
        const overlap = Math.min(art.x1, d.x1) - Math.max(art.x0, d.x0);
        const beside = Math.min(art.y1, d.y1) - Math.max(art.y0, d.y0) > (d.y1 - d.y0) * 0.5;
        const [lo, hi] = f.up ? [art.y1, d.y0] : [d.y1, art.y0];
        return (beside && overlap > -30) || (!beside && gap > -30 && gap < 45 && overlap > Math.min(art.x1 - art.x0, d.x1 - d.x0) * 0.3
          && !lines.some((l) => isBoundary(l) && l.y > lo - 1 && l.y < hi + 1 && l.x1 > Math.max(art.x0, d.x0) && l.x0 < Math.min(art.x1, d.x1)));
      });
      if (!next) continue;
      used.add(next);
      result.set(f, [...own, next]);
      grown = true;
    }
  }
  return result;
}

function toBox(page: { width: number; height: number }, x0: number, top: number, x1: number, bottom: number): Box {
  const l = Math.max(0, x0 / page.width);
  const t = Math.max(0, 1 - top / page.height);
  return [l, t, Math.min(1 - l, (x1 - x0) / page.width), Math.min(1 - t, (top - bottom) / page.height)];
}

/* -------------------------------------------------------------- equations */

/**
 * Groups the scattered pieces of a displayed equation (numerator, root, limits, number) into one
 * line with the role 'equation'. Everything else passes through unchanged.
 */
function mergeEquations(lines: Line[], columns: Column[], bodySize: number, leading: number): Line[] {
  const out: Line[] = lines.filter((l) => l.role !== 'body');
  const body = lines.filter((l) => l.role === 'body');
  const isSeed = (l: Line) => {
    const c = columns[l.col];
    const width = c.x1 - c.x0;
    const indented = l.x0 > c.x0 + bodySize * 1.2;
    const strongMath = l.math > 0.28 || (/[=≤≥≈∼∝∈→←<>]/.test(l.text) && l.words <= 3);
    if (l.size < bodySize * 0.85 && l.words > 0) return false;
    if (/^[•\-–*◦▪]/.test(l.text)) return false;
    if (EQ_NUMBER.test(l.text) && l.x1 > c.x1 - bodySize * 2 && l.text.length < 9) return true;
    if (!indented) {
      // Full-width equations touch the margin; accept only when nearly all of the line is mathematics
      return l.math > 0.45 && l.words <= 1 && (l.x1 - l.x0 > width * 0.5 || EQ_NUMBER.test(l.text));
    }
    if (l.words > 3) return EQ_NUMBER.test(l.text) && l.math > 0.3;
    return strongMath || (EQ_NUMBER.test(l.text) && MATH_CHAR.test(l.text));
  };
  const seeds = body.filter(isSeed);
  const rest = new Set(body.filter((l) => !seeds.includes(l)));
  const groups: Line[][] = [];
  const near = (a: Line, b: Line) => {
    if (a.col !== b.col) return false;
    const vGap = Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top);
    if (vGap > leading * 0.62) return false;
    // Nothing but the group may lie between the two
    return ![...rest].some((r) => r.col === a.col && r.words > 2 && r.y < Math.max(a.y, b.y) - 1 && r.y > Math.min(a.y, b.y) + 1);
  };
  for (const s of seeds.sort((a, b) => b.y - a.y)) {
    const hits = groups.filter((g) => g.some((l) => near(l, s)));
    if (!hits.length) groups.push([s]);
    else {
      hits[0].push(s);
      for (const h of hits.slice(1)) {
        hits[0].push(...h);
        groups.splice(groups.indexOf(h), 1);
      }
    }
  }
  // A numerator goes with the equation that its fraction bar runs through, not with the one above
  const bars = lines[0]?.sheet.graphics.filter((b) => !b.image && b.y1 - b.y0 < 1.6 && b.x1 - b.x0 > 4 && b.x1 - b.x0 < 200) ?? [];
  const spans = (g: Line[], y: number) => y < Math.max(...g.map((l) => l.top)) && y > Math.min(...g.map((l) => l.bottom));
  const ownBar = (l: Line) => bars
    .filter((b) => b.x0 < l.x1 && b.x1 > l.x0 && b.x0 - 4 < l.x0 && Math.abs(l.y - b.y0) < bodySize * 2.2)
    .sort((a, b) => Math.abs((l.top + l.bottom) / 2 - a.y0) - Math.abs((l.top + l.bottom) / 2 - b.y0))[0];
  for (const g of groups) {
    // Pull in the small loose pieces: limits, denominators, "if", braces
    for (let grown = true; grown; ) {
      grown = false;
      const top = Math.max(...g.map((l) => l.top));
      const bottom = Math.min(...g.map((l) => l.bottom));
      const c = columns[g[0].col];
      for (const l of rest) {
        if (l.col !== g[0].col || l.words > 4) continue;
        const relation = /[=≈≡≤≥]/.test(l.text) && l.words <= 2 && l.math > 0 && l.x1 - l.x0 < (c.x1 - c.x0) * 0.6;
        // The part of an equation left of a tall bracket, and what stands over or under a fraction bar
        const beside = relation && l.y < top && l.y > bottom && g.some((o) => o.x0 > l.x0 && o.x1 > l.x1);
        const bar = ownBar(l);
        const onBar = l.words <= 1 && l.text.length < 60 && bar !== undefined && spans(g, bar.y0);
        if (bar && !onBar && groups.some((h) => h !== g && h[0].col === l.col && spans(h, bar.y0))) continue;
        if (l.role === 'body' && (beside || onBar)) {
          g.push(l);
          rest.delete(l);
          grown = true;
          continue;
        }
        const inside = l.y < top + leading * 0.35 && l.y > bottom - leading * 0.35;
        const flushText = l.x0 < c.x0 + bodySize && l.words > 0 && l.math < 0.4;
        if (l.words > 2 && l.size < bodySize * 0.95) continue;
        if (!inside || flushText || l.role !== 'body' || l.bold && NUMBERED_HEADING.test(l.text)) continue;
        g.push(l);
        rest.delete(l);
        grown = true;
      }
    }
    // Letters and signs left alone between this equation and the text around it are parts of it
    for (const l of [...rest]) {
      if (l.col !== g[0].col || l.role !== 'body' || l.words > 0 || l.text.length > 8 || l.x0 < columns[l.col].x0 + bodySize) continue;
      const from = g.reduce((a, o) => (Math.abs(o.y - l.y) < Math.abs(a.y - l.y) ? o : a));
      if (Math.abs(from.y - l.y) > leading * 2.6) continue;
      const between = [...rest].some((r) => r !== l && r.col === l.col && r.words > 2 && r.y < Math.max(from.y, l.y) && r.y > Math.min(from.y, l.y));
      const bar = ownBar(l);
      if (between || (bar && groups.some((h) => h !== g && h[0].col === l.col && spans(h, bar.y0)))) continue;
      g.push(l);
      rest.delete(l);
    }
    // Limits gathered as a formula of their own go back to the one they overlap
    const other = groups.slice(groups.indexOf(g) + 1).find((h) => h[0].col === g[0].col && Math.max(Math.min(...g.map((l) => l.bottom)), Math.min(...h.map((l) => l.bottom))) < Math.min(Math.max(...g.map((l) => l.top)), Math.max(...h.map((l) => l.top))) && !(g.some((l) => EQ_NUMBER.test(l.text)) && h.some((l) => EQ_NUMBER.test(l.text))));
    if (other) {
      other.push(...g);
      continue;
    }
    const text = g.map((l) => l.text).join(' ');
    // Loose symbols with no relation or number are more likely part of a drawing or a stray mark
    const worthy = /[=≤≥≈∼∝∈→←<>:]/.test(text) || g.some((l) => EQ_NUMBER.test(l.text)) || g.length > 1;
    if (!worthy) {
      g.forEach((l) => rest.add(l));
      continue;
    }
    // Several numbered equations stacked in one group are separate equations
    for (const part of splitByNumber(g)) {
      const items = [...part].sort((a, b) => (Math.abs(a.y - b.y) > bodySize * 0.5 ? b.y - a.y : a.x0 - b.x0));
      const joined = makeLine(items.flatMap((l) => l.items), part[0].sheet);
      joined.col = part[0].col;
      joined.role = 'equation';
      joined.x0 = Math.min(...part.map((l) => l.x0));
      joined.x1 = Math.max(...part.map((l) => l.x1));
      joined.top = Math.max(...part.map((l) => l.top));
      joined.bottom = Math.min(...part.map((l) => l.bottom));
      joined.y = (joined.top + joined.bottom) / 2;
      joined.text = items.map((l) => l.text).join(' ');
      joined.parts = items;
      out.push(joined);
    }
  }
  return [...out, ...rest];
}

function splitByNumber(g: Line[]): Line[][] {
  // "(0)" in a limit is not the number at the right edge
  const right = Math.max(...g.map((l) => l.x1));
  const numbers = g.filter((l) => EQ_NUMBER.test(l.text) && l.x1 > right - l.size * 1.5).sort((a, b) => b.y - a.y);
  if (numbers.length < 2) return [g];
  const parts: Line[][] = numbers.map(() => []);
  for (const l of g) {
    let best = 0;
    numbers.forEach((n, i) => {
      if (Math.abs(n.y - l.y) < Math.abs(numbers[best].y - l.y)) best = i;
    });
    parts[best].push(l);
  }
  return parts.filter((p) => p.length);
}

/* ------------------------------------------------------- footnotes, order */

function markFootnotes(lines: Line[], bodySize: number, columns: Column[]): void {
  for (const col of [0, 1, 2]) {
    const inCol = lines.filter((l) => l.col === col && l.role !== 'header').sort((a, b) => a.y - b.y);
    let i = 0;
    const found: Line[] = [];
    while (i < inCol.length && (inCol[i].role === 'body' || inCol[i].role === 'equation') && inCol[i].size < bodySize * 0.95 && inCol[i].size > bodySize * 0.6) found.push(inCol[i++]);
    // A footnote starts with a small raised mark; anything above the first one is not a footnote
    while (found.length && !startsWithMark(found[found.length - 1])) found.pop();
    if (found.length && inCol[i - 1] && columns[col]) found.forEach((l) => (l.role = 'footnote'));
  }
}

function startsWithMark(l: Line): boolean {
  const first = l.items[0];
  const mark = first.str.trim();
  return /^[∗*†‡§¶‖]/.test(l.text) || (/^\d{1,2}$/.test(mark) && first.size < l.size * 0.88) || /^\d{1,2}(?=https?:|[A-Z])/.test(l.text);
}

/** Top to bottom; in two columns, whole-width lines split the page into bands read left, then right. */
function readingOrder(lines: Line[]): Line[] {
  const byY = (a: Line, b: Line) => (Math.abs(a.y - b.y) < Math.min(a.size, b.size) * 0.4 ? a.x0 - b.x0 : b.y - a.y);
  const spanning = lines.filter((l) => l.col === 0).sort(byY);
  const cols = lines.filter((l) => l.col !== 0);
  if (!cols.length) return spanning;
  const out: Line[] = [];
  let pool = cols;
  for (const s of spanning) {
    const above = pool.filter((l) => l.y > s.y);
    pool = pool.filter((l) => l.y <= s.y);
    out.push(...above.filter((l) => l.col === 1).sort(byY), ...above.filter((l) => l.col === 2).sort(byY), s);
  }
  return [...out, ...pool.filter((l) => l.col === 1).sort(byY), ...pool.filter((l) => l.col === 2).sort(byY)];
}

/* --------------------------------------------------- front matter, headings */

function markFrontMatter(first: Line[], bodySize: number, page: PdfPageText | undefined): { title: string; authors: string } {
  if (!page) return { title: '', authors: '' };
  const start = first.findIndex((l) => /^(abstract|summary)\b/i.test(l.text) || /^(?:1|I)\.?\s+introduction\b/i.test(l.text) || /^introduction$/i.test(l.text));
  const upper = first.filter((l, i) => l.role === 'body' && l.y > page.height * 0.45 && (start < 0 || i < start));
  const biggest = Math.max(0, ...upper.map((l) => l.size));
  const plainTitle = biggest < bodySize * 1.15;
  const titleLines = plainTitle ? titleOfManuscript(first, start, page) : upper.filter((l) => l.size > biggest * 0.93 && (l.bold || !upper.some((o) => o.bold && o.size > biggest * 0.93 && o.y > l.y)));
  if (!titleLines.length) return { title: '', authors: '' };
  const title = titleLines.map((l) => l.text).join(' ').replace(/\s+/g, ' ').trim();
  const titleEnd = Math.min(...titleLines.map((l) => l.y));
  const between = upper.filter((l) => !titleLines.includes(l) && l.y < titleEnd);
  if (start >= 0) {
    const abstract = /^(abstract|summary)\b/i.test(first[start].text) ? [] : unnamedAbstract(first.slice(0, start).filter((l) => l.y < titleEnd));
    if (abstract.length) abstract[0].opensAbstract = true;
    first.slice(0, start).forEach((l) => {
      if ((l.role === 'body' || l.role === 'equation') && !abstract.includes(l)) l.role = 'front';
    });
    // Buttons and notes beside the authors come later in reading order when the page has two columns
    if (/^(abstract|summary)\b/i.test(first[start].text)) first.forEach((l) => {
      if (l.role === 'body' && l.y > first[start].y + bodySize * 0.5 && Math.abs(l.size - bodySize) > 0.6) l.role = 'front';
    });
    // Keywords in a narrow column beside the abstract
    const label = first[start];
    if (/^(abstract|summary)\b/i.test(label.text) && label.x0 > page.width * 0.25) first.forEach((l) => {
      if (l.role === 'body' && l.x1 < label.x0 - 3 && l.size < bodySize * 0.95 && first.some((o) => o.x0 >= label.x0 - 3 && o.y < l.y + 2 && o.words >= 4 && Math.abs(o.size - bodySize) > 0.6)) l.role = 'front';
    });
  } else {
    titleLines.forEach((l) => (l.role = 'front'));
    // No "Abstract" on the page: the text starts with the first real sentence, or the first section
    const opening = first.filter((l) => l.role === 'body' && l.y < titleEnd).sort((a, b) => b.y - a.y)
      .find((l) => looksNumbered(l) || (plainWords(l.text) >= 5 && l.x1 - l.x0 > page.width * 0.35 && l.size < biggest * 0.8 && !AFFILIATION.test(l.text)));
    if (opening) {
      first.forEach((l) => {
        if ((l.role === 'body' || l.role === 'equation' || l.role === 'footnote') && l.y > opening.y + 2) l.role = 'front';
      });
      const block = first.filter((l) => l.role === 'body' && l.words >= 4);
      const same = (l: Line) => l.bold === opening.bold && Math.abs(l.size - opening.size) < 0.4;
      // Set apart from the running text below it, it is the abstract
      if (!looksNumbered(opening) && block.filter(same).length > 2 && (opening.bold || Math.abs(opening.size - bodySize) > 0.4 || opening.styled) && block.some((l) => !same(l))) opening.opensAbstract = true;
    }
  }
  // Addresses, dates and licences in small print at the foot of the page
  const prose = first.filter((l) => l.role === 'body' && l.words >= 3 && Math.abs(l.size - bodySize) < 0.6);
  if (prose.length > 3) {
    const foot = Math.min(...prose.map((l) => l.y));
    first.forEach((l) => {
      if (l.role === 'body' && l.y < foot && l.size < bodySize * 0.9) l.role = 'front';
    });
  }
  const names = between
    .filter((l) => !/^(?:read online|cite this|access|metrics|open(?: access)?|article|published|received|accepted)\b/i.test(l.text) && !l.opensAbstract && plainWords(l.text) < 5 && !looksNumbered(l) && !/:$|^(?:fax|phone|tel)\b|^(?:supporting information|running title|key ?words)\b/i.test(l.text) && l.size >= bodySize * 0.85 && !/@|universit|institut|department|laborator|school|college|research|inc\.|google|openai|microsoft|\d{4,}|https?\s*:|www\.|openreview|\bgroup\b/i.test(l.text))
    .map((l) => plainText(l.items.map((it) => (it.size > l.size * 0.85 && !/^[\d∗†‡*,§¶\s–-]+$/.test(it.str) ? it : { ...it, str: /,\s*$/.test(it.str) ? ',' : ' ' })), l.y, l.size).replace(/[∗†‡*§¶]/g, '').replace(/\s+/g, ' ').replace(/\s?,(?:\s?,)*/g, ',').trim())
    .filter((s) => /\p{Lu}\p{Ll}+/u.test(s) && s.length < 160);
  return { title, authors: names.slice(0, 12).reduce((all, name) => (!all ? name : /(?:^|[\s.,])\p{Lu}\.$/u.test(all) ? `${all} ${name}` : `${all}, ${name}`), '').replace(/\s+,/g, ',').replace(/,\s*,/g, ',') };
}

/** Physical Review and others print the abstract under the authors without calling it one: the longest run of full sentences. */
function unnamedAbstract(lines: Line[]): Line[] {
  let best: Line[] = [];
  let run: Line[] = [];
  const close = () => {
    const text = run.map((l) => l.text).join(' ');
    const addresses = run.filter((l) => AFFILIATION.test(l.text)).length;
    if (run.length > 3 && run.length > best.length && /[.!?]\s+\p{Lu}/u.test(text) && /[.!?]$/.test(text) && addresses < run.length * 0.4) best = run;
    run = [];
  };
  for (const l of lines) {
    const last = run[run.length - 1];
    if (last && (Math.abs(l.size - last.size) > 0.4 || last.y - l.y > l.size * 1.9 || last.y <= l.y)) close();
    if (run.length ? l.words > 0 : plainWords(l.text) >= 3 && !AFFILIATION.test(l.text)) run.push(l);
  }
  close();
  return best;
}

/** A manuscript's title is as small as its text: the first lines of the page, up to a gap or the end of the bold. */
function titleOfManuscript(first: Line[], start: number, page: PdfPageText): Line[] {
  const upper = first.filter((l, i) => l.role === 'body' && l.y > page.height * 0.45 && (start < 0 || i < start)).sort((a, b) => b.y - a.y);
  const top = upper[0];
  // Only a page that names its authors' institutions, or an abstract below, opens a paper
  if (!top || top.words < 1 || top.y < page.height * 0.7 || !(start > 0 || upper.some((l) => l !== top && AFFILIATION.test(l.text)))) return [];
  const out = [top];
  for (const l of upper.slice(1)) {
    const last = out[out.length - 1];
    const gap = last.y - l.y;
    if (l.bold !== top.bold || Math.abs(l.size - top.size) > 0.6 || out.length > 3 || gap > top.size * 2.6 || (out.length > 1 && gap > (out[0].y - out[1].y) * 1.3) || (!top.bold && /\d,\s|\p{L}\d/u.test(l.text) && plainWords(l.text) < 2)) break;
    out.push(l);
  }
  return out;
}

const looksNumbered = (l: Line) => (l.bold || l.styled === true) && NUMBERED_HEADING.test(l.text) && /^S?\d/.test(l.text) && l.text.length < 90;

/** Footnotes that only say where the authors work are not read. */
function markAffiliations(pages: Line[][]): void {
  for (const lines of pages) {
    const notes = lines.filter((l) => l.role === 'footnote');
    let away = false;
    for (const l of notes) {
      if (startsWithMark(l)) away = /^\d/.test(l.text) && AFFILIATION.test(l.text) && l.words < 8 + (l.text.match(/,/g)?.length ?? 0) * 3;
      if (away) l.role = 'front';
    }
  }
}

function markHeadings(pages: Line[][], bodySize: number, pageColumns: Column[][]): void {
  let toc = false;
  let inReferences = false;
  markContents(pages);
  const dotted = pages.flat().filter((l) => l.role === 'body' && l.styled && /^\d{1,2}\.\d{1,2}\.?\s+\p{Lu}/u.test(l.text)).length > 1;
  // Unnumbered headings look like the ones already recognised
  const styles = new Set(pages.flatMap((lines, p) => lines.filter((l) => l.role === 'body' && looksLikeHeading(l, pageColumns[p], bodySize)).map(headingStyle)));
  // So do bold lines that stand alone again and again, as journals set their subsection titles
  const repeated = new Map<string, number>();
  pages.forEach((lines, p) => lines.forEach((l) => {
    if (l.role === 'body' && l.bold && l.size >= bodySize * 0.9 && isStyledHeading(l, lines, pageColumns[p], bodySize, null)) repeated.set(headingStyle(l), (repeated.get(headingStyle(l)) || 0) + 1);
  }));
  repeated.forEach((n, style) => n > 2 && styles.add(style));
  // Section titles without any bold, told by their capitals, their italics or their name
  const alone = new Set(pages.flatMap((lines, p) => lines.filter((l, i) => l.role === 'body' && isPlainHeading(l, lines, i, pageColumns[p], bodySize))));
  if (alone.size < 3) alone.clear();
  pages.forEach((lines, p) => {
    lines.forEach((l, i) => {
      if (l.role !== 'body' && l.role !== 'footnote' && !(inReferences && l.role === 'equation')) return;
      if (!inReferences && l.role === 'body' && REFERENCES.test(l.text) && p >= pages.length / 2 && /^(?:\[1\]|\(?1[.)])\s/.test(lines[i + 1]?.text ?? '')) {
        inReferences = true;
        l.role = 'references';
        return;
      }
      if (/(?:\.\s?){5,}\s*\d*$/.test(l.text)) {
        l.role = 'toc';
        return;
      }
      const isHead = l.role === 'body' && (looksLikeHeading(l, pageColumns[p], bodySize) || (dotted && standsAloneNumbered(l, lines, pageColumns[p], bodySize)) || isStyledHeading(l, lines, pageColumns[p], bodySize, styles) || alone.has(l));
      if (toc && !isHead && /\s\d{1,3}$/.test(l.text) && (l.bold || /^\d/.test(l.text) || /^[A-Z]\s/.test(l.text))) {
        l.role = 'toc';
        return;
      }
      // "HJELM, R. P. (2001)" in small capitals is an entry of the list, not a title
      const entry = inReferences && /\p{L}\s?,\s\p{Lu}\.|\(\d{4}/u.test(l.text);
      if (isHead && !entry) {
        // Contents entries look like headings but end in a page number
        if (toc && /\s\d{1,3}$/.test(l.text)) {
          l.role = 'toc';
          return;
        }
        toc = /^(table of )?contents$/i.test(l.text);
        l.role = toc ? 'toc' : 'heading';
        if (REFERENCES.test(l.text)) inReferences = true;
        else if (inReferences) inReferences = false;
        if (inReferences) l.role = 'references';
        return;
      }
      if (inReferences && (l.role === 'body' || l.role === 'equation')) l.role = 'references';
      // Second line of a long heading
      const prev = lines[i - 1];
      if (prev?.role === 'heading' && l.bold && prev.bold && Math.abs(l.size - prev.size) < 0.4 && prev.y - l.y < l.size * 1.5 && l.words > 0 && l.text.length < 90 && prev.text.length > 40 && !NAMED_HEADING.test(prev.text)) l.role = 'heading';
      else if (prev?.role === 'heading' && !prev.bold && prev.styled && l.role === 'body' && l.font === prev.font && l.styled && l.size === prev.size && prev.y - l.y > 0 && prev.y - l.y < l.size * 1.5 && Math.abs(prev.x0 - l.x0) < l.size * 3 && l.text.length < 90) l.role = 'heading';
    });
  });
}

/** "2. Methods" in another typeface than the text, where the paper numbers its subsections too. */
function standsAloneNumbered(l: Line, lines: Line[], columns: Column[], bodySize: number): boolean {
  return l.styled === true && l.size >= bodySize * 0.95 && l.text.length < 90 && l.x0 < columns[l.col].x0 + 6 && /^\d{1,2}\.?\s+\p{Lu}/u.test(l.text) && !/[.,;:]$/.test(l.text)
    && !lines.some((o) => o !== l && o.col === l.col && o.role === 'body' && o.y > l.y - l.size * 0.5 && o.y - l.y < l.size * 1.5);
}

/** A short line with space above it and text below it, in capitals, in italics or with a usual name. */
function isPlainHeading(l: Line, lines: Line[], at: number, columns: Column[], bodySize: number): boolean {
  const c = columns[l.col];
  if (l.bold || l.term || Math.abs(l.size - bodySize) > bodySize * 0.15 || l.math > 0.1 || l.x0 > c.x0 + 4 || l.x1 > c.x0 + (c.x1 - c.x0) * 0.8 || !/^[\p{Lu}\d]/u.test(l.text) || /[.,;:]$/.test(l.text) || !/\p{L}{3}/u.test(l.text)) return false;
  const below = lines.slice(at + 1).find((o) => o.col === l.col && o.role !== 'header');
  const above = lines.slice(0, at).reverse().find((o) => o.col === l.col && o.role !== 'header' && o.y > l.y);
  // "Ligand Library Preparation" straight under "METHODS"
  const opensSection = !!above && NAMED_HEADING.test(above.text) && /^\p{Lu}[\p{L}-]+(?: (?:of|and|the|for|in|\p{Lu}[\p{L}-]+)){1,6}$/u.test(l.text);
  if (!NAMED_HEADING.test(l.text) && !opensSection && !(l.styled && /\p{Ll}{4}/u.test(l.text) && countWords(l.text) < 12) && !(/\p{Lu}{4}/u.test(l.text) && !/\p{Ll}|\d/u.test(l.text))) return false;
  if (!below || below.y > l.y || below.words + (below.text.match(/^\[?1[\].]/) ? 3 : 0) < 2 || below.y < l.y - l.size * 3.6) return false;
  return !above || above.y - l.y > Math.max(l.size * 1.7, (l.y - below.y) * 1.3) || above.role !== 'body';
}

const headingStyle = (l: Line) => `${l.size}/${l.bold}`;

function isStyledHeading(l: Line, lines: Line[], columns: Column[], bodySize: number, styles: Set<string> | null): boolean {
  const distinct = l.size > bodySize * 1.12 || (l.bold && l.size >= bodySize * 0.9);
  if (!distinct || (styles && !styles.has(headingStyle(l))) || l.text.length > 90 || l.math > 0.3 || !/^[\p{Lu}\d]/u.test(l.text) || /[.,;:]$/.test(l.text) || !/\p{L}{3}/u.test(l.text)) return false;
  if (l.x0 > columns[l.col].x0 + 4) return false;
  // Stands alone: nothing beside it, and space above
  return !lines.some((o) => o !== l && o.col === l.col && o.role !== 'header' && ((Math.abs(o.y - l.y) < l.size * 0.6) || (o.y > l.y && o.y - l.y < l.size * 1.35)));
}

/** Contents set as plain lines: "2.1 Ideal mixing 209", with page numbers that only go up. */
function markContentsRuns(pages: Line[][]): void {
  let last = 0;
  let going = false;
  pages.slice(0, 6).forEach((lines) => {
    const entries = lines.filter((l) => l.role === 'body' && /^\d{1,2}(?:\.\d{1,2})*\.?\s+\p{L}.*\s\d{1,4}$/u.test(l.text)).sort((a, b) => b.y - a.y);
    const rising: Line[] = [];
    let at = going ? last : 0;
    for (const l of entries) {
      const n = Number(l.text.match(/\d+$/)?.[0]);
      if (n < at) continue;
      rising.push(l);
      at = n;
    }
    going = rising.length >= (going ? 2 : 5) && rising.length > entries.length * 0.8;
    if (!going) return;
    last = at;
    rising.forEach((l) => (l.role = 'toc'));
  });
}

/** Contents pages: entries with a page number at the right edge. */
function markContents(pages: Line[][]): void {
  let previous = false;
  for (const lines of pages) {
    const titled = lines.some((l) => /^(?:table of contents|contents|list of (?:figures|tables))$/i.test(l.text));
    const numbers = lines.filter((l) => l.role !== 'header' && /^\d{1,3}$/.test(l.text) && !lines.some((o) => o.x0 > l.x1 && Math.abs(o.y - l.y) < 3));
    const entries = numbers.map((n) => lines.filter((l) => l !== n && Math.abs(l.y - n.y) < 3 && l.x1 <= n.x0)).filter((e) => e.length);
    const leaders = lines.filter((l) => /(?:\.\s?){5,}/.test(l.text));
    const active: boolean = titled ? entries.length + leaders.length >= 2 : previous && entries.length + leaders.length >= 5;
    previous = active;
    if (!active) continue;
    numbers.forEach((n) => (n.role = 'toc'));
    entries.flat().forEach((l) => (l.role = 'toc'));
    leaders.forEach((l) => (l.role = 'toc'));
    lines.filter((l) => /^(?:table of contents|contents|list of (?:figures|tables))$/i.test(l.text) || (l.role !== 'toc' && l.words === 0 && /^\d+$/.test(l.text) && l.role !== 'header')).forEach((l) => (l.role = 'toc'));
  }
}

/* ----------------------------------------------------------------- blocks */

/** How often each word appears unbroken, whole and by its hyphenated parts. */
export type Vocabulary = Map<string, number>;

function buildVocabulary(lines: Line[]): Vocabulary {
  const v: Vocabulary = new Map();
  const add = (w: string) => v.set(w, (v.get(w) || 0) + 1);
  for (const l of lines) {
    const words = l.text.toLowerCase().match(/[\p{L}\d]+(?:-[\p{L}\d]+)*-?/gu) || [];
    words.forEach((w, i) => {
      // The last word may be half a word
      if (i === words.length - 1 && w.endsWith('-')) return;
      const clean = w.replace(/-$/, '');
      add(clean);
      if (clean.includes('-')) clean.split('-').forEach(add);
    });
  }
  return v;
}

/** Joins a word broken over two lines, and keeps the hyphen where it belongs ("state-of-the-art"). */
export function joinHyphen(before: string, after: string, vocabulary: Vocabulary): string {
  const left = before.match(/([\p{L}\d]+(?:-[\p{L}\d]+)*)-$/u)?.[1] ?? '';
  const right = after.match(/^[\p{L}\d]+(?:-[\p{L}\d]+)*/u)?.[0] ?? '';
  if (!left || !right) return before + after;
  const kept = before + after;
  const joined = before.slice(0, -1) + after;
  const count = (w: string) => vocabulary.get(w) || 0;
  const l = left.toLowerCase();
  const r = right.split('-')[0];
  // "z-position" can only break after its letter
  if (!/^\p{Ll}/u.test(right) || (l.length === 1 && r.length > 2)) return kept;
  // In a word that already has a hyphen, the last part is mended only when the paper has it whole elsewhere
  if (left.includes('-')) return count(`${l.split('-').pop()}${r}`) && !count(`${l.split('-').pop()}-${r}`) ? joined : kept;
  if (count(`${l}-${r}`) || count(l + r)) return count(`${l}-${r}`) >= count(l + r) ? kept : joined;
  if (l.length > 2 && /^(?:to|of|the|in|and|by|or|on|off|up|out|level|free|based|wise|like|aware|specific|tuned|tuning|end)$/.test(r) && count(l)) return kept;
  // Two real words side by side, such as "higher-capacity"
  return l.length > 3 && r.length > 3 && count(l) && count(r) ? kept : joined;
}

function* toBlocks(pages: Line[][], floats: Float[], sizes: PdfPageText[], pageColumns: Column[][], bodySize: number, vocabulary: Vocabulary): Steps<ReadingBlock[]> {
  const blocks: ReadingBlock[] = [];
  let para: { text: string; page: number; last: Line } | null = null;
  let backMatter = false;
  let headingLine: Line | null = null;
  /** Footnotes wait until the paragraph they interrupt is complete */
  let waiting: ReadingBlock[] = [];
  const flush = () => {
    if (para) {
      const text = tidy(para.text);
      if (text) blocks.push({ kind: 'prose', page: para.page, text, isBackMatter: backMatter });
    }
    para = null;
    blocks.push(...waiting);
    waiting = [];
  };
  // Where section titles are all capitals, the ones in small letters are subsections
  const upper = pages.flat().filter((l) => l.role === 'heading' && /\p{Lu}{4}/u.test(l.text) && !/\p{Ll}/u.test(l.text));
  const capitals = upper.length > 2 ? Math.max(...upper.map((l) => l.size)) : 0;
  const append = (a: string, b: string) => (!a ? b : /\p{L}[−–/]$/u.test(a) && /^\p{L}/u.test(b) ? a + b : /[\p{L}\d]-$/u.test(a) ? joinHyphen(a, b, vocabulary) : `${a} ${b}`);

  for (const [p, lines] of pages.entries()) {
    const columns = pageColumns[p];
    const leading = lineLeading(lines, bodySize);
    for (const l of lines) {
      if (l.role === 'heading') {
        const prev = blocks[blocks.length - 1];
        if (!para && prev?.kind === 'heading' && prev.page === l.page && !NUMBERED_HEADING.test(l.text) && !NAMED_HEADING.test(l.text) && !NAMED_HEADING.test(prev.text) && (l.bold || (l.styled && l.font === headingLine?.font && headingLine.y - l.y < l.size * 1.5)) && headingLine && headingStyle(l) === headingStyle(headingLine) && /\p{Ll}/u.test(l.text) === /\p{Ll}/u.test(headingLine.text)) {
          prev.text = `${prev.text} ${l.text}`;
          continue;
        }
        flush();
        headingLine = l;
        const number = l.text.match(/^([A-Z]|\d+)((?:\.\d+)*)(?=[.\s])/);
        const level = number ? (number[2].match(/\./g)?.length ?? 0) + 1 : capitals && /\p{Ll}/u.test(l.text) && l.size <= capitals && !NAMED_HEADING.test(l.text) ? 2 : 1;
        // Subsections of the back matter belong to it
        backMatter = BACK_MATTER.test(l.text) || (backMatter && level > 1 && !number);
        blocks.push({ kind: 'heading', page: l.page, text: l.text, level, isBackMatter: backMatter });
      } else if (l.role === 'equation') {
        // The paragraph goes on after the equation, but the equation comes first
        const held = waiting;
        waiting = [];
        flush();
        waiting = held;
        const next = equationBlock(l, sizes[p], backMatter);
        const before = blocks[blocks.length - 1];
        // The second line of an equation that is shown as a picture belongs to the same picture
        if (before?.kind === 'equation' && !before.tex && !next.tex && before.label === 'Equation' && before.page === next.page && before.box && next.box
          && Math.abs(before.box[1] + before.box[3] - next.box[1]) < 0.02 && before.box[0] < next.box[0] + next.box[2] && next.box[0] < before.box[0] + before.box[2]) {
          const x = Math.min(before.box[0], next.box[0]);
          const right = Math.max(before.box[0] + before.box[2], next.box[0] + next.box[2]);
          Object.assign(before, { text: `${before.text} ${next.text}`, label: next.label, box: [x, before.box[1], right - x, next.box[1] + next.box[3] - before.box[1]] });
        } else blocks.push(next);
      } else if (l.role === 'footnote') {
        const prev = waiting[waiting.length - 1];
        const { display } = lineText(l);
        if (startsWithMark(l) || !prev) {
          const mark = l.text.match(/^([∗*†‡§¶‖]|\d{1,2})/)?.[1] ?? '';
          const body = mark ? display.replace(/^\$?\^?\{?\s*([∗*†‡§¶‖]|\d{1,2})\s*\}?\$?\s*/, '') : display;
          waiting.push({ kind: 'footnote', page: l.page, text: body, label: mark.replace('∗', '*'), isBackMatter: backMatter });
        } else prev.text = append(prev.text, display);
      } else if (l.role === 'body') {
        let { display } = lineText(l);
        if (l.opensAbstract) {
          flush();
          blocks.push({ kind: 'heading', page: l.page, text: 'Abstract', level: 1, isBackMatter: false });
        }
        const opening = p === 0 && !blocks.some((b) => b.kind === 'heading') && display.match(/^(abstract|summary)\s*[:.—–-]+\s*(?=\S)/i);
        if (opening) {
          flush();
          blocks.push({ kind: 'heading', page: l.page, text: 'Abstract', level: 1, isBackMatter: false });
          display = display.slice(opening[0].length);
        }
        if (!display) continue;
        const cur = para as { text: string; page: number; last: Line } | null;
        if (cur && startsParagraph(l, cur.last, columns, pageColumns[cur.last.page - (sizes[0]?.pageNumber ?? 1)] ?? columns, leading, cur.text)) flush();
        const open = para as { text: string; page: number; last: Line } | null;
        if (open) {
          open.text = append(open.text, display);
          open.last = l;
        } else para = { text: display, page: l.page, last: l };
      }
    }
    yield;
  }
  flush();
  placeFloats(blocks, floats, append);
  return blocks.map((b) => ({ ...b, text: tidy(b.text) }));
}

function startsParagraph(l: Line, prev: Line, columns: Column[], prevColumns: Column[], leading: number, soFar: string): boolean {
  if (l.term) return true;
  if (prev.term && Math.abs(prev.y - l.y) < 2) return false;
  const listed = l.x0 >= columns[l.col].x0 - 2;
  if (listed && /^([•◦▪‣●■]|[-–—*]\s)/.test(l.text) && !/^[-–]\s?\d/.test(l.text)) return true;
  // "3) and" or "t. The" can also be the middle of a sentence
  if (listed && /^\(?(?:\d{1,2}|[a-z]|[ivx]{1,4})[.)]\s/.test(l.text) && /(?:[.!?:;,]["”’)\]]*|\b(?:and|or))$/.test(soFar.trim())) return true;
  // Nor does a figure in the middle of a sentence end the paragraph
  if (/\p{Ll},$/u.test(soFar.trim()) && /^\p{Ll}{2}/u.test(l.text) && l.x0 < columns[l.col].x0 + 3) return false;
  const sentenceOver = /[.!?:]["”’)\]]*(?:\$[^$]*\$|\^[\d,\s−–-]+)?$/.test(soFar.trim());
  const indent = l.x0 - columns[l.col].x0;
  const indented = indent > l.size * 0.7 && indent < l.size * 4;
  // A sentence that a table or a column break interrupted goes on
  if (/[\p{L}\d,;]$/u.test(soFar.trim()) && /^\p{Ll}/u.test(l.text) && Math.abs(l.size - prev.size) < 0.6 && indent < l.size * 0.7 && prev.x1 > prevColumns[prev.col].x1 - prev.size * 3) return false;
  if (l.page === prev.page && l.col === prev.col) {
    const gap = prev.y - l.y;
    if (gap < 0) return sentenceOver;
    // Tall inline fractions push lines apart, so a wide gap only counts after a full stop
    if (gap > leading * 1.28 && sentenceOver) return true;
    if (gap > leading * 2.4) return true;
    if (Math.abs(l.size - prev.size) > 0.9) return true;
    const prevIndent = prev.x0 - columns[prev.col].x0;
    if (indented && prevIndent < l.size * 0.5 && sentenceOver) return true;
    const prevShort = prev.x1 < prevColumns[prev.col].x1 - prev.size * 3;
    return prevShort && sentenceOver && l.x0 <= prev.x0 + 1;
  }
  return sentenceOver && (indented || prev.x1 < prevColumns[prev.col].x1 - prev.size * 3 || /^\p{Lu}/u.test(l.text) && prev.x1 < prevColumns[prev.col].x1 - prev.size);
}

/** Symbols that a publisher drew as shapes, which the text of the page doesn't contain. */
function drawnSymbols(l: Line): PdfGraphic[] {
  return l.sheet.graphics.filter((g) => !g.image && g.x0 > l.x0 - l.size && g.x1 < l.x1 + l.size && g.y0 > l.bottom - l.size * 0.5 && g.y1 < l.top + l.size * 0.5
    && (g.y1 - g.y0 > 1.6 ? g.x1 - g.x0 > 1 : g.x1 - g.x0 < l.size * 0.9 && g.x1 - g.x0 > l.size * 0.35 && !hasInkAround(g, l)));
}

/** A fraction or root bar has something set close above or below it; a drawn minus sign does not. */
function hasInkAround(g: PdfGraphic, l: Line): boolean {
  return l.items.some((it) => it.str.trim() && it.x < g.x1 && it.x + it.width > g.x0 && Math.abs(it.y - g.y0) < it.size * 1.6);
}

function equationBlock(l: Line, page: PdfPageText, isBackMatter: boolean): ReadingBlock {
  const drawn = drawnSymbols(l);
  // The number is shown next to the picture, so it stays out of it
  const formula = l.parts?.filter((q) => !(q.x1 > l.x1 - 1 && q.text.replace(/\s/g, '') === q.text.match(EQ_NUMBER)?.[0].replace(/\s/g, ''))) ?? [];
  const art = drawn.reduce((a: Rect, g) => union(a, g), extent(formula.length ? formula : [l]));
  const number = l.text.match(EQ_NUMBER)?.[0].replace(/\s/g, '');
  const pad = l.size * 0.45;
  return {
    kind: 'equation',
    page: l.page,
    text: l.text,
    label: number ? `Equation ${number}` : 'Equation',
    tex: (drawn.length ? null : displayTex(l)) ?? undefined,
    box: toBox(page, art.x0 - pad, art.y1 + pad, art.x1 + pad, art.y0 - pad),
    isBackMatter,
  };
}

/** The reference list, one string per entry. */
function readReferences(pages: Line[][], vocabulary: Vocabulary): string[] {
  const entries: string[] = [];
  const lines = pages.flat().filter((l) => l.role === 'references' && !REFERENCES.test(l.text));
  const numbered = lines.filter((l) => /^(?:\[[^\]]{1,12}\]|\(\d{1,3}\)|\d{1,3}\.)\s/.test(l.text)).length > 2;
  let left = Infinity;
  for (const l of lines) {
    const starts = numbered ? /^(?:\[[^\]]{1,12}\]|\(\d{1,3}\)|\d{1,3}\.)\s/.test(l.text) : l.x0 < left + 2 && /[.\d]$/.test(entries[entries.length - 1] ?? '.');
    if (starts || !entries.length) entries.push(l.text);
    else {
      const last = entries[entries.length - 1];
      entries[entries.length - 1] = /[\p{L}\d]-$/u.test(last) ? joinHyphen(last, l.text, vocabulary) : `${last} ${l.text}`;
    }
    left = l.x0;
  }
  return entries;
}

/** Puts each float after the paragraph that first mentions it, else at the end of its own page. */
function placeFloats(blocks: ReadingBlock[], floats: Float[], append: (a: string, b: string) => string): void {
  const seen = new Map<string, number>();
  for (const f of floats) {
    // "Table 1 (continued)" on the next page is a picture of its own
    if (f.label && seen.has(f.label) && (!f.box || seen.get(f.label) === f.page)) continue;
    seen.set(f.label, f.page);
    const caption = f.caption.reduce((s, l) => append(s, lineText(l).display), '');
    const block: ReadingBlock = { kind: f.kind, page: f.page, text: caption, label: f.label, box: f.box };
    const [word, num] = f.label.split(' ');
    const names = word === 'Figure' ? 'Fig(?:ure|s|ures)?\\.?' : word === 'Table' ? 'Tab(?:le|les|s)?\\.?' : word;
    const mention = new RegExp(`\\b${names}\\s*(?:\\d+\\w?\\s*(?:,|and|–|-)\\s*)*${num?.replace(/\./g, '\\.')}(?![\\d.]*\\d)`, 'i');
    let at = !num ? -1 : blocks.findIndex((b) => (b.kind === 'prose' || b.kind === 'footnote') && mention.test(b.text));
    if (at < 0) for (let i = 0; i < blocks.length; i++) if (blocks[i].page <= f.page && !['figure', 'table'].includes(blocks[i].kind)) at = i;
    // An equation that finishes the sentence stays attached to it
    while (blocks[at + 1] && (blocks[at + 1].kind === 'figure' || blocks[at + 1].kind === 'table')) at++;
    block.isBackMatter = blocks[at]?.isBackMatter;
    blocks.splice(at + 1, 0, block);
  }
}

const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/\s+([,.;:!?)\]])/g, '$1').replace(/([([])\s+/g, '$1').trim();

/* ------------------------------------------------------------------ maths */

function barsNear(l: Line): Bar[] {
  return l.sheet.graphics
    .filter((g) => !g.image && g.y1 - g.y0 < 1.6 && g.x1 - g.x0 > 1.5 && g.x0 > l.x0 - 4 && g.x1 < l.x1 + 6 && g.y0 > l.bottom - 3 && g.y1 < l.top + 5)
    .map((g) => ({ x0: g.x0, x1: g.x1, y: (g.y0 + g.y1) / 2 }));
}

/** Writes one line with its mathematics as `$TeX$`, scripts, roots and small fractions included. */
function lineText(l: Line): { display: string } {
  type Part = { math: boolean; items: PdfTextItem[]; space: boolean; note?: boolean };
  const parts: Part[] = [];
  const items = l.items;
  let end: number | null = null;
  let pendingSpace = false;
  let out = '';
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const s = decodeBig(it);
    if (!s.trim() && !/[\u0000-\u001f]/.test(s.replace(/\s/g, ''))) {
      pendingSpace = pendingSpace || it.width > 0;
      end = Math.max(end ?? 0, it.x + it.width);
      continue;
    }
    const ink = previousInk(items, i);
    // A script sits close to its letter, whatever space the PDF reports between them
    const script = it.size < l.size * 0.88 && Math.abs(it.y - l.y) > l.size * 0.06 && ink !== undefined && ink.size > l.size * 0.88 && it.x - (ink.x + ink.width) < l.size * 0.3;
    const space = !script && (pendingSpace || (end !== null && it.x - end > l.size * 0.16));
    pendingSpace = false;
    const dy = it.y - l.y;
    const small = it.size < l.size * 0.88;
    const raised = small && dy > l.size * 0.18;
    const prev = ink;
    const cur = parts[parts.length - 1];
    // A raised number after a word or full stop is a footnote mark; after mathematics it is a power
    const next = nextInk(items, i);
    const overDenominator = next && next.size < l.size * 0.88 && next.y < l.y && next.x < it.x + it.width;
    const noteMark = raised && /^(?:[\d∗*†‡§¶,\s]+|\d[\d,\s−–-]*)$/.test(s) && !overDenominator && !(prev && isMathItem(prev)) && !(cur?.math && prev && (prev.size < l.size * 0.88 || /[\d)\]]$/.test(prev.str.trim())));
    const mathy = !noteMark && ((small && Math.abs(dy) > l.size * 0.06) || isMathItem(it) || (cur?.math ? continuesMath(it, items, i, l.size) : opensMath(it, items, i)));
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
    const close = last?.str.trimEnd().match(/[,.;:]+$/)?.[0];
    if (close) {
      trail = close;
      glyphs = [...glyphs.slice(0, -1), { ...last, str: last.str.trimEnd().slice(0, -close.length) }];
    }
    const ink = glyphs.filter((g) => g.str.trim() || /[\u0000-\u001f]/.test(g.str));
    const core = ink.map((g) => decodeBig(g)).join('');
    if (lead) out = out.replace(/\s+$/, '');
    if (!ink.length) out += lead.trim() + trail;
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
        out += /[∑∏∫√⋃⋂\u0300-\u036f]/.test(chars) ? `${lead}${word}${chars}${trail}` : `${lead}$${base}\\text{${chars}}$${trail}`;
      } else out += `${lead}$${base}${base ? tex.replace(/^\{\}/, '') : tex}$${trail}`;
    }
  }
  // "<S>" is an average
  return { display: tidy(out.replace(/\$<\$\s*(\p{L}{1,3})\s*\$>\$/gu, '$\\langle $1\\rangle$')) };
}

function previousInk(items: PdfTextItem[], i: number): PdfTextItem | undefined {
  for (let j = i - 1; j >= 0; j--) if (items[j].str.trim()) return items[j];
  return undefined;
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
function displayTex(l: Line): string | null {
  const parts = l.parts ?? [l];
  const items = parts.flatMap((p) => p.items).filter((it) => it.str.trim() || /[\u0000-\u001f]/.test(it.str));
  // The number at the right edge is a label, not mathematics
  const right = [...items].sort((a, b) => b.x - a.x);
  let number: PdfTextItem[] = [];
  for (let n = 1; n <= Math.min(5, right.length); n++) {
    const tail = right.slice(0, n).sort((a, b) => a.x - b.x);
    if (/^\((?:[A-Z]\.?)?\d+(?:\.\d+)*[a-z]?\)$/.test(tail.map((t) => t.str.trim()).join(''))) number = tail;
  }
  const rest = items.filter((it) => !number.includes(it));
  if (rest.length < 2) return null;
  const tex = layoutTex(rest, barsNear(l));
  return tex && tex.length > 3 ? tex.replace(/(?:\\quad\s*)+$/, '').replace(/\s*[,.]\s*$/, '') : null;
}

/* ------------------------------------------------------------------ audit */

function audit(pages: PdfPageText[], raw: Line[][], ordered: Line[][]): ReadingDocument['audit'] {
  const leftOut: Record<string, number> = {};
  const names: Partial<Record<Role, string>> = {
    header: 'page numbers and running headers',
    front: 'title and authors',
    float: 'inside figures and tables',
    toc: 'table of contents',
    references: 'references',
    equation: 'displayed equations',
  };
  let readWords = 0;
  let counted = 0;
  const used = new Set<PdfTextItem>();
  const count = (l: Line) => {
    l.items.forEach((it) => used.add(it));
    const n = countWords(l.text);
    counted += n;
    const name = names[l.role];
    if (name) leftOut[name] = (leftOut[name] || 0) + n;
    else readWords += n;
  };
  ordered.flat().forEach(count);
  raw.flat().filter((l) => (l.role === 'header' || l.role === 'toc') && !used.has(l.items[0])).forEach(count);
  let margin = 0;
  let lost = 0;
  for (const p of pages)
    for (const it of p.items) {
      if (!it.str.trim() || used.has(it)) continue;
      if (it.rotated) margin += countWords(it.str);
      else lost += countWords(it.str);
    }
  if (margin) leftOut['rotated margin text'] = margin;
  return { source: 'pdf', totalWords: counted + margin + lost, readWords, leftOut, unaccounted: lost };
}
