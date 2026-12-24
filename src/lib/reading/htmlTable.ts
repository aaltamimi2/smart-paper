import { pairFloats } from './floatPairs.ts';
import type { Box, ReadingBlock, ReadingDocument, TableCells } from './blocks.ts';
import { attr, classes, ELEMENT, find, has, isMath, kids, tag } from './dom.ts';
import type { PdfPageText, PdfTextItem } from './pdfLayout.ts';
import { withLaterHeadings } from './pdfTable.ts';
import type { Steps } from './steps.ts';

/**
 * Reads the tables of arXiv's HTML and checks them against the printed page.
 *
 * The HTML says which cell belongs to which heading, which a page can only suggest. But it is made
 * from the source by another program than the PDF, which rounds some numbers differently and loses
 * others. So every number of a row must also stand in that row on the page, or the table is not used.
 */

export interface HtmlTable extends Pick<TableCells, 'rows' | 'headers'> {
  /** What stands in each row in print, where a cell over several rows stands only once */
  printed: PrintedCell[][];
}

interface PrintedCell {
  text: string;
  column: number;
  rows: number;
  columns: number;
}

const isRow = (n: Node) => tag(n) === 'tr' || has(n, 'ltx_tr');
const isCell = (n: Node) => ['td', 'th'].includes(tag(n)) || has(n, 'ltx_td', 'ltx_th');
const isTabular = (n: Node) => has(n, 'ltx_tabular');

/** LaTeX's tables also serve to stack a few words or to hold a rule */
export const isGrid = (n: Node) => find(n, isCell).filter((c) => (c.textContent || '').trim()).length >= 2;

interface Placed extends PrintedCell {
  node: Node;
  row: number;
}

/** How many rows or columns a cell takes. Tables made of <span> say it in a class. */
function span(n: Node, name: 'rowspan' | 'colspan'): number {
  const byClass = [...classes(n)].find((c) => c.startsWith(`ltx_${name}_`));
  return Math.max(1, Number(attr(n, name) || byClass?.slice(12)) || 1);
}

/** `parts` are the grids of one table from the top, each with the caption of its own if it has one */
export function readHtmlTable(parts: { grid: Node; name: string }[], textOf: (cell: Node) => string): HtmlTable | null {
  const out: HtmlTable = { rows: [], headers: [], printed: [] };
  for (const { grid, name } of parts) {
    const read = readGrid(grid, textOf);
    if (!read) continue;
    if (name && parts.length > 1) {
      out.rows.push([name]);
      out.printed.push([]);
    }
    out.headers.push(...read.headers.map((h) => h + out.rows.length));
    out.rows.push(...read.rows);
    out.printed.push(...read.printed);
  }
  if (!out.rows.length) return null;
  const width = Math.max(...out.rows.map((r) => r.length));
  out.rows = out.rows.map((r) => [...r, ...Array<string>(width - r.length).fill('')]);
  return out;
}

function readGrid(grid: Node, textOf: (cell: Node) => string): HtmlTable | null {
  const lines = find(grid, isRow);
  const cells: Placed[] = [];
  const taken: boolean[][] = lines.map(() => []);
  lines.forEach((line, row) => {
    let column = 0;
    for (const node of kids(line).filter(isCell)) {
      while (taken[row][column]) column++;
      const columns = span(node, 'colspan');
      const rows = Math.min(lines.length - row, span(node, 'rowspan'));
      for (let r = row; r < row + rows; r++) for (let c = column; c < column + columns; c++) taken[r][c] = true;
      cells.push({ node, text: textOf(node), row, column, rows, columns });
      column += columns;
    }
  });
  const width = Math.max(0, ...taken.map((r) => r.length));
  if (cells.filter((c) => c.text).length < 2) return null;

  const rows = lines.map(() => Array<string>(width).fill(''));
  const printed = lines.map((): PrintedCell[] => []);
  for (const c of cells) {
    if (!c.text) continue;
    // A line across the whole table names the rows below it
    const across = c.columns >= width ? 1 : c.columns;
    for (let r = c.row; r < c.row + c.rows; r++) for (let k = c.column; k < c.column + across; k++) rows[r][k] = c.text;
    printed[c.row].push(c);
  }

  const head = countHeadRows(lines, cells);
  // Several lines of headings become one: "Lipids" over "POPC" is "Lipids POPC"
  const top = rows[0].map((_, c) => [...new Set(rows.slice(0, head).map((r) => r[c]))].filter(Boolean).join(' '));
  const joined = {
    rows: [top, ...rows.slice(head)],
    printed: [printed.slice(0, head).flat(), ...printed.slice(head)],
  };
  const kept = joined.rows.flatMap((r, i) => (r.some(Boolean) ? [i] : []));
  if (kept.length < 2) return null;
  // Where a line follows every row, it says nothing
  const lined = kept.filter((i) => hasLineAbove(cells, i + head)).length;
  const isUnderlined = (row: number) => lined < kept.length / 2 && hasLineAbove(cells, kept[row] + head);
  return { ...withLaterHeadings(kept.map((i) => joined.rows[i]), isUnderlined), printed: kept.map((i) => joined.printed[i]) };
}

