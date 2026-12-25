import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { CompileProgress, PaperAssetRecord, PaperDocument, PaperSegment, TableText } from '../types/paper';
import { READING_VERSION } from './again/version';
import { titleWithoutHeading } from './paperName';
import { readArxivId } from './paperView';
import { shownPages } from './pictureKeys';
import { doisIn, findPublished } from './published';
import { arxivHtmlSteps, assignPages, findArxivId, htmlLooksComplete } from './reading/arxivHtml';
import { StandardFonts } from './pdfFonts';
import { withListing } from './reading/authors';
import type { HtmlDocument, ReadingBlock, ReadingDocument } from './reading/blocks';
import { checkTables } from './reading/htmlTable';
import { readPageItems } from './reading/pdfItems';
import { isSamePicture, matchTables } from './reading/matchTables';
import { pdfLayoutSteps } from './reading/pdfLayout';
import type { PdfPageText } from './reading/pdfLines';
import { bandsIn, buildScript, planCrops, type Crop, type PaperScript } from './reading/script';
import { breathe, inSteps, oneAhead } from './reading/steps';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/** A chosen size, so that a phone can hold all pictures of a paper at once and send them soon */
const MAX_IMAGE_CHARS = 740000;
/** How wide a page is drawn, in pixels, before its figures and tables are cut out */
const PICTURE_PAGE_WIDTH = 1800;

export interface CompileParams {
  pdfBytes: ArrayBuffer;
  sourceType: 'pdf' | 'arxiv';
  sourceRef: string;
  ownerId: string;
  skipBoilerplate: boolean;
  /** Pages whose pictures are wanted besides those that the paper itself shows */
  morePages?: number[];
  onProgress?: (p: CompileProgress) => void;
  /**
   * Called once the paper can be read, before its pictures are cut, with the PDF. It is the same paper that is given
   * in the end: only the names of pictures, the places of a table's rows and the publication date still change.
   * Answers whether the paper is open now. Then a page that can't be drawn costs its pictures and not the paper.
   */
  onText?: (text: TextOfPaper, pdf: Uint8Array<ArrayBuffer>) => Promise<boolean>;
  /** Stops the cutting of pictures */
  signal?: AbortSignal;
}

/** A paper that can be read, and what is to be cut from its PDF. A device can keep it. */
export interface TextOfPaper {
  paper: PaperDocument;
  planned: [ReadingBlock, Crop][];
}

/** What a new paper has, whatever file it came from */
export function startOfPaper(ownerId: string, { segments, chapters, unread, estimatedDurationMs }: PaperScript) {
  const now = Date.now();
  return { ownerId, segments, chapters, unread, estimatedDurationMs, symbolRegistry: [], progressSegmentIndex: 0, createdAt: now, updatedAt: now };
}

/**
 * Turns a PDF into a paper that can be read aloud. No AI is involved: arXiv papers take their
 * words and equations from arXiv's own HTML, and everything else comes from the PDF's text and layout.
 */
export async function compilePdfIntoPaper(params: CompileParams): Promise<{ paper: PaperDocument; assets: PaperAssetRecord[] }> {
  const report = (label: string, detail: string, percent: number) => params.onProgress?.({ label, detail, percent });

  report('Opening the PDF', 'Reading the text of every page…', 4);
  let asked: Asked | undefined;
  const { pdf, pages } = await openPdf(params.pdfBytes, (n, of, page) => {
    report(`Reading page ${n} of ${of}`, 'Putting the text in reading order…', 4 + Math.round((n / of) * 36));
    // The first page names the paper, so arXiv can answer while the others are read
    const id = n === 1 && arxivIdOf([page], params);
    if (id) asked = askArxiv(id);
  });
  try {
    return await compilePages(pdf, pages, params, asked, report);
  } finally {
    await pdf.destroy();
  }
}

