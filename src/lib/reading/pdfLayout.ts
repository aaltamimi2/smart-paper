import { countWords, type ReadingBlock, type ReadingDocument } from './blocks.ts';
import { mentionOf } from './mentions.ts';
import { assignColumns, type Column, findColumns, lineLeading } from './pdfColumns.ts';
import { mergeEquations } from './pdfEquations.ts';
import { isLoneLabel } from './pdfCaptions.ts';
import { findFloats } from './pdfFloats.ts';
import { markAffiliations, markFrontMatter } from './pdfFront.ts';
import { headingStyle, markContentsRuns, markHeadings } from './pdfHeadings.ts';
import { markJournalFurniture, markSecondPage, openingPage, withoutMastheads } from './pdfJournal.ts';
import { BACK_MATTER, buildLines, EQ_NUMBER, extent, type Float, type Line, makeLine, mostOf, NAMED_HEADING, NUMBERED_HEADING, type PdfGraphic, type PdfPageText, type PdfTextItem, type Rect, REFERENCES, startsWithMark, toBox, union } from './pdfLines.ts';
import { markReferences, readReferences } from './pdfReferences.ts';
import { splitRunIns } from './pdfRunIn.ts';
import { readPdfTable } from './pdfTable.ts';
import { displayTex, lineText, tidy } from './pdfText.ts';
import { allAtOnce, type Steps } from './steps.ts';

/**
 * Rebuilds the reading order of a PDF from its positioned text.
 *
 * The central rule: every piece of text on a page gets exactly one role. It is read (heading,
 * prose, caption, footnote), shown as a picture (equation, figure, table), or left out for a
 * named reason (page number, running header, references). What no rule claimed is counted at the end.
 */

export const readPdfLayout = (pages: PdfPageText[]): ReadingDocument => allAtOnce(pdfLayoutSteps(pages));

export function* pdfLayoutSteps(pages: PdfPageText[]): Steps<ReadingDocument> {
  const { pageLines, ordered, floats, pageColumns, bodySize, title, authors, opening } = yield* analyse(pages);
  const vocabulary = buildVocabulary(pageLines.flat());
  yield;
  const blocks = yield* toBlocks(ordered, floats, pages, pageColumns, bodySize, vocabulary, opening);
  for (const b of blocks) {
    if (b.kind !== 'table') continue;
    b.cells = cellsOf(b, pages);
    yield;
  }
  return { title, authors, blocks, references: readReferences(ordered, (a, b) => joinHyphen(a, b, vocabulary)), audit: { unaccounted: unaccountedWords(pages, pageLines, ordered) } };
}

function cellsOf(table: ReadingBlock, pages: PdfPageText[]): ReadingBlock['cells'] {
  const page = pages.find((p) => p.pageNumber === table.page);
  return (page && table.box && readPdfTable(page, table.box, (items) => lineText(makeLine(items, page)))) || null;
}

