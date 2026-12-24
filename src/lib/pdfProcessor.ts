import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { CompileProgress, MathMode, PaperAssetRecord, PaperDocument, PaperSegment, TableText } from '../types/paper';
import { MAX_STORED_PAGES } from './pictureKeys';
import { assignPages, findArxivId, htmlLooksComplete, parseArxivHtml } from './reading/arxivHtml';
import type { ReadingBlock, ReadingDocument } from './reading/blocks';
import { checkTables } from './reading/htmlTable';
import { readPageItems } from './reading/pdfItems';
import { isSamePicture, matchTables } from './reading/matchTables';
import { readPdfLayout, type PdfPageText } from './reading/pdfLayout';
import { bandsIn, buildScript, planCrops, type Crop } from './reading/script';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/** firestore.rules refuses larger images */
const MAX_IMAGE_CHARS = 740000;
/** How wide a page is drawn, in pixels, before its figures and tables are cut out */
const PICTURE_PAGE_WIDTH = 1800;

export interface CompileParams {
  pdfBytes: ArrayBuffer;
  filename: string;
  sourceType: 'pdf' | 'arxiv';
  sourceRef: string;
  ownerId: string;
  idToken: string;
  mathMode: MathMode;
  figureInterludes: boolean;
  skipBoilerplate: boolean;
  onProgress?: (p: CompileProgress) => void;
}

/**
 * Turns a PDF into a paper that can be read aloud. No AI is involved: arXiv papers take their
 * words and equations from arXiv's own HTML, and everything else comes from the PDF's text and layout.
 */
