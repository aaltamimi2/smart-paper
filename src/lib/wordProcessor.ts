import type { CompileProgress, MathMode, PaperAssetRecord, PaperDocument } from '../types/paper';
import { release, toPicture, type Picture } from './pdfProcessor';
import type { ReadingBlock, TableCells } from './reading/blocks';
import { cellsOfWordTable, openWordParts, readDocx, type CellRun, type TableCell, type WordImage, type WordTable } from './reading/docx';
import { buildScript, planCrops } from './reading/script';
import { openZip, type ZipFiles } from './reading/zip';

const WORD_TYPES = ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword'];

/** What the file picker offers next to PDFs */
export const WORD_ACCEPT = [...WORD_TYPES, '.docx', '.docm', '.doc'].join(',');

export const isWordFile = (file: Pick<File, 'name' | 'type'>) => WORD_TYPES.includes(file.type) || /\.do[ct][xm]?$/i.test(file.name);

export interface CompileWordParams {
  bytes: ArrayBuffer;
  filename: string;
  ownerId: string;
  mathMode: MathMode;
  figureInterludes: boolean;
  skipBoilerplate: boolean;
  onProgress?: (p: CompileProgress) => void;
}

/** Turns a Word document into a paper that can be read aloud. Everything happens in the browser. */
export async function compileWordIntoPaper(params: CompileWordParams): Promise<{ paper: PaperDocument; assets: PaperAssetRecord[] }> {
  const paperId = `paper_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const report = (stage: CompileProgress['stage'], label: string, detail: string, percent: number) => params.onProgress?.({ stage, label, detail, percent });

  report('reading', 'Opening the Word document', 'Reading its text, equations and tables…', 8);
  const zip = openZip(new Uint8Array(params.bytes));
  if (!zip) throw new Error('This is an older .doc file, or it is protected by a password. In Word, choose Save As, pick Word Document (.docx), and add that file.');
  const parts = await openWordParts(zip, (xml) => new DOMParser().parseFromString(xml, 'application/xml'));
  if (!parts) throw new Error('This file is not a Word document that can be read.');

  report('compiling', 'Building the script', 'Working out headings, paragraphs, equations and figures…', 35);
  const { doc, pictures } = readDocx(parts);

  // A long table becomes several pictures, each with its header row
  const tables = new Map<ReadingBlock, HTMLCanvasElement>();
  doc.blocks = doc.blocks.flatMap((block) => {
    const picture = pictures.get(block);
    if (picture?.kind !== 'table') return [block];
    return drawTable(picture.table).map(({ canvas, cells }, i) => {
      const name = block.label ?? 'Table';
      const part: ReadingBlock = { ...block, cells, ...(i ? { text: `${name}, continued`, label: `${name} (continued)` } : {}) };
      tables.set(part, canvas);
      return part;
    });
  });

  const script = buildScript(doc, { skipBackMatter: params.skipBoilerplate });
  if (!script.segments.length) throw new Error('No readable text was found in this Word document.');

  const assets: PaperAssetRecord[] = [];
  const crops = [...planCrops(doc)];
  for (const [block, { assetKey }] of crops) {
    const table = script.segments.find((s) => s.assetKey === assetKey)?.table;
    // The picture is the whole canvas, so the bands need no change
    if (table && block.cells?.pageBands) table.rowBands = block.cells.pageBands;
  }
  const unshown = new Set<string>();
  for (const [i, [block, { assetKey, kind }]] of crops.entries()) {
    report('rendering', `Preparing picture ${i + 1} of ${crops.length}`, 'Getting figures and tables ready…', 45 + Math.round((i / crops.length) * 50));
    const picture = pictures.get(block);
    let canvas = tables.get(block);
    if (!canvas && picture?.kind === 'images') {
      const { drawn, complete } = await drawImages(zip, picture.rows);
      canvas = drawn;
      if (!complete) unshown.add(assetKey);
    }
    if (!canvas) continue;
    const image: Picture = toPicture(canvas, 0, 0, canvas.width, canvas.height, WIDTH, 0.9);
    release(canvas);
    assets.push({ ownerId: params.ownerId, paperId, assetKey, kind, pageNumber: 1, createdAt: Date.now(), ...image });
  }
  for (const s of script.segments) if (s.type === 'equation' && s.assetKey && unshown.has(s.assetKey)) s.spokenText = 'An equation that can only be shown in Word.';

  const now = Date.now();
  const paper: PaperDocument = {
    id: paperId,
    ownerId: params.ownerId,
    title: (doc.title || params.filename.replace(/\.\w+$/, '') || 'Untitled document').slice(0, 380),
    authors: doc.authors.slice(0, 580),
    venue: 'Word document',
    // Most Word documents have no abstract, and their first paragraph is not one
    abstract: doc.blocks.some((b) => b.kind === 'heading' && /^abstract\b/i.test(b.text)) ? script.abstract.slice(0, 3800) : '',
    sourceType: 'pdf',
    sourceRef: params.filename.slice(-280),
    // Word lays out its pages only when it opens a file, so there are none to count
    pageCount: 1,
    status: 'ready',
    mathMode: params.mathMode,
    figureInterludes: params.figureInterludes,
    chapters: script.chapters,
    symbolRegistry: [],
    pronunciationGlossary: [],
    segments: script.segments,
    unread: script.unread,
    estimatedDurationMs: script.estimatedDurationMs,
    progressSegmentIndex: 0,
    createdAt: now,
    updatedAt: now,
  };
  return { paper, assets };
}

/* ---------------------------------------------------------------- drawing */

const WIDTH = 1600;
const FONT = '"Helvetica Neue", Arial, sans-serif';

function newCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser could not draw the figures.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return [canvas, ctx];
}

const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml', tif: 'image/tiff', tiff: 'image/tiff' };

/** Null for the formats only Word can draw (EMF, WMF), and for pictures that are not in the file */
async function loadImage(zip: ZipFiles, image: WordImage): Promise<HTMLImageElement | null> {
  const type = IMAGE_TYPES[image.file?.split('.').pop()?.toLowerCase() ?? ''];
  const bytes = image.file && type ? await zip.read(image.file) : null;
  if (!bytes) return null;
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  try {
    const el = new Image();
    el.src = url;
    await el.decode();
    return el.naturalWidth ? el : null;
  } catch {
    return null;
  } finally {
    // The decoded picture stays usable after its address is gone
    URL.revokeObjectURL(url);
  }
}

/** Sets a figure's pictures out as in the document: side by side in rows, one row under another */
async function drawImages(zip: ZipFiles, rows: WordImage[][]): Promise<{ drawn: HTMLCanvasElement; complete: boolean }> {
  const loaded = await Promise.all(rows.map((row) => Promise.all(row.map(async (image) => ({ image, el: await loadImage(zip, image) })))));
  const all = loaded.flat();
  const complete = all.every((p) => p.el);
  if (all.every((p) => !p.el)) return { drawn: notice(all[0]?.image.what ?? 'picture'), complete };

  const gap = 20;
  const sized = loaded.map((row) =>
    row.map(({ image, el }) => {
      const [left, top, right, bottom] = image.crop ?? [0, 0, 0, 0];
      const source = el && { x: left * el.naturalWidth, y: top * el.naturalHeight, w: Math.max(1, (1 - left - right) * el.naturalWidth), h: Math.max(1, (1 - top - bottom) * el.naturalHeight) };
      const shape = image.width && image.height ? image.height / image.width : source ? source.h / source.w : 0.25;
      return { image, el, source, shape, share: image.width || source?.w || 1 };
    }),
  );
  const widest = Math.max(...sized.map((row) => row.reduce((n, p) => n + p.share, 0)));
  // As sharp as the sharpest picture allows
  const scale = Math.min(WIDTH / widest, Math.max(...sized.flat().map((p) => (p.source ? p.source.w / p.share : 0))));
  const width = Math.max(320, widest * scale);
  const laid = sized.map((row) => {
    const share = row.reduce((n, p) => n + p.share, 0);
    const room = (width * share) / widest - gap * (row.length - 1);
    return row.map((p) => ({ ...p, w: (room * p.share) / share, h: (room * p.share * p.shape) / share }));
  });
  const heights = laid.map((row) => Math.max(...row.map((p) => p.h)));
  const [canvas, ctx] = newCanvas(width, heights.reduce((a, b) => a + b, 0) + gap * (rows.length - 1));
  ctx.imageSmoothingQuality = 'high';
  let y = 0;
  laid.forEach((row, i) => {
    let x = (width - row.reduce((n, p) => n + p.w, 0) - gap * (row.length - 1)) / 2;
    for (const p of row) {
      if (p.el && p.source) ctx.drawImage(p.el, p.source.x, p.source.y, p.source.w, p.source.h, x, y, p.w, p.h);
      else {
        const note = notice(p.image.what);
        const fit = Math.min(p.w / note.width, p.h / note.height);
        ctx.drawImage(note, x, y, note.width * fit, note.height * fit);
        release(note);
      }
      x += p.w + gap;
    }
    y += heights[i] + gap;
  });
  return { drawn: canvas, complete };
}

/** Stands in for a picture that the browser can't show, so that its absence is plain to see */
function notice(what: string): HTMLCanvasElement {
  const [canvas, ctx] = newCanvas(1000, 200);
  ctx.fillStyle = '#f3f1ec';
  ctx.fillRect(0, 0, 1000, 200);
  ctx.fillStyle = '#5c5850';
  ctx.textAlign = 'center';
  ctx.font = `600 32px ${FONT}`;
  ctx.fillText(`This ${what} can only be shown in Word.`, 500, 92);
  ctx.font = `26px ${FONT}`;
  ctx.fillText('Open the Word file to see it.', 500, 134);
  return canvas;
}

const SIZE = 26;
const LINE = 36;
const PAD = 14;
/** Taller tables are cut between two rows */
const MAX_TABLE_HEIGHT = 2000;

interface Word {
  runs: CellRun[];
  width: number;
}

/** Draws a table, on as many canvases as it needs, each with the text of the rows on it */
function drawTable(table: WordTable): { canvas: HTMLCanvasElement; cells: TableCells | null }[] {
  const [probe, measure] = newCanvas(1, 1);
  const fontOf = (run: CellRun, header: boolean) => `${run.bold || header ? '600 ' : ''}${run.script ? SIZE * 0.7 : SIZE}px ${FONT}`;
  const space = SIZE * 0.28;

  const wordsOf = (line: CellRun[], header: boolean): Word[] => {
    const words: Word[] = [];
    let open = false;
    for (const run of line)
      for (const part of run.text.match(/\s+|\S+/g) ?? []) {
        if (!part.trim()) {
          open = false;
          continue;
        }
        if (!open) words.push({ runs: [], width: 0 });
        measure.font = fontOf(run, header);
        const word = words[words.length - 1];
        word.runs.push({ ...run, text: part });
        word.width += measure.measureText(part).width;
        open = true;
      }
    return words;
  };
  const cells = table.rows.map((row) => row.cells.map(({ column, cell }) => ({ column, cell, lines: cell.lines.map((l) => wordsOf(l, row.isHeader)) })));

  // Every column gets room for its longest word, and the rest goes to those with the most text
  const least = Array<number>(table.columns).fill(40);
  const ideal = Array<number>(table.columns).fill(40);
  const sum = (list: number[], from: number, count: number) => list.slice(from, from + count).reduce((a, b) => a + b, 0);
  const everyCell = cells.flat().sort((a, b) => a.cell.colSpan - b.cell.colSpan);
  for (const { column, cell, lines } of everyCell) {
    const longest = Math.max(0, ...lines.flat().map((w) => w.width)) + PAD * 2;
    const full = Math.max(0, ...lines.map((l) => l.reduce((n, w) => n + w.width + space, 0))) + PAD * 2;
    for (const [list, need] of [[least, longest], [ideal, full]] as const) {
      const extra = need - sum(list, column, cell.colSpan);
      if (extra > 0) for (let c = column; c < column + cell.colSpan; c++) list[c] += extra / cell.colSpan;
    }
  }
  const [smallest, wanted] = [sum(least, 0, table.columns), sum(ideal, 0, table.columns)];
  const total = Math.max(smallest, Math.min(WIDTH, wanted));
  const widths = least.map((w, i) => (wanted > smallest ? w + ((ideal[i] - w) * (total - smallest)) / (wanted - smallest) : w));

  const wrapped = cells.map((row) =>
    row.map(({ column, cell, lines }) => {
      const room = sum(widths, column, cell.colSpan) - PAD * 2 + 0.5;
      const out: Word[][] = [];
      for (const words of lines) {
        let line: Word[] = [];
        let used = 0;
        for (const w of words) {
          if (line.length && used + space + w.width > room) {
            out.push(line);
            line = [];
            used = 0;
          }
          used += (line.length ? space : 0) + w.width;
          line.push(w);
        }
        if (line.length) out.push(line);
      }
      return { column, cell, lines: out };
    }),
  );
  const heights = wrapped.map((row) => Math.max(LINE, ...row.filter((c) => c.cell.rowSpan === 1).map((c) => c.lines.length * LINE)) + PAD * 2);
  // A merged cell that needs more room than its rows have
  wrapped.forEach((row, r) => {
    for (const { cell, lines } of row) {
      const extra = lines.length * LINE + PAD * 2 - sum(heights, r, cell.rowSpan);
      if (extra > 0) heights[Math.min(heights.length, r + cell.rowSpan) - 1] += extra;
    }
  });

  // Cut only where no merged cell crosses
  const headers = table.rows.findIndex((r) => !r.isHeader);
  const top = Math.max(0, headers);
  const parts: [number, number][] = [];
  let from = top;
  let used = sum(heights, 0, top);
  let lastCut = -1;
  for (let r = top; r < heights.length; r++) {
    const crossed = wrapped.slice(0, r).some((row, k) => row.some((c) => k + c.cell.rowSpan > r));
    if (r > from && !crossed) lastCut = r;
    if (used + heights[r] > MAX_TABLE_HEIGHT && lastCut > from) {
      parts.push([from, lastCut]);
      from = lastCut;
      used = sum(heights, 0, top) + sum(heights, from, r - from);
    }
    used += heights[r];
  }
  parts.push([from, heights.length]);

  release(probe);
  return parts.map(([first, end]) => {
    const rows = [...Array(top).keys(), ...Array.from({ length: end - first }, (_, i) => first + i)];
    const height = rows.reduce((n, r) => n + heights[r], 0);
    const [canvas, ctx] = newCanvas(total + 2, height + 4);
    ctx.textBaseline = 'alphabetic';
    let y = 2;
    const bands: [number, number][] = [];
    for (const r of rows) {
      bands.push([y / canvas.height, (y + heights[r]) / canvas.height]);
      const header = table.rows[r].isHeader;
      if (header) {
        ctx.fillStyle = '#f3f1ec';
        ctx.fillRect(1, y, total, heights[r]);
      }
      ctx.fillStyle = header ? '#8a857b' : '#d9d5cc';
      for (const { column, cell, lines } of wrapped[r]) {
        const x = 1 + sum(widths, 0, column);
        const w = sum(widths, column, cell.colSpan);
        const h = sum(heights, r, cell.rowSpan);
        ctx.fillStyle = header ? '#8a857b' : '#d9d5cc';
        ctx.fillRect(x, y + h - 1, w, header ? 2 : 1);
        ctx.fillStyle = '#1f1e1d';
        lines.forEach((line, i) => drawLine(ctx, line, cell, x + PAD, y + PAD + i * LINE + SIZE, w - PAD * 2, space, (run) => fontOf(run, header)));
      }
      y += heights[r];
    }
    ctx.fillStyle = '#8a857b';
    ctx.fillRect(1, 0, total, 2);
    ctx.fillRect(1, height + 1, total, 2);
    return { canvas, cells: cellsOfWordTable(table, rows, bands) };
  });
}

function drawLine(ctx: CanvasRenderingContext2D, line: Word[], cell: TableCell, left: number, base: number, room: number, space: number, fontOf: (run: CellRun) => string): void {
  const width = line.reduce((n, w) => n + w.width, 0) + space * (line.length - 1);
  let x = left + (cell.align === 'center' ? (room - width) / 2 : cell.align === 'right' ? room - width : 0);
  for (const word of line) {
    for (const run of word.runs) {
      ctx.font = fontOf(run);
      ctx.fillText(run.text, x, base + (run.script === 'sup' ? -SIZE * 0.35 : run.script === 'sub' ? SIZE * 0.18 : 0));
      x += ctx.measureText(run.text).width;
    }
    x += space;
  }
}
