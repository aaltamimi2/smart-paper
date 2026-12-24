import type { Box, TableCells } from './blocks.ts';
import type { PdfGraphic, PdfPageText, PdfTextItem } from './pdfLayout.ts';

/**
 * Reads the cells of a table from where its text stands on the page.
 *
 * A number under the wrong heading is worse than no number. So this gives a table only when every
 * piece of text falls into one clear cell and every heading stands over its own columns. Anything
 * that would take a guess makes it give up, and the table stays a picture. A single sign that can't
 * be read is marked in its place.
 */

/** Stands for something printed that the PDF doesn't name, such as a minus sign drawn as a shape */
export const UNREAD = '[?]';
const PICTURE = '[picture]';

interface Span {
  x0: number;
  x1: number;
}

/** Text without a gap in it that could part two columns */
interface Chunk extends Span {
  items: PdfTextItem[];
}

interface Line {
  y: number;
  chunks: Chunk[];
}

interface Rule extends Span {
  y: number;
}

interface Frame extends Span {
  y0: number;
  y1: number;
}

/** What is drawn around the text */
interface Drawn {
  rules: Rule[];
  /** Tinted or outlined cells */
  frames: Frame[];
  verticals: Frame[];
}

interface Row {
  /** For each column the lines of its cell */
  cells: PdfTextItem[][][];
  top: number;
  bottom: number;
}

const NUMBER = '[-−–+±<>≤≥~∼≈]?\\s*(?:\\d+(?:,\\d{3})*(?:\\.\\d+)?|\\.\\d+)';
const STARTS_WITH_VALUE = new RegExp(`^[\\s([]*${NUMBER}`);
const TWO_VALUES = new RegExp(`^${NUMBER}\\s+${NUMBER}(?:\\s|$)`);
/** "24 684" is one number */
const GROUPED = /^\d{1,3}(?: \d{3})+(?:\.\d+)?$/;
/** Characters that a font did not name */
const UNNAMED = /[\ufffd\ue000-\uf8ff\u0000-\u0008\u000b-\u001f]/;
const ALL_UNNAMED = new RegExp(`${UNNAMED.source}+`, 'g');

const textIn = (items: PdfTextItem[]) => items.map((i) => i.str).join('').trim();
const isValue = (s: string) => STARTS_WITH_VALUE.test(s);
const overlap = (a: Span, b: Span) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
const width = (s: Span) => s.x1 - s.x0;
const middle = (s: Span) => (s.x0 + s.x1) / 2;
const hull = (spans: Span[]): Span => ({ x0: Math.min(...spans.map((s) => s.x0)), x1: Math.max(...spans.map((s) => s.x1)) });

/** `textOf` writes the text of one cell, with its scripts and mathematics. */
export function readPdfTable(page: PdfPageText, box: Box, textOf: (items: PdfTextItem[]) => string): TableCells | null {
  const area = { x0: box[0] * page.width, x1: (box[0] + box[2]) * page.width, y1: page.height * (1 - box[1]), y0: page.height * (1 - box[1] - box[3]) };
  const inside = page.items.filter((it) => {
    const x = it.x + it.width / 2;
    const y = it.y + it.size * 0.3;
    return (it.str.trim() || UNNAMED.test(it.str)) && x > area.x0 && x < area.x1 && y > area.y0 && y < area.y1;
  });
  if (inside.length < 4 || inside.some((it) => it.rotated)) return null;
  const size = commonSize(inside);
  const near = page.graphics.filter((g) => g.x1 > area.x0 - 4 && g.x0 < area.x1 + 4 && g.y1 > area.y0 - 4 && g.y0 < area.y1 + 4);
  const pictures = near.filter((g) => g.image && g.x1 - g.x0 > size * 0.8 && g.y1 - g.y0 > size * 0.8);
  if (pictures.some((g) => (g.x1 - g.x0) * (g.y1 - g.y0) > width(area) * (area.y1 - area.y0) * 0.3)) return null;

  const signs = drawnSigns(near, inside, size).map((g) => asItem(UNREAD, g, size));
  const lines = findLines([...withoutDoubles(inside), ...signs, ...pictures.map((g) => asItem(PICTURE, g, size))], size);
  if (!lines) return null;
  const drawn = whatIsDrawn(near);

  const { table, notes } = splitNotes(upToNextText(lines, size), drawn.rules, size);
  if (table.length < 2) return null;
  let head = countHeadLines(table, drawn.rules);
  if (!head) return null;
  for (;;) {
    if (head >= table.length) return null;
    const columns = findColumns(table.slice(head), drawn, size);
    if (columns.length < 2) return null;
    const top = placeHead(table.slice(0, head), columns, drawn, size);
    if (!top) return null;
    // Headings that several columns share are told apart by the next line
    if (top.shared && head < 6) {
      const next = drawn.rules.filter((r) => overlap(r, hull(columns)) > width(hull(columns)) * 0.85 && r.y < table[head].y);
      const until = Math.max(...next.map((r) => r.y), -Infinity);
      const more = table.filter((l, i) => i >= head && l.y > until).length;
      head += more > 0 && more <= 3 ? more : 1;
      continue;
    }
    const body = placeBody(table.slice(head), columns, drawn, size);
    if (!body) return null;
    return write(page, table.slice(0, head), top.cells, body, notes, textOf, size);
  }
}