export async function compilePdfIntoPaper(params: CompileParams): Promise<{ paper: PaperDocument; assets: PaperAssetRecord[] }> {
  const paperId = `paper_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const report = (stage: CompileProgress['stage'], label: string, detail: string, percent: number) => params.onProgress?.({ stage, label, detail, percent });

  report('reading', 'Opening the PDF', 'Reading the text of every page…', 4);
  const { pdf, pages } = await openPdf(params.pdfBytes, (n, of) =>
    report('reading', `Reading page ${n} of ${of}`, 'Putting the text in reading order…', 4 + Math.round((n / of) * 36))
  );
  if (!pages.some((p) => p.items.some((it) => it.str.trim()))) {
    throw new Error('This PDF has no readable text. It looks like a scan, and scanned papers are not supported yet.');
  }

  report('compiling', 'Building the script', 'Working out headings, paragraphs, equations and figures…', 42);
  const { doc, arxivId } = await readPages(pages, params, (id) => report('compiling', 'Getting exact equations from arXiv', `arXiv:${id}`, 46));
  const script = buildScript(doc, { skipBackMatter: params.skipBoilerplate });
  if (!script.segments.length) throw new Error('No readable text was found in this PDF.');

  const assets: PaperAssetRecord[] = [];
  const planned = [...planCrops(doc)];
  const crops = planned.map(([, crop]) => crop);
  const cut = new Map<string, Cut>();
  // Figures whose place on the page is unknown show their whole page
  const needed = new Set(script.segments.map((s) => s.assetKey).filter((k) => k?.startsWith('page_')));
  for (let n = 1; n <= pdf.numPages; n++) {
    report('rendering', `Preparing figures, page ${n} of ${pdf.numPages}`, 'Cutting out figures and tables…', 52 + Math.round((n / pdf.numPages) * 44));
    const own = crops.filter((c) => c.page === n);
    const keepPage = n <= MAX_STORED_PAGES || needed.has(`page_${n}`);
    if (!own.length && !keepPage) continue;
    const record = (assetKey: string, kind: PaperAssetRecord['kind'], image: Picture): PaperAssetRecord => ({ ownerId: params.ownerId, paperId, assetKey, kind, pageNumber: n, createdAt: Date.now(), ...image });
    const canvas = await renderPage(pdf, n, own.length ? PICTURE_PAGE_WIDTH : 1000);
    for (const crop of own) {
      const piece = cutOut(canvas, crop);
      if (!piece) continue;
      cut.set(crop.assetKey, piece);
      assets.push(record(crop.assetKey, crop.kind, piece.picture));
    }
    if (keepPage) assets.push(record(`page_${n}`, 'page', toPicture(canvas, 0, 0, canvas.width, canvas.height, 1000, 0.72)));
    release(canvas);
  }
  placeRows(script.segments, planned, cut);
  // A crop that came out empty falls back to its page
  const saved = new Set(assets.map((a) => a.assetKey));
  for (const s of script.segments) if (s.assetKey && !saved.has(s.assetKey)) s.assetKey = `page_${s.pageNumber}`;

  const now = Date.now();
  const paper: PaperDocument = {
    id: paperId,
    ownerId: params.ownerId,
    title: (doc.title || params.filename.replace(/\.pdf$/i, '') || 'Untitled paper').slice(0, 380),
    authors: doc.authors.length > 580 ? `${doc.authors.slice(0, 560).replace(/,[^,]*$/, '')} and others` : doc.authors,
    venue: arxivId ? `arXiv:${arxivId}` : `${pdf.numPages} pages`,
    abstract: script.abstract.slice(0, 3800),
    sourceType: arxivId ? 'arxiv' : params.sourceType,
    sourceRef: (arxivId ?? params.sourceRef).slice(0, 280),
    pageCount: Math.min(500, pdf.numPages),
    status: 'ready',
    mathMode: params.mathMode,
    figureInterludes: params.figureInterludes,
    chapters: script.chapters,
    symbolRegistry: [],
    pronunciationGlossary: [
      { term: 'arXiv', spoken: 'archive' },
      { term: 'ReLU', spoken: 'rel-you' },
    ],
    segments: script.segments,
    unread: script.unread,
    estimatedDurationMs: script.estimatedDurationMs,
    progressSegmentIndex: 0,
    createdAt: now,
    updatedAt: now,
  };
  await pdf.destroy();
  return { paper, assets };
}

async function openPdf(bytes: ArrayBuffer, onPage?: (n: number, of: number) => void): Promise<{ pdf: pdfjsLib.PDFDocumentProxy; pages: PdfPageText[] }> {
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(bytes) }).promise;
  const pages: PdfPageText[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    pages.push(await readPageItems(page, pdfjsLib.OPS));
    page.cleanup();
    onPage?.(n, pdf.numPages);
  }
  return { pdf, pages };
}

/** The paper in reading order: from arXiv's HTML where there is a good one, else from the PDF */
async function readPages(pages: PdfPageText[], source: Pick<CompileParams, 'sourceType' | 'sourceRef' | 'idToken'>, onArxiv?: (id: string) => void) {
  const fromPdf = readPdfLayout(pages);
  const arxivId = findArxivId(pages) ?? (source.sourceType === 'arxiv' ? arxivIdFrom(source.sourceRef) : null);
  if (!arxivId) return { doc: fromPdf, arxivId };
  onArxiv?.(arxivId);
  return { doc: (await readFromArxiv(arxivId, fromPdf, pages, source.idToken)) ?? fromPdf, arxivId };
}

/**
 * Reads the tables of a paper that was added before tables were read. Every table of `segments` gets an
 * answer, null when its cells can't be read with certainty. Nothing else about the paper changes.
 */
export async function readTablesAgain(
  source: Pick<CompileParams, 'pdfBytes' | 'sourceType' | 'sourceRef' | 'idToken'>,
  segments: PaperSegment[]
): Promise<{ id: string; table: TableText | null }[]> {
  const { pdf, pages } = await openPdf(source.pdfBytes);
  try {
    const { doc } = await readPages(pages, source);
    const fresh = buildScript(doc, { skipBackMatter: false }).segments;
    const planned = [...planCrops(doc)];
    const found = matchTables(segments, fresh);
    // The rows' places count only in a picture that was cut from the same part of the page
    const same = planned.filter(([, crop]) => found.some(({ old, now }) => now?.table && now.assetKey === crop.assetKey && isSamePicture(old, now)));
    const cut = new Map<string, Cut>();
    for (const n of new Set(same.map(([, crop]) => crop.page))) {
      const canvas = await renderPage(pdf, n, PICTURE_PAGE_WIDTH);
      for (const [, crop] of same) {
        const piece = crop.page === n && cutOut(canvas, crop);
        if (piece) cut.set(crop.assetKey, piece);
      }
      release(canvas);
    }
    placeRows(fresh, same, cut);
    return found.map(({ old, now }) => ({ id: old.id, table: now?.table ?? null }));
  } finally {
    await pdf.destroy();
  }
}

function arxivIdFrom(ref: string): string | null {
  return ref.match(/(\d{4}\.\d{4,5}(?:v\d+)?|[a-z][a-z-]*(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)/)?.[1] ?? null;
}

/** The paper as arXiv's HTML gives it, or null when there is none or it doesn't match the PDF. */
async function readFromArxiv(id: string, fromPdf: ReadingDocument, pages: PdfPageText[], idToken: string): Promise<ReadingDocument | null> {
  try {
    const resp = await fetch(`/api/arxiv-html?id=${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(30000),
    });
    if (!resp.ok) return null;
    const html = parseArxivHtml(await resp.text());
    if (!htmlLooksComplete(html, fromPdf).ok) return null;
    const doc = checkTables(assignPages(html, fromPdf), fromPdf, pages);
    return {
      ...doc,
      title: doc.title || fromPdf.title,
      authors: fromPdf.authors.split(',').length > doc.authors.split(',').length ? fromPdf.authors : doc.authors,
      references: doc.references.length ? doc.references : fromPdf.references,
    };
  } catch (err) {
    console.warn('arXiv HTML was not usable; reading from the PDF instead.', err);
    return null;
  }
}