function* analyse(printed: PdfPageText[]) {
  const pages = withoutMastheads(printed);
  const pageLines: Line[][] = [];
  for (const page of pages) {
    pageLines.push(buildLines(page));
    yield;
  }
  const all = pageLines.flat();
  const sizes = new Map<number, number>();
  // The list of references is in small print, and can hold more words than the text itself
  const list = all.map((l) => REFERENCES.test(l.text)).lastIndexOf(true);
  for (const l of list > all.length * 0.3 ? all.slice(0, list) : all) sizes.set(l.size, (sizes.get(l.size) || 0) + l.text.length * (l.words > 2 ? 1 : 0.1));
  // So can the captions and the methods
  const most = Math.max(0, ...sizes.values());
  const bodySize = Math.max(0, ...[...sizes].filter(([, n]) => n > most * 0.4).map(([size]) => size)) || 10;

  const bodyFont = mostOf(all.filter((l) => Math.abs(l.size - bodySize) < 0.6 && l.words > 2), (l) => l.font, (l) => l.text.length);
  for (const l of all) l.styled = l.font !== bodyFont && l.math < 0.3;

  markRunningHeaders(pages, pageLines);
  const opening = openingPage(pages, pageLines);
  const hasSideColumn = pages[opening] ? markJournalFurniture(pages[opening], pageLines[opening], bodySize) : false;
  if (pages[opening + 1]) markSecondPage(pages[opening + 1], pageLines[opening + 1], bodySize, hasSideColumn);
  markContentsRuns(pageLines);

  const votes = pages.map((p, i) => findColumns(pageLines[i], p, bodySize, null));
  const two = votes.filter((v) => v === 2).length;
  const prior = two > pages.length / 2 ? 2 : null;

  const floats: Float[] = [];
  const ordered: Line[][] = [];
  const pageColumns: Column[][] = [];
  for (const [i, page] of pages.entries()) {
    const live = pageLines[i].filter((l) => l.role === 'body');
    const notices = pageLines[i].filter((l) => l.isNotice);
    const cols = findColumns([...live, ...notices], page, bodySize, prior);
    const columns = assignColumns(live, page, cols, bodySize);
    pageColumns.push(columns);
    if (i === opening) markLabels(live);
    const leading = lineLeading(live, bodySize);
    floats.push(...findFloats(live, page, columns, bodySize, leading, floats, notices));
    const merged = mergeEquations(joinStrays(live), columns, bodySize, leading);
    markFootnotes(merged, bodySize);
    const inOrder = readingOrder(merged);
    markTerms(inOrder);
    ordered.push(inOrder);
    yield;
  }

  joinFacingPages(floats, pages);
  joinPicturesAtEnd(floats);

  // A paragraph line that begins "Table 1." repeats a label that has its own caption elsewhere
  const isLikeText = (f: Float) => f.caption[0].font === bodyFont && Math.abs(f.caption[0].size - bodySize) < 0.6;
  for (const f of floats.filter((q) => q.label && (!q.box || isLikeText(q)))) {
    // A video is named in a list, without a still from it
    const isListed = /^Video/.test(f.label) && !f.box;
    if (!isListed && !floats.some((o) => o !== f && o.label === f.label && o.box && (!f.box || !isLikeText(o)))) continue;
    [...f.caption, ...f.lines].forEach((l) => (l.role = 'body'));
    floats.splice(floats.indexOf(f), 1);
  }

  const isAbstract = (l: Line) => /^(?:abstract|summary)\s*:?$/i.test(l.text);
  // A long list of authors can go on overleaf, above the abstract
  const above = ordered[opening]?.some(isAbstract) ? 0 : Math.max(0, (ordered[opening + 1] ?? []).findIndex(isAbstract));
  const { title, authors: names } = markFrontMatter((ordered[opening] || []).filter((l) => !l.inBox), bodySize, pages[opening], ordered[opening + 1]?.slice(0, above));
  if (ordered[opening]) ordered[opening] = asidesFirst(ordered[opening]);
  const authors = names.replace(/[\s,;]+$/, '');
  // A title page of its own: names and addresses go on until the abstract on the next page
  const overleaf = title && !ordered[opening].some(isAbstract) ? (ordered[opening + 1] ?? []).findIndex((l, i, all) => l.role === 'body' && (isAbstract(l) || (/^(?:abstract|summary)\b/i.test(l.text) && all.slice(0, i).every((o) => o.role !== 'body')))) : -1;
  if (overleaf >= 0) for (const l of [...ordered[opening], ...ordered[opening + 1].slice(0, overleaf)]) if (l.role === 'body' || l.role === 'footnote') l.role = 'front';
  markReferences(ordered, bodySize);
  markAffiliations(ordered);
  splitRunIns(ordered, bodyFont, bodySize);
  markHeadings(ordered, bodySize, pageColumns);

  return { pageLines, ordered, floats, pageColumns, bodySize, title, authors, opening };
}