function write(page: PdfPageText, headLines: Line[], top: PdfTextItem[][][], body: Row[], notes: Line[], textOf: (items: PdfTextItem[]) => string, size: number): TableCells | null {
  const plain = (items: PdfTextItem[]) => {
    // Without scripts the characters say it all
    if (items.every((it) => it.size > size * 0.82 && Math.abs(it.y - items[0].y) < size * 0.1 && !UNNAMED.test(it.str))) return spaced(items, size);
    // A mark in place of a sign must not take part in the mathematics around it
    const parts: string[] = [];
    let run: PdfTextItem[] = [];
    for (const it of items) {
      const isMark = it.str === UNREAD || it.str === PICTURE;
      if (isMark || UNNAMED.test(it.str)) {
        if (run.length) parts.push(textOf(run));
        run = [];
        const known = isMark ? '' : it.str.replace(ALL_UNNAMED, '').trim();
        parts.push(isMark ? it.str : UNREAD);
        if (known) parts.push(known);
      } else run.push(it);
    }
    if (run.length) parts.push(textOf(run));
    return parts.join(' ');
  };
  const cell = (lines: PdfTextItem[][]) => lines.map(plain).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  const rows = [top.map(cell), ...body.map((r) => r.cells.map(cell))];
  if (!isConsistent(rows)) return null;
  const up = (y: number) => Math.round((1 - y / page.height) * 1e4) / 1e4;
  return {
    ...withLaterHeadings(rows),
    ...(notes.length ? { notes: notes.map((l) => plain(l.chunks.flatMap((c) => c.items))).join(' ') } : {}),
    pageBands: [
      [up(headLines[0].y + size), up(headLines[headLines.length - 1].y - size * 0.35)],
      ...body.map((r): [number, number] => [up(r.top + size), up(r.bottom - size * 0.35)]),
    ],
  };
}

/** Joins items with the spaces that their positions imply */
const spaced = (items: PdfTextItem[], size: number) =>
  items.reduce((text, it, i) => {
    const before = items[i - 1];
    return text + (before && it.x - (before.x + before.width) > size * 0.16 ? ' ' : '') + it.str;
  }, '');

function commonSize(items: PdfTextItem[]): number {
  const chars = new Map<number, number>();
  for (const it of items) {
    const s = Math.round(it.size * 4) / 4;
    chars.set(s, (chars.get(s) ?? 0) + it.str.trim().length);
  }
  return [...chars].sort((a, b) => b[1] - a[1])[0][0];
}

/** Some PDFs print bold text twice in the same place */
function withoutDoubles(items: PdfTextItem[]): PdfTextItem[] {
  return items.filter((it, i) => !items.slice(0, i).some((o) => o.str === it.str && Math.abs(o.x - it.x) < 0.8 && Math.abs(o.y - it.y) < 0.8));
}

const asItem = (str: string, g: PdfGraphic, size: number): PdfTextItem => ({ str, x: g.x0, y: (g.y0 + g.y1) / 2 - size * 0.3, width: g.x1 - g.x0, size, font: '' });

/* ----------------------------------------------------------------- lines */