/* ---------------------------------------------------------------- pictures */

export type Picture = Pick<PaperAssetRecord, 'dataUrl' | 'width' | 'height'>;

async function renderPage(pdf: pdfjsLib.PDFDocumentProxy, n: number, targetWidth: number): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(n);
  const viewport = page.getViewport({ scale: targetWidth / page.getViewport({ scale: 1 }).width });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('This browser could not draw the page.');
  // Drawing for the screen waits for animation frames, which stop while a phone is locked or the
  // page is in the background. Drawing for print doesn't, so a page left half drawn starts over that way.
  for (let done = false; !done; ) {
    // Setting the size also clears what was drawn
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const task = page.render({ canvasContext: ctx, viewport, intent: document.hidden ? 'print' : 'display' });
    const onHide = () => {
      if (document.hidden) task.cancel();
    };
    document.addEventListener('visibilitychange', onHide);
    done = await task.promise
      .then(
        () => true,
        (err: unknown) => {
          if (err instanceof pdfjsLib.RenderingCancelledException) return false;
          throw err;
        }
      )
      .finally(() => document.removeEventListener('visibilitychange', onHide));
  }
  page.cleanup();
  return canvas;
}

/** Phones run out of canvas memory unless it is given back at once */
export function release(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** A picture with the part of the page's height that it shows, as fractions from the top */
interface Cut {
  picture: Picture;
  top: number;
  bottom: number;
}

/** Tells a table's rows where they stand in its picture */
function placeRows(segments: PaperSegment[], planned: [ReadingBlock, Crop][], cut: Map<string, Cut>): void {
  for (const [block, { assetKey }] of planned) {
    const bands = block.cells?.pageBands;
    const piece = cut.get(assetKey);
    const table = segments.find((s) => s.assetKey === assetKey)?.table;
    if (bands && piece && table) table.rowBands = bandsIn(bands, piece.top, piece.bottom);
  }
}

function cutOut(page: HTMLCanvasElement, crop: Crop): Cut | null {
  const ctx = page.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const x = Math.max(0, Math.floor(crop.box[0] * page.width));
  const y = Math.max(0, Math.floor(crop.box[1] * page.height));
  const w = Math.min(page.width - x, Math.ceil(crop.box[2] * page.width));
  const h = Math.min(page.height - y, Math.ceil(crop.box[3] * page.height));
  if (w < 8 || h < 8) return null;

  // Trim the white around the drawing
  const { data } = ctx.getImageData(x, y, w, h);
  let left = w;
  let right = -1;
  let top = h;
  let bottom = -1;
  for (let row = 0; row < h; row++)
    for (let col = 0; col < w; col++) {
      const i = (row * w + col) * 4;
      if (data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245) continue;
      if (col < left) left = col;
      if (col > right) right = col;
      if (row < top) top = row;
      if (row > bottom) bottom = row;
    }
  if (right - left < 8 || bottom - top < 4) return null;
  const pad = 12;
  const cx = Math.max(0, left - pad);
  const cy = Math.max(0, top - pad);
  const height = Math.min(h, bottom + pad) - cy;
  return {
    picture: toPicture(page, x + cx, y + cy, Math.min(w, right + pad) - cx, height, 1600, 0.88),
    top: (y + cy) / page.height,
    bottom: (y + cy + height) / page.height,
  };
}

export function toPicture(source: HTMLCanvasElement, x: number, y: number, w: number, h: number, maxWidth: number, quality: number): Picture {
  const out = document.createElement('canvas');
  let scale = Math.min(1, maxWidth / w);
  for (let attempt = 0; ; attempt++) {
    out.width = Math.max(1, Math.round(w * scale));
    out.height = Math.max(1, Math.round(h * scale));
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('This browser could not prepare the figures.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, x, y, w, h, 0, 0, out.width, out.height);
    const picture = { dataUrl: out.toDataURL('image/jpeg', Math.max(0.5, quality - attempt * 0.08)), width: out.width, height: out.height };
    if (picture.dataUrl.length <= MAX_IMAGE_CHARS || attempt > 6) {
      release(out);
      return picture;
    }
    scale *= 0.85;
  }
}