/** Whether a line is drawn across the whole table on top of a row */
function hasLineAbove(cells: Placed[], row: number): boolean {
  const all = (list: Placed[], ...names: string[]) => list.length > 0 && list.every((c) => has(c.node, ...names));
  return all(cells.filter((c) => c.row === row), 'ltx_border_t', 'ltx_border_tt') || all(cells.filter((c) => c.row + c.rows === row), 'ltx_border_b', 'ltx_border_bb');
}

/** The rows above the first line that is drawn across the whole table, below its top */
function countHeadRows(lines: Node[], cells: Placed[]): number {
  const marked = lines.findIndex((line) => !(tag(line.parentNode as Node) === 'thead' || has(line.parentNode as Node, 'ltx_thead')));
  if (marked > 0) return marked;
  for (let r = 1; r < Math.min(lines.length, 6); r++) {
    // A row that some cell from above reaches into can't be the first one below the headings
    if (cells.some((c) => c.row < r && c.row + c.rows > r)) continue;
    if (hasLineAbove(cells, r)) return r;
  }
  return 1;
}

/** The text of a cell. `inline` writes a piece without line breaks. */
export function cellText(cell: Node, inline: (n: Node) => string): string {
  const walk = (n: Node): string => {
    if (n.nodeType !== ELEMENT || isMath(n)) return inline(n);
    if (['img', 'svg'].includes(tag(n)) || has(n, 'ltx_graphics', 'ltx_picture')) return ' [picture] ';
    const isBlock = has(n, 'ltx_p', 'ltx_para', 'ltx_tr', 'ltx_td', 'ltx_tabular') || ['p', 'div', 'tr', 'td'].includes(tag(n));
    // Only what holds a grid or lines of its own is taken apart
    if (!isBlock && !find(n, (k) => isTabular(k) || has(k, 'ltx_p', 'ltx_graphics', 'ltx_picture')).length) return inline(n);
    const text = kids(n).map(walk).join('');
    return isBlock ? ` ${text} ` : text;
  };
  return kids(cell).map(walk).join('');
}