/** Lines of text from the top, each cut at every gap wider than a word space. Null when text overlaps. */
function findLines(items: PdfTextItem[], size: number): Line[] | null {
  const isMark = (it: PdfTextItem) => it.str === UNREAD || it.str === PICTURE;
  const full = items.filter((it) => it.size > size * 0.82 && !isMark(it)).sort((a, b) => b.y - a.y);
  const rows: { y: number; items: PdfTextItem[] }[] = [];
  for (const it of full) {
    const row = rows.find((r) => Math.abs(r.y - it.y) < size * 0.22);
    if (row) row.items.push(it);
    else rows.push({ y: it.y, items: [it] });
  }
  // Scripts go with the letter they hang on, and a mark in front of a word with that word
  const waiting = items.filter((it) => it.size <= size * 0.82).sort((a, b) => a.x - b.x);
  for (let again = true; again; ) {
    again = false;
    for (const it of [...waiting]) {
      let best: { row: (typeof rows)[number]; far: number } | null = null;
      for (const row of rows) {
        const dy = it.y - row.y;
        if (dy > size * 0.75 || dy < -size * 0.45) continue;
        for (const o of row.items) {
          const gap = Math.max(it.x - (o.x + o.width), o.x - (it.x + it.width));
          if (gap > size * 0.45) continue;
          const far = Math.max(0, gap) + Math.abs(dy - size * (dy > 0 ? 0.36 : -0.15));
          if (!best || far < best.far) best = { row, far };
        }
      }
      if (!best) continue;
      best.row.items.push(it);
      waiting.splice(waiting.indexOf(it), 1);
      again = true;
    }
  }
  // Small text that hangs on nothing, a drawn sign or a picture joins the line it is level with
  for (const it of [...waiting, ...items.filter(isMark)]) {
    const [row] = rows.filter((r) => Math.abs(r.y - it.y) < size * 0.6).sort((a, b) => Math.abs(a.y - it.y) - Math.abs(b.y - it.y));
    if (row) row.items.push(it);
    else rows.push({ y: it.y, items: [it] });
  }

  const lines: Line[] = [];
  for (const row of rows.sort((a, b) => b.y - a.y)) {
    const chunks: Chunk[] = [];
    for (const it of row.items.sort((a, b) => a.x - b.x)) {
      const last = chunks[chunks.length - 1];
      const end = it.x + it.width;
      const before = last?.items[last.items.length - 1];
      // "3.2 ± 0.1" is set with wide spaces around its sign, and so is a sign without a name
      const isTied = [it, before].some((o) => o && (/^[±×·−+/]$/.test(o.str.trim()) || o.str === UNREAD || UNNAMED.test(o.str)));
      if (last && before && it.x - last.x1 < size * (isTied ? 0.95 : 0.5)) {
        // Two full-size texts over each other can't be told apart
        if (before.x + before.width - it.x > size * 0.45 && before.size > size * 0.8 && it.size > size * 0.8 && !isMark(it) && !isMark(before)) return null;
        last.items.push(it);
        last.x1 = Math.max(last.x1, end);
      } else chunks.push({ x0: it.x, x1: end, items: [it] });
    }
    lines.push({ y: row.y, chunks });
  }
  return lines;
}

/* ------------------------------------------------------------ what is drawn */

function whatIsDrawn(graphics: PdfGraphic[]): Drawn {
  const shapes = graphics.filter((g) => !g.image);
  const frames = shapes.filter((g) => g.y1 - g.y0 >= 6 && g.x1 - g.x0 > 6);
  const flat = shapes.filter((g) => g.y1 - g.y0 < 2.5 && g.x1 - g.x0 > 6).map((g) => ({ x0: g.x0, x1: g.x1, y: (g.y0 + g.y1) / 2 }));
  const edges = frames.flatMap((g) => [{ x0: g.x0, x1: g.x1, y: g.y1 }, { x0: g.x0, x1: g.x1, y: g.y0 }]);
  const rules: Rule[] = [];
  for (const r of [...flat, ...edges].sort((a, b) => b.y - a.y || a.x0 - b.x0)) {
    // Many tables draw each rule cell by cell
    const joined = rules.find((o) => Math.abs(o.y - r.y) < 1.2 && r.x0 < o.x1 + 1.2 && r.x1 > o.x0 - 1.2);
    if (joined) Object.assign(joined, hull([joined, r]));
    else rules.push({ ...r });
  }
  return { rules, frames, verticals: shapes.filter((g) => g.x1 - g.x0 < 1.6 && g.y1 - g.y0 >= 6) };
}

const across = (rules: Rule[], whole: Span) => rules.filter((r) => overlap(r, whole) > width(whole) * 0.85);

/**
 * Some journals draw minus signs, arrows and Greek letters as shapes. The text then lacks them, and
 * -3.2 would read as 3.2.
 */