/** A figure that fills its page can have its caption at the top of the next one. */
function joinFacingPages(floats: Float[], pages: PdfPageText[]): void {
  for (const f of floats.filter((q) => q.kind === 'figure' && q.label && !(q.box && q.up) && !q.beside)) {
    const page = pages.find((p) => p.pageNumber === f.page);
    const before = floats.filter((o) => o.page === f.page - 1);
    const [picture] = before;
    if (!page || f.caption[0].y < page.height * 0.8 || before.length !== 1 || (picture.label && (picture.label !== f.label || !/\bnext page\b/i.test(picture.caption.map((l) => l.text).join(' ')))) || picture.kind !== 'figure' || !picture.box || picture.box[3] < 0.35) continue;
    // What stands under the caption was not its figure: a table, or the first words of the text
    if (f.box && f.lines.length > 5) {
      const table: Float = { kind: 'table', label: '', page: f.page, caption: [], lines: f.lines, col: f.col, box: f.box };
      table.lines.forEach((l) => (l.float = table));
      floats.push(table);
    } else f.lines.forEach((l) => (l.role = 'body'));
    Object.assign(f, { box: picture.box, page: picture.page, lines: picture.lines, up: true });
    picture.lines.forEach((l) => (l.float = f));
    // "Legend on next page."
    picture.caption.forEach((l) => (l.role = 'margin'));
    floats.splice(floats.indexOf(picture), 1);
  }
}

/** A manuscript can give the captions in its text and the pictures at its end, each with its number alone. */
function joinPicturesAtEnd(floats: Float[]): void {
  for (const f of floats.filter((q) => q.kind === 'figure' && q.label && !q.box)) {
    const picture = floats.find((o) => o !== f && o.label === f.label && o.box && o.page > f.page && isLoneLabel(o));
    if (!picture) continue;
    f.lines.forEach((l) => (l.role = 'body'));
    Object.assign(f, { box: picture.box, page: picture.page, lines: picture.lines, up: true });
    picture.lines.forEach((l) => (l.float = f));
    picture.caption.forEach((l) => (l.role = 'margin'));
    floats.splice(floats.indexOf(picture), 1);
  }
}

/** A box beside the text of the first page, such as "Significance", would cut a paragraph in two. */
function asidesFirst(lines: Line[]): Line[] {
  const aside = lines.filter((l) => l.inBox === 'beside' && l.role === 'body');
  if (!aside.length) return lines;
  if (/^significance(?: statement)?$/i.test(aside[0].text)) aside[0].runIn = true;
  const rest = lines.filter((l) => !aside.includes(l));
  const at = rest.findIndex((l) => l.opensAbstract || (l.role === 'body' && (/^abstract\b/i.test(l.text) || l.words > 3)));
  return [...rest.slice(0, Math.max(0, at)), ...aside, ...rest.slice(Math.max(0, at))];
}

/** A list of symbols: short words down the left, each with its meaning at the same distance to the right. */
function markTerms(lines: Line[]): void {
  const rows = lines.flatMap((l) => {
    const meaning = l.role === 'body' && l.text.length <= 18 ? lines.find((o) => o !== l && o.role === 'body' && o.col === l.col && Math.abs(o.y - l.y) < 2 && o.x0 > l.x1 + l.size * 1.2) : undefined;
    return meaning ? [{ l, meaning }] : [];
  });
  for (const r of rows) r.l.term = rows.filter((o) => Math.abs(o.meaning.x0 - r.meaning.x0) < 2 && Math.abs(o.l.x0 - r.l.x0) < 2).length >= 5;
}