async function compilePages(
  pdf: pdfjsLib.PDFDocumentProxy,
  pages: PdfPageText[],
  params: CompileParams,
  early: Asked | undefined,
  report: (label: string, detail: string, percent: number) => void
): Promise<{ paper: PaperDocument; assets: PaperAssetRecord[] }> {
  const paperId = `paper_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  if (!pages.some((p) => p.items.some((it) => it.str.trim()))) {
    throw new Error('This PDF has no readable text. It looks like a scan, and scanned papers are not supported yet.');
  }

  report('Building the script', 'Working out headings, paragraphs, equations and figures…', 42);
  const arxivId = arxivIdOf(pages, params);
  const asked = arxivId && (early?.id === arxivId ? early : askArxiv(arxivId));
  if (arxivId) report('Getting exact equations from arXiv', `arXiv:${arxivId}`, 46);
  const { doc: read, from } = await readPages(pages, asked ? asked.html : null);
  const listed = asked ? await asked.listing : null;
  const doc = listed ? withListing(read, listed, pages.slice(0, 2).flatMap((p) => p.items.map((it) => it.str)).join(' ')) : read;
  const script = buildScript(doc, { skipBackMatter: params.skipBoilerplate });
  if (!script.segments.length) throw new Error('No readable text was found in this PDF.');
  const title = (doc.title || titleWithoutHeading(await writtenTitle(pdf), script.segments.map((s) => s.displayText)) || 'Untitled paper').slice(0, 380);
  // Without an answer it is asked again later; see usePublished
  const publishedOn = arxivId
    ? Promise.resolve(listed?.publishedOn || undefined)
    : findPublished({ title, sourceType: 'pdf', sourceRef: params.sourceRef }, doisOn(pages)).catch(() => undefined);

  const paper: PaperDocument = {
    ...startOfPaper(params.ownerId, script),
    id: paperId,
    title,
    authors: doc.authors.length > 580 ? `${doc.authors.slice(0, 560).replace(/,[^,]*$/, '')} and others` : doc.authors,
    venue: arxivId ? `arXiv:${arxivId}` : `${pdf.numPages} pages`,
    publishedOn: listed?.publishedOn || undefined,
    abstract: script.abstract.slice(0, 3800),
    sourceType: arxivId ? 'arxiv' : params.sourceType,
    sourceRef: (arxivId ?? params.sourceRef).slice(0, 280),
    pageCount: pdf.numPages,
    pronunciationGlossary: [
      { term: 'arXiv', spoken: 'archive' },
      { term: 'ReLU', spoken: 'rel-you' },
    ],
    readBy: { from, version: READING_VERSION[from] },
  };

  const text: TextOfPaper = { paper, planned: [...planCrops(doc)] };
  const isOpen = params.onText ? await params.onText(text, (await pdf.getData()) as Uint8Array<ArrayBuffer>) : false;
  const assets = await cutPictures(pdf, text, { ...params, report, isOpen });
  paper.publishedOn = await publishedOn;
  return { paper, assets };
}

/** Cuts the pictures of a paper whose text this device kept when the page was closed */
export async function cutKeptPictures(text: TextOfPaper, bytes: Uint8Array<ArrayBuffer>, signal: AbortSignal): Promise<PaperAssetRecord[]> {
  const { pdf } = await openPdf(bytes.buffer, undefined, 0);
  try {
    return await cutPictures(pdf, text, { signal, isOpen: true });
  } finally {
    await pdf.destroy();
  }
}

/** Cuts a paper's pictures out of its pages, and tells its passages which they have */
async function cutPictures(
  pdf: pdfjsLib.PDFDocumentProxy,
  { paper: { id: paperId, ownerId, segments }, planned }: TextOfPaper,
  { morePages = [], report, signal, isOpen }: Pick<CompileParams, 'morePages' | 'signal'> & { report?: (label: string, detail: string, percent: number) => void; isOpen: boolean }
): Promise<PaperAssetRecord[]> {
  const assets: PaperAssetRecord[] = [];
  const crops = planned.map(([, crop]) => crop);
  const cut = new Map<string, Cut>();
  // Figures whose place on the page is unknown show their whole page
  const standIns = segments.filter((s) => s.assetKey?.startsWith('page_')).map((s) => s.pageNumber);
  const kept = new Set([...shownPages(segments), ...standIns, ...morePages]);
  /** Pages that could not be drawn. Their pictures keep their names, so the reader sees that they are missing and can try again. */
  const failed = new Set<number>();
  const cropsOn = (n: number) => crops.filter((c) => c.page === n);
  const shown = Array.from({ length: pdf.numPages }, (_, i) => i + 1).filter((n) => cropsOn(n).length || kept.has(n));
  const fail = (n: number, err: unknown) => {
    if (!isOpen || signal?.aborted) throw err;
    console.warn(`The pictures of page ${n} could not be cut`, err);
    failed.add(n);
    return null;
  };
  const draw = async (n: number) => {
    signal?.throwIfAborted();
    report?.(`Preparing figures, page ${n} of ${pdf.numPages}`, 'Cutting out figures and tables…', 52 + Math.round((n / pdf.numPages) * 44));
    return renderPage(pdf, n, cropsOn(n).length ? PICTURE_PAGE_WIDTH : 1000).catch((err) => fail(n, err));
  };
  for await (const [n, drawn] of oneAhead(shown, draw)) {
    if (!drawn) continue;
    const record = (assetKey: string, kind: PaperAssetRecord['kind'], image: Picture): PaperAssetRecord => ({ ownerId, paperId, assetKey, kind, pageNumber: n, createdAt: Date.now(), ...image });
    const { canvas } = drawn;
    try {
      for (const crop of cropsOn(n)) {
        await breathe();
        const piece = cutOut(drawn, crop);
        if (!piece) {
          // A crop that came out empty falls back to its page
          kept.add(n);
          continue;
        }
        cut.set(crop.assetKey, piece);
        assets.push(record(crop.assetKey, crop.kind, piece.picture));
      }
      await breathe();
      if (kept.has(n)) assets.push(record(`page_${n}`, 'page', toPicture(canvas, 0, 0, canvas.width, canvas.height, 1000, 0.72)));
    } catch (err) {
      fail(n, err);
    }
    release(canvas);
  }
  placeRows(segments, planned, cut);
  const saved = new Set(assets.map((a) => a.assetKey));
  for (const s of segments) {
    const page = `page_${s.pageNumber}`;
    if (s.assetKey && !saved.has(s.assetKey) && !failed.has(s.pageNumber)) s.assetKey = page;
    // A page that is named but not kept would make the paper look incomplete
    if (saved.has(page)) s.pageAssetKey = page;
  }
  return assets;
}

/** The title that the file itself carries */
const writtenTitle = (pdf: pdfjsLib.PDFDocumentProxy): Promise<unknown> =>
  pdf.getMetadata().then(({ info }) => (info as { Title?: unknown }).Title, () => undefined);

async function openPdf(bytes: ArrayBuffer, onPage?: (n: number, of: number, page: PdfPageText) => void | Promise<void>, most = Infinity): Promise<{ pdf: pdfjsLib.PDFDocumentProxy; pages: PdfPageText[] }> {
  // Letters are drawn as shapes. Otherwise PDF.js adds every font of the PDF to our own page, and each
  // time Safari lays out all the text of the open paper again, which takes it half a second.
  const opening = pdfjsLib.getDocument({ data: new Uint8Array(bytes), disableFontFace: true, StandardFontDataFactory: StandardFonts });
  try {
    const pdf = await opening.promise;
    const pages: PdfPageText[] = [];
    for (let n = 1; n <= Math.min(pdf.numPages, most); n++) {
      const page = await pdf.getPage(n);
      pages.push(await readPageItems(page, pdfjsLib.OPS));
      page.cleanup();
      await onPage?.(n, pdf.numPages, pages[n - 1]);
    }
    return { pdf, pages };
  } catch (err) {
    await opening.destroy();
    const { name } = err as Error;
    if (name === 'PasswordException') throw new Error('This PDF is locked with a password. Add a copy that opens without one.');
    if (name === 'InvalidPDFException') throw new Error('This file isn’t a PDF that can be opened.');
    throw err;
  }
}

/** A journal prints a paper's DOI on its first page, or on the second behind a cover */
const DOI_PAGES = 2;

/** The DOIs on the first pages. What stands on one line without a gap is one piece, also where the PDF cuts it up. */
function doisOn(pages: PdfPageText[]): string[] {
  const lines = pages.slice(0, DOI_PAGES).map(({ items }) =>
    items.map((it, i) => {
      const last = items[i - 1];
      const goesOn = last && Math.abs(last.y - it.y) < 1 && Math.abs(it.x - last.x - last.width) < it.size * 0.15;
      return (goesOn ? '' : '\n') + it.str;
    }).join('')
  );
  return doisIn(lines.join('\n'));
}

/** The DOIs on the first pages of a PDF that was added before publication dates were kept */
export async function firstDois(pdfBytes: ArrayBuffer): Promise<string[]> {
  const { pdf, pages } = await openPdf(pdfBytes, undefined, DOI_PAGES);
  await pdf.destroy();
  return doisOn(pages);
}

/** Which arXiv paper this is, by the stamp on its first page or by where it came from */
const arxivIdOf = (pages: PdfPageText[], source: Pick<CompileParams, 'sourceType' | 'sourceRef'>): string | null =>
  findArxivId(pages) ?? (source.sourceType === 'arxiv' ? readArxivId(source.sourceRef) : null);

/** The paper in reading order: from arXiv's HTML where there is a good one, else from the PDF */
async function readPages(pages: PdfPageText[], arxiv: Promise<HtmlDocument | null> | null, rest = breathe) {
  const fromPdf = await inSteps(pdfLayoutSteps(pages), rest);
  const html = arxiv && (await readFromArxiv(arxiv, fromPdf, pages, rest));
  return html ? { doc: html, from: 'html' as const } : { doc: fromPdf, from: 'pdf' as const };
}

/**
 * Reads the tables of a paper that was added before tables were read. Every table of `segments` gets an
 * answer, null when its cells can't be read with certainty. Nothing else about the paper changes.
 * The reader may be using the page, so the work is done in small pieces, with `rest` between them.
 */
export async function readTablesAgain(
  source: Pick<CompileParams, 'pdfBytes' | 'sourceType' | 'sourceRef'>,
  segments: PaperSegment[],
  rest: () => Promise<void>
): Promise<{ id: string; table: TableText | null }[]> {
  const { pdf, pages } = await openPdf(source.pdfBytes, rest);
  try {
    const arxivId = arxivIdOf(pages, source);
    const { doc: whole } = await readPages(pages, arxivId ? fetchHtml(arxivId, rest) : null, rest);
    await rest();
    const doc = { ...whole, references: [], blocks: whole.blocks.filter((b) => b.kind === 'table' || b.cells) };
    const fresh = buildScript(doc, { skipBackMatter: false }).segments;
    const planned = [...planCrops(doc)];
    const found = matchTables(segments, fresh);
    // The rows' places count only in a picture that was cut from the same part of the page
    const same = planned.filter(([, crop]) => found.some(({ old, now }) => now?.table && now.assetKey === crop.assetKey && isSamePicture(old, now)));
    const cut = new Map<string, Span>();
    for (const [, crop] of same) {
      await rest();
      const drawn = await renderPage(pdf, crop.page, PICTURE_PAGE_WIDTH, crop.box);
      const ink = inkIn(drawn, crop);
      if (ink) cut.set(crop.assetKey, ink);
      release(drawn.canvas);
    }
    placeRows(fresh, same, cut);
    return found.map(({ old, now }) => ({ id: old.id, table: now?.table ?? null }));
  } finally {
    await pdf.destroy();
  }
}

/** What arXiv was asked about a paper. Nothing here fails: an answer that doesn't come is null. */
interface Asked {
  id: string;
  html: Promise<HtmlDocument | null>;
  listing: Promise<ArxivListing | null>;
}

const askArxiv = (id: string): Asked => ({ id, html: fetchHtml(id), listing: fetchListing(id) });

interface ArxivListing {
  title: string;
  authors: string[];
  /** The day of its first version */
  publishedOn?: string;
}

/** Title and authors as arXiv lists them. The paper's own first page is read for them when arXiv doesn't answer. */
async function fetchListing(id: string): Promise<ArxivListing | null> {
  try {
    const resp = await fetch(`/api/arxiv-listing?id=${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(10000),
    });
    const listing = resp.ok ? await resp.json() : null;
    return Array.isArray(listing?.authors) && listing.authors.length ? { title: String(listing.title ?? ''), authors: listing.authors.map(String), publishedOn: listing.publishedOn } : null;
  } catch {
    return null;
  }
}