function drawnSigns(graphics: PdfGraphic[], items: PdfTextItem[], size: number): PdfGraphic[] {
  const continues = (g: PdfGraphic) =>
    graphics.some(
      (o) =>
        o !== g &&
        ((Math.abs(o.y0 - g.y0) < 0.6 && Math.abs(o.y1 - g.y1) < 0.6 && (Math.abs(o.x0 - g.x1) < 1 || Math.abs(o.x1 - g.x0) < 1)) ||
          (Math.abs(o.x0 - g.x0) < 0.6 && Math.abs(o.x1 - g.x1) < 0.6 && (Math.abs(o.y0 - g.y1) < 1 || Math.abs(o.y1 - g.y0) < 1)))
    );
  const found = graphics.filter((g) => {
    const w = g.x1 - g.x0;
    const h = g.y1 - g.y0;
    if (g.image ? w > size * 0.8 && h > size * 0.8 : w > size * 1.6 || h > size * 1.6) return false;
    if ((w < size * 0.15 && h < size * 0.15) || (w < 0.8 && h > size) || continues(g)) return false;
    const y = (g.y0 + g.y1) / 2;
    return items.some((it) => y > it.y - it.size * 0.05 && y < it.y + it.size * 0.8 && Math.max(it.x - g.x1, g.x0 - (it.x + it.width)) < size * 0.6);
  });
  // One sign can be made of several strokes
  const signs: PdfGraphic[] = [];
  for (const g of found) {
    const same = signs.find((s) => overlap(s, g) > -0.5 && s.y0 < g.y1 + 2 && s.y1 > g.y0 - 2);
    if (same) Object.assign(same, { ...hull([same, g]), y0: Math.min(same.y0, g.y0), y1: Math.max(same.y1, g.y1) });
    else signs.push({ ...g });
  }
  return signs;
}

/* ----------------------------------------------------------------- parts */

/** The place of a table can take in a link or a figure below it. */
function upToNextText(lines: Line[], size: number): Line[] {
  const end = lines.findIndex((l, i) => i > 1 && (/^(?:https?:|doi:|Fig(?:ure)?\.?\s*\d)/i.test(textIn(l.chunks[0].items)) || lines[i - 1].y - l.y > size * 9));
  return end < 0 ? lines : lines.slice(0, end);
}

