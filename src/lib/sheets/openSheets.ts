import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PaperDocument } from '../../types/paper';
import { StandardFonts } from '../pdfFonts';
import { buildReaderBlocks, type ReaderBlock } from '../reader/document';
import { breathe, inSteps } from '../reading/steps';
import { readLetters, type PageText } from './letters';
import { placePaper, type Box, type PlacedPaper } from './place';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface SheetPicture {
  /** In pixels of the device */
  width: number;
  /** Light letters on a dark page. Figures keep their colours. */
  isDark: boolean;
  signal: AbortSignal;
}

/** The pages of a paper's PDF, and where the paper's words stand on them */
export interface Sheets extends PlacedPaper {
  blocks: ReaderBlock[];
  /** How high each page is, in its own widths */
  heights: number[];
  /** The share of the paper's passages that the PDF has */
  share: number;
  /** Draws a page, by its number from 1, into a new canvas */
  draw: (page: number, picture: SheetPicture) => Promise<HTMLCanvasElement>;
  close: () => void;
}

/** This PDF is another paper than the one that is open */
class OtherPdfError extends Error {
  override name = 'OtherPdfError';
}

/** Less than this is found in another paper, as headings and names of methods are the same everywhere */
const SAME_PAPER = 0.3;

export async function openSheets(paper: PaperDocument, bytes: ArrayBuffer): Promise<Sheets> {
  // Letters are drawn as shapes, as in pdfProcessor.ts. PDF.js takes the bytes away, so it gets a copy.
  const opening = pdfjsLib.getDocument({ data: new Uint8Array(bytes.slice(0)), disableFontFace: true, StandardFontDataFactory: StandardFonts });
  try {
    const pdf = await opening.promise;
    const pages = await Promise.all(
      Array.from({ length: pdf.numPages }, async (_, i): Promise<PageText> => {
        const page = await pdf.getPage(i + 1);
        const { width, height, transform } = page.getViewport({ scale: 1 });
        const { items } = await page.getTextContent();
        return { width, height, transform, items: items.filter((it) => 'str' in it) };
      })
    );
    const heights = pages.map((p) => p.height / p.width);
    const blocks = buildReaderBlocks(paper);
    await breathe();
    const letters = readLetters(pages);
    await breathe();
    const placed = await inSteps(placePaper(blocks, paper.segments, letters, heights), breathe);
    const words = paper.segments.filter((s) => s.type === 'prose' || s.type === 'heading');
    const share = words.filter((s) => placed.texts.has(paper.segments.indexOf(s))).length / Math.max(1, words.length);
    if (share < SAME_PAPER) throw new OtherPdfError('This PDF is another paper than the one that is open.');
    const figures = (n: number) => blocks.flatMap((b) => (b.kind === 'figure' || b.kind === 'table' ? [placed.boxes.get(b.placed.index)] : [])).filter((b): b is Box => b?.page === n);
    return {
      ...placed,
      blocks,
      heights,
      share,
      draw: (n, picture) => draw(pdf, n, figures(n), picture),
      close: () => void opening.destroy(),
    };
  } catch (err) {
    await opening.destroy();
    const { name } = err as Error;
    if (name === 'PasswordException') throw new Error('This PDF is locked with a password.');
    if (name === 'InvalidPDFException') throw new Error('This file isn’t a PDF that can be opened.');
    throw err;
  }
}

async function draw(pdf: pdfjsLib.PDFDocumentProxy, n: number, figures: Box[], { width, isDark, signal }: SheetPicture): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(n);
  signal.throwIfAborted();
  const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser could not draw the page.');
  const task = page.render({ canvasContext: ctx, viewport });
  const stop = () => task.cancel();
  signal.addEventListener('abort', stop, { once: true });
  try {
    await task.promise;
  } catch (err) {
    // Phones run out of canvas memory unless it is given back at once
    canvas.width = canvas.height = 0;
    throw err;
  } finally {
    signal.removeEventListener('abort', stop);
  }
  page.cleanup();
  if (isDark) darken(ctx, canvas, figures);
  return canvas;
}

/** Turns black on white into white on black, except in figures, which only lose some of their glare */
function darken(ctx: CanvasRenderingContext2D, { width, height }: HTMLCanvasElement, figures: Box[]): void {
  const outside = new Path2D();
  const inside = new Path2D();
  outside.rect(0, 0, width, height);
  for (const { x, y, w, h } of figures) for (const path of [outside, inside]) path.rect(x * width, y * width, w * width, h * width);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'difference';
  ctx.fillStyle = '#fff';
  ctx.fill(outside, 'evenodd');
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = 'rgb(0 0 0 / 0.2)';
  ctx.fill(inside);
}