/** Numbers and signs need no mathematics around them, and an invisible digit must not be read as one */
export function plainCell(text: string): string {
  return text
    .replace(/\\\\\[-?[\d.]+[a-z]{2}\]/g, '\\\\ ')
    .replace(/\\[hv]?phantom\s*(?:\{(?:[^{}]|\{[^{}]*\})*\}|\d)/g, '')
    .replace(/\$([^$]*)\$/g, (all, tex: string) => {
      const s = tex
        .replace(/\\(?:mathbf|mathrm|mathit|textbf|text|bm|boldsymbol|underline|mathsf|mathcal\s*(?=\{\d))\s*\{([^{}]*)\}/g, '$1')
        .replace(/\\(?:bf|rm|it|bfseries|mathbf|boldsymbol)(?![a-zA-Z])/g, '')
        .replace(/\{([,.+\-±])\}/g, '$1')
        .replace(/\\pm(?![a-zA-Z])/g, '±')
        .replace(/\\times(?![a-zA-Z])/g, '×')
        .replace(/\\%/g, '%')
        .replace(/\\(?:checkmark|surd)(?![a-zA-Z])/g, '✓')
        .replace(/\\[,;:! ]/g, ' ')
        .replace(/~/g, ' ');
      return /[\\{}^_]/.test(s) ? all : s.replace(/^\s*-(?=\s*[\d.])/, '−').trim();
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/* ------------------------------------------------------------------ checking against the page */

/** Gives every table the cells that agree with the printed page: from the HTML, else from the PDF, else none */
export function* checkTables(html: ReadingDocument, pdf: ReadingDocument, pages: PdfPageText[]): Steps<ReadingDocument> {
  const pairs = pairFloats(html.blocks, pdf.blocks);
  const blocks: ReadingBlock[] = [];
  for (const [i, { htmlTable, ...block }] of html.blocks.entries()) {
    const found = htmlTable && findOnPage(htmlTable, pages, block.page, block.box);
    const twin = htmlTable || block.kind === 'table' ? pdf.blocks[pairs.get(i) ?? -1] : undefined;
    if (found) blocks.push({ ...block, ...found });
    else if (block.kind === 'table' || twin?.cells) blocks.push({ ...block, cells: twin?.cells ?? null });
    else blocks.push(block);
    if (htmlTable) yield;
  }
  return { ...html, blocks };
}

/** A table that was found in print, and where. Null when the page doesn't confirm it. */
export function findOnPage(table: HtmlTable, pages: PdfPageText[], pageNumber: number, box?: Box): Pick<ReadingBlock, 'cells' | 'page' | 'box'> | null {
  const cells = { rows: table.rows, headers: table.headers };
  const at = pages.findIndex((p) => p.pageNumber === pageNumber);
  if (at < 0) return null;
  const inBox = box && matchRows(table, printedLines(pages[at], box));
  if (inBox) return { cells: { ...cells, pageBands: inBox.bands }, page: pageNumber, box: around(box, inBox.bands) };

  // Without a place, or in another one than the PDF's layout suggested
  const numbers = table.printed.flat().flatMap((c) => numbersIn(c.text)).length;
  for (const page of numbers < 6 ? [] : [pages[at], ...(box ? [] : pages.slice(at + 1, at + 3)), ...(box || !at ? [] : [pages[at - 1]])]) {
    const match = matchRows(table, printedLines(page, WHOLE));
    if (!match) continue;
    const { bands } = match;
    const within = box ? bands.filter(([top, bottom]) => top >= box[1] - 0.005 && bottom <= box[1] + box[3] + 0.005).length : 0;
    const place = box && within > bands.length * 0.7 ? around(box, bands) : match.box;
    return { cells: { ...cells, pageBands: bands }, page: page.pageNumber, box: place };
  }

  // Printed over several pages, or on its side. The rows are checked in the same way.
  const near = pages.slice(Math.max(0, at - 1), at + 3);
  const views = [pages.slice(at, at + 2), pages.slice(at, at + 3), near.slice(0, 2), ...near.flatMap((p) => [[turned(p, 1)], [turned(p, -1)]])];
  const isThere = views.some((view) => matchRows(table, view.flatMap((p) => printedLines(p, WHOLE))));
  return isThere ? { cells, page: pageNumber, ...(box ? { box } : {}) } : null;
}

/** The last line of a table can stand so far off that the PDF's layout alone doesn't count it in */
function around([x, y, w, h]: Box, bands: [number, number][]): Box {
  const top = Math.min(y, ...bands.map((b) => b[0]));
  return [x, top, w, Math.max(y + h, ...bands.map((b) => b[1])) - top];
}

const WHOLE: Box = [0, 0, 1, 1];

/** The text of a page that is printed on its side, set upright */
function turned(page: PdfPageText, way: 1 | -1): PdfPageText {
  const items = page.items.filter((it) => it.rotated).map((it) => ({ ...it, rotated: false, x: way * it.y + (way < 0 ? page.height : 0), y: -way * it.x + (way > 0 ? page.width : 0) }));
  return { ...page, width: page.height, height: page.width, items, graphics: [] };
}

interface Word {
  text: string;
  /** Middle, left and right, as fractions of the page's width */
  x: number;
  from: number;
  to: number;
}

interface PrintedLine {
  page: number;
  top: number;
  bottom: number;
  words: Word[];
}

/**
 * Finds the lines of every row. Null when a number of a row does not stand in its lines, or stands
 * under another column than the HTML says.
 */
function matchRows(table: HtmlTable, lines: PrintedLine[]): { bands: [number, number][]; box: Box } | null {
  const own = table.printed.map((cells) => cells.filter((c) => c.rows === 1));
  const owner = align(
    own.map((cells) => cells.flatMap((c) => wordsIn(c.text))),
    lines.map((l) => l.words.map((w) => w.text))
  );
  const found = own.map((_, r) => {
    const mine = lines.filter((_, i) => owner[i] === r);
    // A heading's words also stand in the table above. Its own lines are close together.
    const far = mine.map((l, i) => i + 1 < mine.length && mine[i + 1].top - l.bottom > 0.02).lastIndexOf(true);
    return table.headers.includes(r) ? mine.slice(far + 1) : mine;
  });
  const everywhere = lines.flatMap((l) => l.words.map((w) => w.text));
  for (const [r, cells] of table.printed.entries()) {
    const there = table.headers.includes(r) ? everywhere : found[r].flatMap((l) => l.words.map((w) => w.text));
    if (lacks(own[r].flatMap((c) => numbersIn(c.text)), there).length) return null;
    if (lacks(cells.filter((c) => c.rows > 1).flatMap((c) => numbersIn(c.text)), everywhere).length) return null;
  }
  if (!columnsAgree(table, own, found)) return null;
  // Rows without a place of their own (a name that is given above the grid) lie between their neighbours
  let at = found.find((f) => f.length)?.[0].top ?? 0;
  const bands = found.map((f): [number, number] => {
    if (!f.length) return [at, at];
    at = Math.max(...f.map((l) => l.bottom));
    return [Math.min(...f.map((l) => l.top)), at];
  });
  const words = found.flatMap((f, r) => {
    const mine = new Set(table.printed[r].flatMap((c) => wordsIn(c.text)));
    return f.flatMap((l) => l.words.filter((w) => mine.has(w.text)));
  });
  const [left, right] = [Math.min(...words.map((w) => w.from)) - 0.02, Math.max(...words.map((w) => w.to)) + 0.02];
  const [top, bottom] = [Math.min(...bands.map((b) => b[0])) - 0.006, Math.max(...bands.map((b) => b[1])) + 0.006];
  return { bands, box: [Math.max(0, left), Math.max(0, top), Math.min(1, right) - Math.max(0, left), Math.min(1, bottom) - Math.max(0, top)] };
}

/** Sentences fill their column from side to side, so one word of them shows little */
const SHORT = 6;

/** Whether the numbers of a column stand below each other and below its heading in print */
function columnsAgree(table: HtmlTable, own: PrintedCell[][], found: PrintedLine[][]): boolean {
  // A second grid can stand anywhere, so each has columns of its own
  const parts = table.headers.map((h, i) => ({ from: i ? h : 0, to: table.headers[i + 1] ?? own.length }));
  return parts.every(({ from, to }) => {
    const places: { page: number; column: number; x: number; counts: boolean }[] = [];
    for (let r = from; r < to; r++) {
      const words = found[r].flatMap((l) => l.words.map((w) => ({ ...w, page: l.page })));
      const cells = own[r].map((c) => ({ ...c, words: wordsIn(c.text) })).filter((c) => c.columns === 1 && c.words.length <= SHORT);
      const all = own[r].flatMap((c) => wordsIn(c.text));
      for (const c of cells) {
        // A word that stands in the row more than once says nothing about its place
        const sure = c.words.flatMap((w) => (all.filter((o) => o === w).length === 1 ? words.filter((o) => o.text === w) : []));
        const once = sure.filter((w) => sure.filter((o) => o.text === w.text).length === 1);
        if (once.length) places.push({ page: once[0].page, column: c.column, x: once.reduce((s, w) => s + w.x, 0) / once.length, counts: r === from || numbersIn(c.text).length > 0 });
      }
    }
    return [...new Set(places.map((p) => p.page))].every((page) => {
      const here = places.filter((p) => p.page === page);
      const middles = new Map([...new Set(here.map((p) => p.column))].map((c) => [c, median(here.filter((p) => p.column === c).map((p) => p.x))]));
      const astray = here.filter((p) => [...middles].some(([c, x]) => c !== p.column && Math.abs(x - p.x) < Math.abs((middles.get(p.column) as number) - p.x) - 0.004));
      return !astray.some((p) => p.counts);
    });
  });
}

const median = (list: number[]) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
/** For every line the row it belongs to, or -1. Rows and lines both run from the top. */
function align(rows: string[][], lines: string[][]): number[] {
  const gain = lines.map((line) => rows.map((row) => shared(row, line)));
  const best = lines.map(() => rows.map(() => 0));
  const from = lines.map(() => rows.map(() => -1));
  // best[i][r]: the most that lines 0..i can share with rows when line i belongs to row r or to none
  for (let i = 0; i < lines.length; i++) {
    let lead = 0;
    let leader = -1;
    for (let r = 0; r < rows.length; r++) {
      const before = i ? best[i - 1][r] : 0;
      if (before > lead || leader < 0) [lead, leader] = [before, r];
      best[i][r] = lead + gain[i][r];
      from[i][r] = leader;
    }
  }
  const owner = lines.map(() => -1);
  if (!lines.length || !rows.length) return owner;
  let r = best[lines.length - 1].indexOf(Math.max(...best[lines.length - 1]));
  for (let i = lines.length - 1; i >= 0; i--) {
    if (gain[i][r]) owner[i] = r;
    r = from[i][r];
  }
  return owner;
}

/** How much of a line stands in a row. Numbers count double. Of two equal lines, the one with fewer other words wins. */
function shared(row: string[], line: string[]): number {
  const left = [...row];
  let sum = 0;
  for (const w of line) {
    const i = left.indexOf(w);
    if (i < 0) continue;
    left.splice(i, 1);
    sum += isNumber(w) ? 2 : 1;
  }
  return sum && sum - Math.min(0.5, 0.01 * (line.length - (row.length - left.length)));
}

function lacks(wanted: string[], there: string[]): string[] {
  const left = [...there];
  return wanted.filter((w) => {
    const i = left.indexOf(w);
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
}

function printedLines(page: PdfPageText, box: Box): PrintedLine[] {
  const [x0, x1] = [box[0] * page.width, (box[0] + box[2]) * page.width];
  const [y1, y0] = [page.height * (1 - box[1]), page.height * (1 - box[1] - box[3])];
  const items = page.items.filter((it) => {
    const x = it.x + it.width / 2;
    const y = it.y + it.size * 0.3;
    return it.str.trim() && !it.rotated && x >= x0 && x <= x1 && y >= y0 && y <= y1;
  });
  const lines: { y: number; size: number; items: PdfTextItem[] }[] = [];
  // Raised and lowered characters go with the line they are nearest to
  for (const it of items.sort((a, b) => b.size - a.size)) {
    const near = lines.filter((l) => Math.abs(l.y - it.y) < l.size * (it.size < l.size * 0.85 ? 0.62 : 0.3)).sort((a, b) => Math.abs(a.y + (it.size < a.size * 0.85 ? a.size * 0.15 : 0) - it.y) - Math.abs(b.y + (it.size < b.size * 0.85 ? b.size * 0.15 : 0) - it.y))[0];
    if (near) near.items.push(it);
    else lines.push({ y: it.y, size: it.size, items: [it] });
  }
  const up = (y: number) => Math.round((1 - y / page.height) * 1e4) / 1e4;
  return lines
    .sort((a, b) => b.y - a.y)
    .map((l) => ({ page: page.pageNumber, top: up(l.y + l.size * 0.95), bottom: up(l.y - l.size * 0.3), words: wordsOf(l.items, l.size, page.width) }));
}

/** The words of a line with their places. A number can be drawn digit by digit; raised digits are a number of their own. */
function wordsOf(items: PdfTextItem[], size: number, pageWidth: number): Word[] {
  const runs: PdfTextItem[][] = [];
  for (const it of [...items].sort((a, b) => a.x - b.x)) {
    const before = runs[runs.length - 1]?.[runs[runs.length - 1].length - 1];
    if (before && it.x - (before.x + before.width) < size * 0.14 && Math.abs(it.y - before.y) < size * 0.12) runs[runs.length - 1].push(it);
    else runs.push([it]);
  }
  return runs.flatMap((run) => {
    const text = run.map((i) => i.str).join('');
    const from = run[0].x;
    const width = run[run.length - 1].x + run[run.length - 1].width - from;
    // Where in the run a word begins is good enough by the share of characters before it
    let at = 0;
    return wordsIn(text).map((w) => {
      const i = Math.max(at, text.toLowerCase().indexOf(w, at));
      at = i + w.length;
      const place = (chars: number) => (from + (width * chars) / text.length) / pageWidth;
      return { text: w, x: place(i + w.length / 2), from: place(i), to: place(i + w.length) };
    });
  });
}

/** What a cell looks like in print: commands gone, their contents kept, and references to other papers left out */
const looks = (s: string) =>
  s
    .replace(/\[\d+(?:\s*[,;–-]\s*\d+)*\]/g, ' ')
    .replace(/\{([,.])\}/g, '$1')
    .replace(/\\[a-zA-Z]+|[{}$^_\\]/g, ' ')
    .normalize('NFKC')
    .toLowerCase();

const NUMBER = /\d+(?:\.\d+)?|\.\d+/;
const wordsIn = (s: string): string[] => (looks(s).match(new RegExp(`${NUMBER.source}|\\p{L}{2,}`, 'gu')) ?? []).map((w) => w.replace(/^\./, '0.'));
const isNumber = (w: string) => /\d/.test(w);
const numbersIn = (s: string) => wordsIn(s).filter(isNumber);