/** "ABSTRACT" in the first line of its text, with a space behind it as wide as between two columns */
function markLabels(lines: Line[]): void {
  for (const l of lines) {
    if (!/^(?:abstract|summary|(?:statement of )?significance(?: statement)?)\s*[:.]?$/i.test(l.text)) continue;
    const text = lines.find((o) => o.words > 2 && Math.abs(o.y - l.y) < l.size * 0.3 && o.x0 > l.x1 && o.x0 - l.x1 < l.size * 4);
    const isWrapped = text && lines.some((o) => o.words > 2 && o.y < l.y - 1 && l.y - o.y < l.size * 1.8 && o.x0 < l.x1 && o.x1 > text.x0);
    if (isWrapped) Object.assign(l, { col: text.col, runIn: true });
  }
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
      // "2 of 3 https://doi.org/…", in papers too short for it to repeat
      else if (outermost && (/^(\d+) of (\d+)\b|\b(\d+) of (\d+)$/.exec(l.text)?.slice(1).filter(Boolean).join() === `${i + 1},${pages.length}` || /^PNAS (?:19|20)\d\d Vol\. \d/.test(l.text))) l.role = 'header';
      // "Figure 4" and "Figure 5" at the top of pages that each hold one figure
      else if (/^(?:figure|fig\.|scheme|table)\s*\d+[a-z]?$/i.test(l.text)) continue;
      else if (repeats(l) >= Math.min(3, Math.max(2, pages.length)) && l.text.length < 160) l.role = 'header';
      else if (/^(arXiv:\d|preprint\b|under review\b|published as\b|copyright\b|©|\d+(?:st|nd|rd|th) conference\b)/i.test(l.text) && (i === 0 || outermost)) l.role = 'header';
      else if (i === 0 && lines.some((o) => /^(?:copyright\b|©)/i.test(o.text) && o.y > l.y && o.y - l.y < l.size * 1.6 && Math.abs(o.size - l.size) < 0.6 && o.x0 < l.x1 && o.x1 > l.x0)) l.role = 'header';
    }
  });
}

/** Puts small pieces that a page sets apart back into their line: the number of a footnote, and what stands under a fraction */
function joinStrays(lines: Line[]): Line[] {
  const out = [...lines];
  const into = (l: Line, stray: Line, at: number) => {
    const { page, col, role } = l;
    out[out.indexOf(l)] = Object.assign(makeLine([...l.items.slice(0, at), ...stray.items, ...l.items.slice(at)], l.sheet), { page, col, role, styled: l.styled });
    out.splice(out.indexOf(stray), 1);
  };
  const isUnderBar = (l: Line) => l.sheet.graphics.some((b) => !b.image && b.y1 - b.y0 < 1.6 && b.x0 < l.x0 + 2 && b.x1 > l.x1 - 2 && b.x1 - b.x0 < l.size * 12 && b.y0 > l.y && b.y0 - l.top < l.size * 0.6);
  for (const stray of lines.filter((l) => l.role === 'body' && !l.words && l.text.length < 6)) {
    const near = out.filter((l) => l !== stray && l.role === 'body' && l.col === stray.col && l.words > 1 && stray.size < l.size * 0.88);
    const note = /^(?:\d{1,2}|[∗*†‡§¶])$/.test(stray.text) && near.find((l) => l.x0 > stray.x1 && l.x0 - stray.x1 < l.size * 2 && stray.y > l.y && stray.y - l.y < l.size * 0.6);
    const fraction = near.find((l) => stray.x0 > l.x0 && stray.x1 < l.x1 + 3 && stray.y < l.y && stray.top > l.bottom && isUnderBar(stray));
    if (note) into(note, stray, 0);
    else if (fraction) into(fraction, stray, fraction.items.filter((it) => it.x < stray.x1).length);
  }
  return out;
}