/** What arXiv's HTML of a paper says, or null when there is none. */
async function fetchHtml(id: string, rest = breathe): Promise<HtmlDocument | null> {
  try {
    const resp = await fetch(`/api/arxiv-html?id=${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(30000),
    });
    return resp.ok ? await inSteps(arxivHtmlSteps(await resp.text()), rest) : null;
  } catch (err) {
    console.warn('arXiv HTML could not be read; reading from the PDF instead.', err);
    return null;
  }
}

/** The paper as arXiv's HTML gives it, or null when there is none or it doesn't match the PDF. */
async function readFromArxiv(arxiv: Promise<HtmlDocument | null>, fromPdf: ReadingDocument, pages: PdfPageText[], rest: () => Promise<void>): Promise<ReadingDocument | null> {
  try {
    const html = await arxiv;
    if (!html) return null;
    await rest();
    if (!htmlLooksComplete(html, fromPdf).ok) return null;
    await rest();
    const placed = assignPages(html, fromPdf);
    await rest();
    const doc = await inSteps(checkTables(placed, fromPdf, pages), rest);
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

export type Picture = Pick<PaperAssetRecord, 'dataUrl' | 'width' | 'height'>;

/** A page, or a strip of it that starts `above` pixels down a page of `height` pixels */
interface Drawn {
  canvas: HTMLCanvasElement;
  above: number;
  height: number;
}

/** Draws a page, or only the strip of it that `box` lies in */
async function renderPage(pdf: pdfjsLib.PDFDocumentProxy, n: number, targetWidth: number, box: Crop['box'] = [0, 0, 1, 1]): Promise<Drawn> {
  const page = await pdf.getPage(n);
  const scale = targetWidth / page.getViewport({ scale: 1 }).width;
  const height = Math.round(page.getViewport({ scale }).height);
  const above = Math.max(0, Math.floor(box[1] * height));
  const strip = Math.min(height - above, Math.ceil(box[3] * height) + 1);
  const viewport = page.getViewport({ scale, offsetY: -above });
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('This browser could not draw the page.');
  // Drawing for the screen waits for animation frames, which stop while a phone is locked or the
  // page is in the background. Drawing for print doesn't, so a page left half drawn starts over that way.
  for (let done = false; !done; ) {
    // Setting the size also clears what was drawn
    canvas.width = Math.round(viewport.width);
    canvas.height = strip;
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
  return { canvas, above, height };
}

/** Phones run out of canvas memory unless it is given back at once */
export function release(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** The part of a page's height that a picture shows, as fractions from the top */
interface Span {
  top: number;
  bottom: number;
}

/** Where the ink of a crop is on the canvas, with a little white around it */
interface Ink extends Span {
  box: [x: number, y: number, width: number, height: number];
}

interface Cut extends Span {
  picture: Picture;
}

/** Tells a table's rows where they stand in its picture */
function placeRows(segments: PaperSegment[], planned: [ReadingBlock, Crop][], cut: Map<string, Span>): void {
  for (const [block, { assetKey }] of planned) {
    const bands = block.cells?.pageBands;
    const piece = cut.get(assetKey);
    const table = segments.find((s) => s.assetKey === assetKey)?.table;
    if (bands && piece && table) table.rowBands = bandsIn(bands, piece.top, piece.bottom);
  }
}

function cutOut(drawn: Drawn, crop: Crop): Cut | null {
  const ink = inkIn(drawn, crop);
  return ink && { picture: toPicture(drawn.canvas, ...ink.box, 1600, 0.88), top: ink.top, bottom: ink.bottom };
}

function inkIn({ canvas, above, height: pageHeight }: Drawn, crop: Crop): Ink | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const x = Math.max(0, Math.floor(crop.box[0] * canvas.width));
  const y = Math.max(0, Math.floor(crop.box[1] * pageHeight) - above);
  const w = Math.min(canvas.width - x, Math.ceil(crop.box[2] * canvas.width));
  const h = Math.min(canvas.height - y, Math.ceil(crop.box[3] * pageHeight));
  if (w < 8 || h < 8) return null;

  // Trim the white around the drawing
  const { data } = ctx.getImageData(x, y, w, h);
  const isWhite = (row: number, col: number) => {
    const i = (row * w + col) * 4;
    return data[i] > 245 && data[i + 1] > 245 && data[i + 2] > 245;
  };
  let left = w;
  let right = -1;
  let top = h;
  let bottom = -1;
  // Only the white is looked at: each row from both ends, up to the ink that is known already
  for (let row = 0; row < h; row++) {
    let from = 0;
    while (from < w && isWhite(row, from)) from++;
    if (from === w) continue;
    let to = w - 1;
    while (to > right && isWhite(row, to)) to--;
    left = Math.min(left, from);
    right = Math.max(right, to);
    top = Math.min(top, row);
    bottom = row;
  }
  if (right - left < 8 || bottom - top < 4) return null;
  const pad = 12;
  const cx = Math.max(0, left - pad);
  const cy = Math.max(0, top - pad);
  const height = Math.min(h, bottom + pad) - cy;
  return {
    box: [x + cx, y + cy, Math.min(w, right + pad) - cx, height],
    top: (above + y + cy) / pageHeight,
    bottom: (above + y + cy + height) / pageHeight,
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
    const dataUrl = out.toDataURL('image/jpeg', Math.max(0.5, quality - attempt * 0.08));
    // What a canvas gives when it has no memory
    if (dataUrl === 'data:,') throw new Error('This browser could not prepare the figures.');
    const picture = { dataUrl, width: out.width, height: out.height };
    if (picture.dataUrl.length <= MAX_IMAGE_CHARS || attempt > 6) {
      release(out);
      return picture;
    }
    scale *= 0.85;
  }
}
