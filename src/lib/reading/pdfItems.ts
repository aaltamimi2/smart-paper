import type { PdfGraphic, PdfPageText } from './pdfLayout.ts';

/** The parts of pdf.js used here, so this file runs in the browser and in Node tests. */
interface PdfPageLike {
  pageNumber: number;
  getViewport(o: { scale: number }): { width: number; height: number; viewBox?: number[] };
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: any[] }>;
  getTextContent(): Promise<{ items: any[] }>;
  commonObjs: { get(id: string): any };
}
type Bounds = [number, number, number, number];
type Matrix = [number, number, number, number, number, number];

const multiply = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

/** Reads a page's text with real font names, and the boxes of everything drawn on it. */
export async function readPageItems(page: PdfPageLike, OPS: Record<string, number>): Promise<PdfPageText> {
  const viewport = page.getViewport({ scale: 1 });
  const [ox, oy] = viewport.viewBox ?? [0, 0];
  // Font names only become available once the operator list has loaded the fonts
  const operators = await page.getOperatorList();
  const content = await page.getTextContent();
  const names = new Map<string, string>();
  const fontName = (id: string): string => {
    if (!names.has(id)) {
      let name = id;
      try {
        name = page.commonObjs.get(id)?.name || id;
      } catch {
        // The font never loaded; position and size still work without its name
      }
      names.set(id, name.replace(/^[A-Z]{6}\+/, ''));
    }
    return names.get(id) as string;
  };
  const items = content.items
    // The round "S" and "sı" badges that ACS sets before "Supporting Information"
    .filter((it) => typeof it.str === 'string' && it.str !== 'sı' && !/PI_chars/.test(fontName(it.fontName)))
    .map((it) => {
      const [a, b, c, d, e, f] = it.transform as Matrix;
      // A dash that the font names but doesn't map to a character
      return { str: (it.str as string).replace(/\ufffd/g, '—'), x: e - ox, y: f - oy, width: it.width as number, size: Math.hypot(c, d), font: fontName(it.fontName), rotated: Math.abs(b) > Math.abs(a) };
    });
  return { pageNumber: page.pageNumber, width: viewport.width, height: viewport.height, items, graphics: readGraphics(operators, OPS, viewport, ox, oy) };
}

function readGraphics(list: { fnArray: number[]; argsArray: any[] }, OPS: Record<string, number>, page: { width: number; height: number }, ox: number, oy: number): PdfGraphic[] {
  const out: PdfGraphic[] = [];
  let ctm: Matrix = [1, 0, 0, 1, 0, 0];
  // Drawings are often cut off by a clip region, so what counts is the visible part
  let clip: Bounds = [0, 0, page.width, page.height];
  let clipNext = false;
  const stack: [Matrix, Bounds][] = [];
  let pending: Bounds | null = null;
  const painted = new Set([OPS.stroke, OPS.closeStroke, OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const place = ([x0, y0, x1, y1]: Bounds): Bounds => {
    const xs = [x0, x1, x0, x1];
    const ys = [y0, y0, y1, y1];
    const px = xs.map((x, i) => ctm[0] * x + ctm[2] * ys[i] + ctm[4] - ox);
    const py = xs.map((x, i) => ctm[1] * x + ctm[3] * ys[i] + ctm[5] - oy);
    return [Math.max(clip[0], Math.min(...px)), Math.max(clip[1], Math.min(...py)), Math.min(clip[2], Math.max(...px)), Math.min(clip[3], Math.max(...py))];
  };
  const applyClip = () => {
    if (clipNext && pending) {
      const c = place(pending);
      if (c[2] >= c[0] && c[3] >= c[1]) clip = c;
    }
    clipNext = false;
  };
  const add = (b: Bounds, image: boolean) => {
    const [x0, y0, x1, y1] = place(b);
    const g = { x0, y0, x1, y1, image };
    const whole = g.x1 - g.x0 > page.width * 0.92 && g.y1 - g.y0 > page.height * 0.8;
    if (g.x1 >= g.x0 && g.y1 >= g.y0 && !whole) out.push(g);
  };
  list.fnArray.forEach((fn, i) => {
    const args = list.argsArray[i];
    if (fn === OPS.save) stack.push([ctm, clip]);
    else if (fn === OPS.restore) [ctm, clip] = stack.pop() ?? [ctm, clip];
    else if (fn === OPS.transform) ctm = multiply(ctm, args as Matrix);
    else if (fn === OPS.paintFormXObjectBegin) {
      stack.push([ctm, clip]);
      if (args?.[0]) ctm = multiply(ctm, args[0] as Matrix);
      if (args?.[1]) {
        pending = [...(args[1] as number[])] as Bounds;
        clipNext = true;
        applyClip();
        pending = null;
      }
    } else if (fn === OPS.paintFormXObjectEnd) [ctm, clip] = stack.pop() ?? [ctm, clip];
    else if (fn === OPS.constructPath) {
      const [x0, y0, x1, y1] = args[2] as number[];
      pending = Number.isFinite(x0) ? [x0, y0, x1, y1] : null;
    } else if (painted.has(fn)) {
      if (pending) add(pending, false);
      applyClip();
      pending = null;
    } else if (fn === OPS.clip || fn === OPS.eoClip) clipNext = true;
    else if (fn === OPS.endPath) {
      applyClip();
      pending = null;
    }
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject || fn === OPS.paintImageXObjectRepeat) add([0, 0, 1, 1], true);
    // A one-pixel mask stretched into a rule
    else if (fn === OPS.paintSolidColorImageMask) add([0, 0, 1, 1], false);
    else if (fn === OPS.shadingFill && pending) add(pending, true);
  });
  return out;
}