function markFootnotes(lines: Line[], bodySize: number): void {
  for (const col of [0, 1, 2]) {
    const inCol = lines.filter((l) => l.col === col && l.role !== 'header').sort((a, b) => a.y - b.y);
    let i = 0;
    const found: Line[] = [];
    // An abstract in small print spans the columns that go on below it
    const isPastText = (l: Line) => col === 0 && lines.some((o) => o.col !== 0 && o.role === 'body' && o.words > 2 && o.size >= bodySize * 0.95 && o.y < l.y);
    while (i < inCol.length && !isPastText(inCol[i]) && (inCol[i].role === 'body' || inCol[i].role === 'equation') && inCol[i].size < bodySize * 0.95 && inCol[i].size > bodySize * 0.6) found.push(inCol[i++]);
    // A footnote starts with a small raised mark; anything above the first one is not a footnote
    while (found.length && !startsWithMark(found[found.length - 1])) found.pop();
    if (found.length) found.forEach((l) => (l.role = 'footnote'));
  }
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

/** How often each word appears unbroken, whole and by its hyphenated parts. */
type Vocabulary = Map<string, number>;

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
function joinHyphen(before: string, after: string, vocabulary: Vocabulary): string {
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

type Paragraph = { text: string; page: number; last: Line };

function* toBlocks(pages: Line[][], floats: Float[], sizes: PdfPageText[], pageColumns: Column[][], bodySize: number, vocabulary: Vocabulary, first: number): Steps<ReadingBlock[]> {
  const blocks: ReadingBlock[] = [];
  let para: Paragraph | null = null;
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
        if (!para && !l.runIn && !headingLine?.runIn && prev?.kind === 'heading' && prev.page === l.page && !NUMBERED_HEADING.test(l.text) && !NAMED_HEADING.test(l.text) && !NAMED_HEADING.test(prev.text) && (l.bold || (l.styled && l.font === headingLine?.font && headingLine.y - l.y < l.size * 1.5)) && headingLine && headingStyle(l) === headingStyle(headingLine) && /\p{Ll}/u.test(l.text) === /\p{Ll}/u.test(headingLine.text)) {
          prev.text = append(prev.text, l.text);
          continue;
        }
        // Some authors write it at the start of their text too
        if (!para && prev?.kind === 'heading' && /^abstract$/i.test(prev.text) && /^abstract$/i.test(l.text)) continue;
        flush();
        headingLine = l;
        const number = l.text.match(/^([A-Z]|\d+)((?:\.\d+)*)(?=[.\s])/);
        const level = number ? (number[2].match(/\./g)?.length ?? 0) + 1 : l.runIn ? 3 : capitals && /\p{Ll}/u.test(l.text) && l.size <= capitals && !NAMED_HEADING.test(l.text) ? 2 : 1;
        // Subsections of the back matter belong to it
        backMatter = BACK_MATTER.test(l.text) || (backMatter && level > 1 && !number);
        // Physical Review sets "Introduction—" on the first line of the section
        blocks.push({ kind: 'heading', page: l.page, text: l.text.replace(/\.?\s*[—–]+$/, ''), level, isBackMatter: backMatter });
      } else if (l.role === 'equation') {
        // The paragraph goes on after the equation, but the equation comes first
        const held = waiting;
        waiting = [];
        flush();
        waiting = held;
        const next = equationBlock(l, sizes[p], backMatter);
        const before = blocks[blocks.length - 1];
        const overlap = before?.box && next.box ? before.box[1] + before.box[3] - next.box[1] : 0;
        // The second line of an equation that is shown as a picture belongs to the same picture. So do two equations
        // of which one reaches into the other, as each would be cut by the edge of its own
        if (before?.kind === 'equation' && !before.tex && !next.tex && before.page === next.page && before.box && next.box
          && Math.abs(overlap) < 0.02 && (before.label === 'Equation' || overlap * sizes[p].height > l.size) && before.box[0] < next.box[0] + next.box[2] && next.box[0] < before.box[0] + before.box[2]) {
          const x = Math.min(before.box[0], next.box[0]);
          const right = Math.max(before.box[0] + before.box[2], next.box[0] + next.box[2]);
          Object.assign(before, { text: `${before.text} ${next.text}`, label: next.label, box: [x, before.box[1], right - x, next.box[1] + next.box[3] - before.box[1]] });
        } else blocks.push(next);
      } else if (l.role === 'footnote') {
        const prev = waiting[waiting.length - 1];
        const display = lineText(l);
        if (startsWithMark(l) || !prev) {
          const mark = l.text.match(/^([∗*†‡§¶‖]|\d{1,2})/)?.[1] ?? '';
          const body = mark ? display.replace(/^\$?\^?\{?\s*([∗*†‡§¶‖]|\d{1,2})\s*\}?\$?\s*/, '') : display;
          waiting.push({ kind: 'footnote', page: l.page, text: body, label: mark.replace('∗', '*'), isBackMatter: backMatter });
        } else prev.text = append(prev.text, display);
      } else if (l.role === 'body') {
        let display = lineText(l);
        if (l.opensAbstract) {
          flush();
          blocks.push({ kind: 'heading', page: l.page, text: 'Abstract', level: 1, isBackMatter: false });
        }
        const opening = p === first && !blocks.some((b) => b.kind === 'heading') && (display.match(/^(abstract|summary)\s*[:.—–-]+\s*(?=\S)/i) ?? (opensWithLabel(l) && display.match(/^(abstract|summary)\s+(?=[\p{L}\d])/iu)));
        if (opening) {
          flush();
          blocks.push({ kind: 'heading', page: l.page, text: 'Abstract', level: 1, isBackMatter: false });
          display = display.slice(opening[0].length);
        }
        const significance = p === first && l.inBox && display.match(/^SIGNIFICANCE\s+(?=\p{Lu})/u);
        if (significance) {
          flush();
          blocks.push({ kind: 'heading', page: l.page, text: 'Significance', level: 1, isBackMatter: false });
          display = display.slice(significance[0].length);
        }
        if (!display) continue;
        const cur = para as Paragraph | null;
        if (cur && startsParagraph(l, cur.last, columns, pageColumns[cur.last.page - sizes[0].pageNumber] ?? columns, leading, cur.text)) flush();
        const open = para as Paragraph | null;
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

/** "ABSTRACT We found …" and "Abstract We found …", with the first word in a typeface of its own */
function opensWithLabel(l: Line): boolean {
  if (/^(?:ABSTRACT|SUMMARY)\s+\p{Lu}[\p{Ll}\s]/u.test(l.text)) return true;
  const [label, ...rest] = l.items.filter((it) => it.str.trim());
  return /^(?:abstract|summary)$/i.test(label.str.trim()) && rest.length > 0 && (label.font !== rest[0].font || Math.abs(label.size - rest[0].size) > 0.6);
}

/** Symbols that a publisher drew as shapes, which the text of the page doesn't contain. */
function drawnSymbols(l: Line): PdfGraphic[] {
  return l.sheet.graphics.filter((g) => !g.image && g.x0 > l.x0 - l.size && g.x1 < l.x1 + l.size && g.y0 > l.bottom - l.size * 0.5 && g.y1 < l.top + l.size * 0.5
    && (g.y1 - g.y0 > 1.6 ? g.x1 - g.x0 > 1 || (g.y1 - g.y0 > l.size * 0.6 && g.y1 - g.y0 < l.size * 4) : g.x1 - g.x0 < l.size * 0.9 && g.x1 - g.x0 > l.size * 0.35 && !hasInkAround(g, l)));
}

/** A fraction or root bar has something set close above or below it; a drawn minus sign does not. */
function hasInkAround(g: PdfGraphic, l: Line): boolean {
  return l.items.some((it) => it.str.trim() && it.x < g.x1 && it.x + it.width > g.x0 && Math.abs(it.y - g.y0) < it.size * 1.6);
}

/** Whether a sign that stands in an equation, or touches it, went to another line */
function leavesOut(l: Line, page: PdfPageText): boolean {
  const parts = l.parts ?? [l];
  const own = new Set(parts.flatMap((p) => p.items));
  const sums = [...own].filter((it) => /[∑∏]/.test(it.str));
  return page.items.some((it) => {
    if (own.has(it) || !it.str.trim() || it.rotated) return false;
    // A limit over a sum
    if (it.size < l.size * 0.88 && it.str.trim().length < 8 && it.y > l.bottom && it.y < l.top + l.size && sums.some((s) => it.x + it.width / 2 > s.x && it.x + it.width / 2 < s.x + s.width)) return true;
    const middle = it.y + it.size * 0.25;
    return middle > l.bottom && middle < l.top && it.x < l.x1 + l.size * 0.4 && it.x + it.width > l.x0 - l.size * 0.4;
  });
}

/** The number of an equation in square brackets at the right edge, as PNAS sets it: "[1]" */
function squareNumber(l: Line): PdfTextItem[] {
  const items = (l.parts ?? [l]).flatMap((p) => p.items).filter((it) => it.str.trim()).sort((a, b) => b.x - a.x);
  for (let n = 1; n <= 3 && n < items.length; n++) {
    const tail = items.slice(0, n);
    if (!/^\[[1-9]\d{0,2}[a-z]?\]$/.test([...tail].reverse().map((it) => it.str.trim()).join(''))) continue;
    const row = items.slice(n).filter((it) => Math.abs(it.y - tail[0].y) < l.size * 0.6);
    // Behind a long formula there is little room left
    if (tail[n - 1].x - Math.max(...row.map((it) => it.x + it.width)) > l.size * (n === 1 ? 0.25 : 1)) return tail.reverse();
  }
  return [];
}

function equationBlock(l: Line, page: PdfPageText, isBackMatter: boolean): ReadingBlock {
  const drawn = drawnSymbols(l);
  // The number is shown next to the picture, so it stays out of it
  const isNumber = (q: Line) => q.x1 > l.x1 - 1 && q.text.replace(/\s/g, '') === q.text.match(EQ_NUMBER)?.[0].replace(/\s/g, '');
  const formula = l.parts?.filter((q) => !isNumber(q)) ?? [];
  const art = drawn.reduce((a: Rect, g) => union(a, g), extent(formula.length ? formula : [l]));
  const square = EQ_NUMBER.test(l.text) ? [] : squareNumber(l);
  // A denominator can come after the number that stands above it
  const numbers = l.parts?.filter(isNumber) ?? [];
  const number = (l.text.match(EQ_NUMBER)?.[0] ?? (numbers.length === 1 ? numbers[0].text : square.map((it) => it.str).join('').replace('[', '(').replace(']', ')'))).replace(/\s/g, '');
  const pad = l.size * 0.45;
  return {
    kind: 'equation',
    page: l.page,
    text: l.text,
    label: number ? `Equation ${number}` : 'Equation',
    tex: (drawn.length || leavesOut(l, page) ? null : displayTex(l, square)) ?? undefined,
    box: toBox(page, art.x0 - pad, art.y1 + pad, art.x1 + pad, art.y0 - pad),
    isBackMatter,
  };
}

/** Puts each float after the paragraph that first mentions it, else at the end of its own page. */
function placeFloats(blocks: ReadingBlock[], floats: Float[], append: (a: string, b: string) => string): void {
  const seen = new Map<string, number>();
  for (const f of floats) {
    // "Table 1 (continued)" on the next page is a picture of its own
    if (f.label && seen.has(f.label) && (!f.box || seen.get(f.label) === f.page)) continue;
    seen.set(f.label, f.page);
    const caption = f.caption.reduce((s, l) => append(s, lineText(l)), '');
    const block: ReadingBlock = { kind: f.kind, page: f.page, text: caption, label: f.label, box: f.box };
    const mention = mentionOf(f.label);
    let at = !mention ? -1 : blocks.findIndex((b) => (b.kind === 'prose' || b.kind === 'footnote') && mention.test(b.text));
    if (at < 0) for (let i = 0; i < blocks.length; i++) if (blocks[i].page <= f.page && !['figure', 'table'].includes(blocks[i].kind)) at = i;
    // After the floats already placed there
    while (blocks[at + 1] && (blocks[at + 1].kind === 'figure' || blocks[at + 1].kind === 'table')) at++;
    block.isBackMatter = blocks[at]?.isBackMatter;
    blocks.splice(at + 1, 0, block);
  }
}

/** Words that are in no line with a role */
function unaccountedWords(pages: PdfPageText[], raw: Line[][], ordered: Line[][]): number {
  const used = new Set(ordered.flat().flatMap((l) => l.items.map((it) => it.drawn ?? it)));
  for (const l of raw.flat()) if (['header', 'toc', 'margin', 'front'].includes(l.role) && !used.has(l.items[0])) l.items.forEach((it) => used.add(it.drawn ?? it));
  return pages.flatMap((p) => p.items).filter((it) => !it.rotated && !used.has(it)).reduce((n, it) => n + countWords(it.str), 0);
}