/** Parts the notes under a table from its rows */
function splitNotes(lines: Line[], rules: Rule[], size: number): { table: Line[]; notes: Line[] } {
  const whole = hull(lines.flatMap((l) => l.chunks));
  const wide = across(rules, whole);
  const isRow = ({ chunks }: Line) => chunks.some((c, i) => i > 0 && c.x0 - chunks[i - 1].x1 > size * 1.2);
  let end = lines.length;
  // Under the last rule there are only notes, unless rows go on there
  const last = wide.length > 1 ? wide[wide.length - 1].y : -Infinity;
  const inside = lines.filter((l) => l.y > last - 1).length;
  if (inside > 2 && inside < lines.length && !lines.slice(inside, inside + 2).some(isRow)) return { table: lines.slice(0, inside), notes: lines.slice(inside) };
  while (end > 1 && !isRow(lines[end - 1])) end--;
  // Notes start with a mark or an opening word, or stand below the last rule
  for (; end < lines.length; end++) {
    const { chunks, y } = lines[end];
    const first = chunks[0].items[0];
    const opens = /^(?:[*†‡§#]|\(?[a-z]\)\s|Notes?\b|Abbreviations?\b|Values? |Data |The |All |Source\b|Error )/.test(textIn(chunks[0].items)) || (/^[a-z*†‡§#]{1,2}$/i.test(first.str.trim()) && first.size < size * 0.85);
    const below = end > 0 && wide.some((r) => r.y > y + 2 && r.y < lines[end - 1].y) && !wide.some((r) => r.y < y && r.y > lines[lines.length - 1].y) && width(hull(chunks)) > width(whole) * 0.3;
    if (opens || below) break;
  }
  return { table: lines.slice(0, end), notes: lines.slice(end) };
}

/** How many lines name the columns, at least. 0 when that isn't clear. */
function countHeadLines(lines: Line[], rules: Rule[]): number {
  const whole = hull(lines.flatMap((l) => l.chunks));
  for (const r of across(rules, whole)) {
    const n = lines.filter((l) => l.y > r.y).length;
    if (n > 0 && n < lines.length) return n <= 8 ? n : 0;
  }
  let n = 0;
  while (n < lines.length && !lines[n].chunks.slice(1).some((c) => isValue(textIn(c.items)))) n++;
  return n < lines.length && n <= 4 ? n : 0;
}

/** Where the drawing parts two columns */
function drawnEdges(drawn: Drawn, whole: Span): number[] {
  const at: number[] = [];
  const add = (x: number) => {
    if (x > whole.x0 + 1 && x < whole.x1 - 1 && !at.some((o) => Math.abs(o - x) < 2.5)) at.push(x);
  };
  for (const f of drawn.frames) if (drawn.frames.some((o) => o !== f && Math.abs(o.x0 - f.x1) < 1.2 && Math.min(o.y1, f.y1) - Math.max(o.y0, f.y0) > 4)) add(f.x1);
  for (const v of drawn.verticals) add(middle(v));
  return at.sort((a, b) => a - b);
}

/** Columns are the strips between the gaps that no row of the body crosses. */
function findColumns(body: Line[], drawn: Drawn, size: number): Span[] {
  const rows = body.filter((l) => l.chunks.length > 1);
  // Text that stands across several columns of most other rows says nothing about where columns end
  const spreads = (c: Chunk, own: Line) => {
    const others = rows.filter((l) => l !== own && l.chunks.length >= own.chunks.length);
    return others.length > 1 && others.filter((l) => l.chunks.filter((o) => overlap(o, c) > 0.5).length > 1).length > others.length / 2;
  };
  const spans = rows
    .flatMap((l) => l.chunks.filter((c) => !spreads(c, l)).map(({ x0, x1 }) => ({ x0, x1 })))
    .sort((a, b) => a.x0 - b.x0);
  if (!spans.length) return [];
  const edges = drawnEdges(drawn, hull(spans)).filter((x) => !spans.some((s) => s.x0 < x - 1.5 && s.x1 > x + 1.5));
  const columns: Span[] = [];
  for (const s of spans) {
    const last = columns[columns.length - 1];
    const parted = last && edges.some((x) => x > last.x1 - 1.6 && x < s.x0 + 1.6);
    // Where cells are drawn, only a drawn edge parts two columns
    const sameCell = last && edges.length > 1 && !parted && s.x0 - last.x1 < size * 1.5;
    if (last && !parted && (sameCell || s.x0 < last.x1 + size * 0.2)) last.x1 = Math.max(last.x1, s.x1);
    else columns.push({ ...s });
  }
  return columns;
}

/* ------------------------------------------------------------------ body */

function placeBody(lines: Line[], columns: Span[], drawn: Drawn, size: number): Row[] | null {
  const placed: Row[] = [];
  for (const line of lines) {
    const cells: PdfTextItem[][][] = columns.map(() => []);
    for (const chunk of line.chunks) {
      const at = columns.flatMap((c, i) => (overlap(c, chunk) > 0.5 ? [i] : []));
      if (at.length > 1 && line.chunks.length === 1) {
        // A line of its own that names the rows below it
        cells[0].push(chunk.items);
      } else if (at.length > 1) {
        if (isValue(textIn(chunk.items))) return null;
        at.forEach((i) => cells[i].push(chunk.items));
      } else {
        const near = at.length ? at : nearest(chunk, columns, line, size);
        if (near.length !== 1) return null;
        cells[near[0]].push(chunk.items);
      }
    }
    for (const c of cells) {
      if (c.length > 1 && c.some((i) => isValue(textIn(i)))) return null;
      if (c.length > 1) c.splice(0, c.length, c.flat());
    }
    placed.push({ cells, top: line.y, bottom: line.y });
  }
  return joinLines(placed, columns, drawn, size);
}

const nearest = (chunk: Chunk, columns: Span[], line: Line, size: number) =>
  columns.flatMap((c, i) => (Math.max(c.x0 - chunk.x1, chunk.x0 - c.x1) < size * 0.8 && !line.chunks.some((o) => o !== chunk && overlap(o, c) > 0.5) ? [i] : []));

const fillsOf = (r: Row) => r.cells.map((c) => c.length > 0);
const hasValue = (cell: PdfTextItem[][]) => cell.some((i) => isValue(textIn(i)));

/** Puts the lines of a cell that runs over several back together, and gives rows the cells they share. */
function joinLines(lines: Row[], columns: Span[], drawn: Drawn, size: number): Row[] | null {
  const parts = drawn.rules.filter((r) => columns.some((c) => overlap(r, c) > width(c) * 0.85));
  const between = (a: Row, b: Row) => parts.filter((r) => r.y < a.bottom - 1 && r.y > b.top + size * 0.3);
  const gaps = lines.slice(1).map((l, i) => lines[i].bottom - l.top);
  const least = Math.min(...gaps);
  const spaced = Math.max(...gaps) > least * 1.15;
  const bands: Row[][] = [];
  lines.forEach((line, i) => {
    if (i === 0 || between(lines[i - 1], line).length) bands.push([]);
    bands[bands.length - 1].push(line);
  });
  // Every row stands between rules of its own
  const boxed = bands.length > 2 && drawnEdges(drawn, hull(columns)).length > 0 && bands.every((b) => b.length < 12);

  // A rule that leaves a column out runs around a cell that belongs to the rows on both sides
  const shared: { i: number; bands: number[]; cell: PdfTextItem[][] }[] = [];
  columns.forEach((c, i) => {
    let run: number[] = [];
    const close = () => {
      const own = run.flatMap((n) => bands[n]);
      const text = own.filter((l) => l.cells[i].length > 0);
      const centre = own.length ? (own[0].top + own[own.length - 1].bottom) / 2 : 0;
      const beside = text.filter((l) => l.cells.some((x, k) => k !== i && x.length > 0)).length;
      const isOne = run.length > 1 && text.length > 0 && beside < 2 && text.filter((l) => hasValue(l.cells[i])).length < 2 && Math.abs((text[0].top + text[text.length - 1].bottom) / 2 - centre) < size * 0.8;
      if (isOne && run.every((n) => bands[n].some((l) => l.cells.some((x, k) => k !== i && x.length > 0)))) {
        shared.push({ i, bands: run, cell: text.flatMap((l) => l.cells[i]) });
        for (const l of text) l.cells[i] = [];
      }
      run = [];
    };
    bands.forEach((band, n) => {
      if (n > 0 && between(bands[n - 1][bands[n - 1].length - 1], band[0]).some((q) => overlap(q, c) > width(c) * 0.5)) close();
      run.push(n);
    });
    close();
  });
  for (const band of bands) band.splice(0, band.length, ...band.filter((l) => l.cells.some((c) => c.length > 0)));

  const rows: Row[] = [];
  for (const [n, band] of bands.entries()) {
    const own: Row[] = [];
    const whole = band.length > 1 && boxed ? merge(band, true) : null;
    if (whole) own.push(whole);
    else {
      let group: Row[] = [];
      const close = () => {
        const merged = group.length > 1 ? merge(group, false) : null;
        own.push(...(merged ? [merged] : group));
        group = [];
      };
      band.forEach((line, i) => {
        if (!spaced || (i > 0 && band[i - 1].bottom - line.top > least * 1.12)) close();
        group.push(line);
      });
      close();
    }
    for (const s of shared) if (s.bands.includes(n)) for (const r of own) r.cells[s.i] = s.cell;
    rows.push(...own);
  }

  return namesFor(rows, (a, b) => between(a, b).some((r) => overlap(r, hull(columns)) > width(hull(columns)) * 0.85), size);
}

/** Makes one row of lines that belong together, or null when they may be rows of their own. */
function merge(group: Row[], boxed: boolean): Row | null {
  const count = group[0].cells.length;
  const first = fillsOf(group[0]);
  for (let i = 0; i < count; i++) if (group.filter((l) => hasValue(l.cells[i])).length > 1 && (i > 0 || !boxed)) return null;
  if (!boxed) {
    if (first.filter(Boolean).length < 2) return null;
    for (const line of group.slice(1)) {
      const own = fillsOf(line);
      if (own.some((has, i) => has && !first[i]) || own.every((has, i) => has === first[i])) return null;
    }
  }
  return {
    cells: group[0].cells.map((_, i) => group.flatMap((l) => l.cells[i])),
    top: group[0].top,
    bottom: group[group.length - 1].bottom,
  };
}

/** Gives every row its name where one name in the middle stands for several rows. Null when unclear. */
function namesFor(rows: Row[], ruledOff: (a: Row, b: Row) => boolean, size: number): Row[] | null {
  const named = (r: Row) => r.cells[0].length > 0;
  const valued = (r: Row) => r.cells.slice(1).some((c) => c.length > 0);
  const firstValued = rows.find(valued);
  if (!firstValued) return null;
  const crowded = (list: Row[]) => list.some((r, i) => i > 0 && list[i - 1].bottom - r.top < size * 0.85);
  // The first name would stand above its rows, or beside the first of them
  const centred = (!named(firstValued) && rows.indexOf(firstValued) === 0) || crowded(rows);
  if (!centred) return rows;
  const groups: Row[][] = [];
  rows.forEach((r, i) => {
    if (i === 0 || ruledOff(rows[i - 1], r)) groups.push([]);
    groups[groups.length - 1].push(r);
  });
  const out: Row[] = [];
  for (const g of groups) {
    const names = g.filter(named);
    if (names.length !== 1) return null;
    for (const r of g.filter(valued)) out.push({ ...r, cells: [names[0].cells[0], ...r.cells.slice(1)] });
  }
  return crowded(out) ? null : out;
}

/* ------------------------------------------------------------------ head */

/**
 * Finds for each column the headings above it. A heading over several columns goes to each of them.
 * `shared` tells that some columns have no heading of their own yet.
 */
function placeHead(lines: Line[], columns: Span[], drawn: Drawn, size: number): { cells: PdfTextItem[][][]; shared: boolean } | null {
  const cells: PdfTextItem[][][] = columns.map(() => []);
  const whole = hull(columns);
  const names: string[] = columns.map(() => '');
  let shared = false;
  let above: { chunks: Chunk[]; spans: number[][] } | null = null;
  for (const [n, line] of lines.entries()) {
    const spans: number[][] = [];
    for (const [k, chunk] of line.chunks.entries()) {
      const at = reachOf(chunk, line, lines[n + 1], columns, drawn, whole, size) ?? headingOver(chunk, columns, line.chunks[k - 1], line.chunks[k + 1], size) ?? carriedOver(chunk, line.chunks, above);
      if (!at?.length) return null;
      spans.push(at);
    }
    const all = spans.flat();
    if (new Set(all).size !== all.length) return null;
    spans.forEach((at, k) =>
      at.forEach((i) => {
        cells[i].push(line.chunks[k].items);
        names[i] += `|${n}:${k}`;
      })
    );
    if (spans.some((at) => at.length > 1)) shared = true;
    above = { chunks: line.chunks, spans };
  }
  if (sameHeadings(cells) && !regroup(lines, cells, columns, names)) shared = true;
  if (shared) shared = names.some((a, i) => a && names.some((b, k) => k > i && a === b));
  return { cells, shared };
}

/** The second line of a heading stands under its first */
function carriedOver(chunk: Chunk, line: Chunk[], above: { chunks: Chunk[]; spans: number[][] } | null): number[] | null {
  const over = above?.chunks.flatMap((c, i) => (overlap(c, chunk) > 0.5 ? [i] : [])) ?? [];
  if (!above || over.length !== 1 || line.some((c) => c !== chunk && overlap(c, above.chunks[over[0]]) > 0.5)) return null;
  return above.spans[over[0]];
}

const headingText = (cell: PdfTextItem[][]) => cell.map(textIn).join(' ');
const sameHeadings = (cells: PdfTextItem[][][]) => cells.some((a, i) => i > 0 && cells.some((b, k) => k > i && headingText(a) === headingText(b)));

/**
 * A heading at the left end of its columns looks like it stood over the first alone. When the line under
 * it repeats the same headings for every group, the groups are known.
 */
function regroup(lines: Line[], cells: PdfTextItem[][][], columns: Span[], names: string[]): boolean {
  for (const [n, line] of lines.entries()) {
    const heads = line.chunks.filter((c) => c.x0 > columns[0].x1 || overlap(c, columns[0]) <= 0.5);
    const each = (columns.length - 1) / heads.length;
    if (n === lines.length - 1 || heads.length < 2 || each < 2 || each % 1) continue;
    const group = (i: number) => Math.floor((i - 1) / each);
    const fits = heads.every((h, g) => {
      const own = hull(columns.slice(1 + g * each, 1 + (g + 1) * each));
      return middle(h) > own.x0 && middle(h) < own.x1;
    });
    const rest = columns.map((_, i) => cells[i].filter((l) => !line.chunks.some((c) => c.items === l)));
    if (!fits || !columns.every((_, i) => i <= each || headingText(rest[i]) === headingText(rest[i - each]))) continue;
    if (sameHeadings(rest.slice(0, each + 1))) continue;
    for (let i = 1; i < columns.length; i++) {
      cells[i] = [heads[group(i)].items, ...rest[i]];
      names[i] = `${n}:${group(i)}:${i}`;
    }
    return true;
  }
  return false;
}

/** The columns that the drawing around a heading, or the rule under it, takes in */
function reachOf(chunk: Chunk, line: Line, under: Line | undefined, columns: Span[], drawn: Drawn, whole: Span, size: number): number[] | null {
  const within = (s: Span) => columns.flatMap((c, i) => (overlap(c, s) > width(c) * 0.5 ? [i] : []));
  const alone = (s: Span) => line.chunks.every((c) => c === chunk || overlap(s, c) < 1);
  const y = line.y + size * 0.3;
  const [frame] = drawn.frames.filter((f) => f.y0 < y && f.y1 > y && overlap(f, chunk) > width(chunk) * 0.8 && width(f) < width(whole) * 0.9).sort((a, b) => width(a) - width(b));
  if (frame && alone(frame)) return within(frame);
  const beside = drawn.verticals.filter((v) => v.y0 < y && v.y1 > y).map(middle);
  if (beside.length) {
    const left = [whole.x0 - 1, ...beside.filter((x) => x < chunk.x0 + 2)];
    const right = [Math.max(whole.x1, chunk.x1) + 1, ...beside.filter((x) => x > chunk.x1 - 2)];
    const cell = { x0: Math.max(...left), x1: Math.min(...right) };
    if (alone(cell)) return within(cell);
  }
  const rule = drawn.rules.find((r) => r.y < line.y && r.y > (under?.y ?? -Infinity) + size * 0.3 && overlap(r, chunk) > width(chunk) * 0.6 && width(r) < width(whole) * 0.85);
  if (rule && alone(rule)) return within(rule);
  return null;
}

/** The columns that a heading without a rule stands over, or null when that is a guess. */
function headingOver(chunk: Chunk, columns: Span[], before: Chunk | undefined, after: Chunk | undefined, size: number): number[] | null {
  const free = columns.map((c, i) => ({ c, i })).filter(({ c }) => !(before && overlap(before, c) > 0.5) && !(after && overlap(after, c) > 0.5));
  const touched = free.filter(({ c }) => overlap(chunk, c) > 0.5);
  if (touched.length === 1) {
    const { c, i } = touched[0];
    const off = Math.min(Math.abs(c.x0 - chunk.x0), Math.abs(c.x1 - chunk.x1), Math.abs(middle(c) - middle(chunk)));
    return off < size * 1.2 || (chunk.x0 > c.x0 - 1 && chunk.x1 < c.x1 + 1) ? [i] : null;
  }
  if (touched.length === 0) {
    // A short heading beside narrower numbers
    const near = free.filter(({ c }) => Math.max(c.x0 - chunk.x1, chunk.x0 - c.x1) < size * 0.8);
    return near.length === 1 ? [near[0].i] : null;
  }
  const spread = hull(touched.map((t) => t.c));
  return Math.abs(middle(spread) - middle(chunk)) < size * 0.8 ? touched.map((t) => t.i) : null;
}

/* ---------------------------------------------------------------- checks */

/**
 * A row of words over columns of numbers names the rows below it anew: "angle (deg)" after a block of
 * lengths. Columns that it leaves out keep their name.
 */
export function withLaterHeadings(rows: string[][], isPossible: (row: number) => boolean = () => true): Pick<TableCells, 'rows' | 'headers'> {
  const found = [0];
  const out = rows.map((r) => [...r]);
  rows.forEach((row, n) => {
    if (n <= 1 || n === rows.length - 1 || !isPossible(n)) return;
    const inNumbers = row.flatMap((cell, c) => {
      const others = rows.filter((r, k) => k > 0 && k !== n && r[c]);
      return c > 0 && others.length > 1 && others.filter((r) => isValue(r[c].replace(/\$/g, ''))).length > others.length / 2 ? [cell] : [];
    });
    const words = inNumbers.filter((cell) => /\p{L}/u.test(cell) && !isValue(cell.replace(/\$/g, '')) && !/^(?:n\/?[ad]|none|nan|oom|-+)$/i.test(cell));
    const filled = row.filter(Boolean);
    const isNameless = !row[0] && filled.length > 1 && !filled.some((cell) => isValue(cell.replace(/\$/g, '')));
    if (words.length < (isNameless ? 1 : 2) || words.length < inNumbers.filter(Boolean).length || new Set(words).size < words.length) return;
    out[n] = row.map((cell, c) => cell || out[found[found.length - 1]][c]);
    found.push(n);
  });
  return { rows: out, headers: found };
}

function isConsistent(rows: string[][]): boolean {
  const [head, ...body] = rows;
  let marked = 0;
  let filled = 0;
  for (let c = 0; c < head.length; c++) {
    const cells = body.map((r) => r[c]).filter(Boolean);
    filled += cells.length;
    marked += cells.filter((s) => s.includes(UNREAD)).length;
    // Without any text over the values nobody can say what they are
    if (c > 0 && cells.length && !head[c]) return false;
    // Or which of two columns is meant
    if (c > 0 && head.indexOf(head[c], 1) !== c && cells.some(isValue)) return false;
    // Two columns that stand too close to be told apart look like cells with two numbers
    const plain = cells.map((s) => s.replace(/\\pm\b/g, '±').replace(/\\times\b/g, '×').replace(/\$|\\[a-zA-Z]+|[{}]/g, ' ').replace(/\s+/g, ' ').trim());
    if (c > 0 && plain.some((s) => TWO_VALUES.test(s) && !GROUPED.test(s) && !/[±×(/[]/.test(s))) return false;
  }
  return marked * 2 <= filled;
}
