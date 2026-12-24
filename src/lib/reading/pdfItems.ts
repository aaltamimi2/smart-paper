import { joinAccents } from './accents.ts';
import { readShapes } from './glyphShapes.ts';
import type { PdfGraphic, PdfPageText } from './pdfLines.ts';

/** The parts of pdf.js used here, so this file runs in the browser and in Node tests. */
interface PdfPageLike {
  pageNumber: number;
  getViewport(o: { scale: number }): { width: number; height: number; viewBox?: number[] };
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: any[] }>;
  getTextContent(): Promise<{ items: any[] }>;
  commonObjs: { get(id: string): any };
}
/** Greek letters stored under the Latin keys they are typed with */
const GREEK: Record<string, string> = {
  a: 'α', b: 'β', c: 'χ', d: 'δ', e: 'ε', f: 'φ', g: 'γ', h: 'η', i: 'ι', k: 'κ', l: 'λ', m: 'μ', n: 'ν', p: 'π', q: 'θ', r: 'ρ', s: 'σ', t: 'τ', u: 'ω', v: '∂', x: 'ξ', y: 'ψ', z: 'ζ',
  '3': 'ε', D: 'Δ', F: 'Φ', G: 'Γ', L: 'Λ', P: 'Π', S: 'Σ', U: 'Ω',
};
/** TeX's own signs, with the brackets and the plus where a Mac has "ð" and "þ" */
const TEX_SIGNS: Record<string, string> = {
  '\u0001': '·', '\u0002': '×', '\u0003': '∗', '\u0005': '', '\u0006': '±', '\u0011': '≡', '\u0014': '≤', '\u0015': '≥', '\u0018': '∼', '\u0019': '≈', '!': '→', '\u008a': ']', '½': '[', Þ: ')', ð: '(', '¼': '=', þ: '+',
  '’': '≃', '0': '′', '1': '∞', '2': '∈', '8': '∀', '9': '∃', f: '{', g: '}', h: '⟨', i: '⟩', j: '|', k: '‖', p: '√', r: '∇', y: '†', A: '𝒜', E: 'ℰ', F: 'ℱ', H: 'ℋ', L: 'ℒ', N: '𝒩',
};
/**
 * Fonts of a widespread journal typesetting system name no characters: a minus is stored as "x",
 * a bracket as "ð". The same names carry the same glyphs in every journal that uses them.
 */
const LEGACY_FONTS: Record<string, Record<string, string>> = {
  AdvP44E6F4: { x: '−', y: '∼', f: '≤', o: '≥', p: '→', r: '×', w: '≡', h: '∂', k: '′' },
  AdvP44D649: { a: 'α', b: 'β', c: 'γ', d: 'δ', e: 'ε', j: 'ξ', l: 'λ', m: 'μ', p: 'π', q: 'θ', r: 'ρ', s: 'σ', t: 'τ', y: 'ψ', Y: 'Ψ' },
  AdvP43B38B: { r: 'ρ' },
  AdvP45B6F5: { D: 'Δ', a: 'α', m: 'μ' },
  AdvP4068C: { B: '≈' },
  AdvP40798: { x: '°', '¡': '−' },
  AdvP414815: { '±': '≠' },
  AdvP7CAC: { f: '©' },
  AdvP4C4E74: TEX_SIGNS,
  AdvMacMthSyN: TEX_SIGNS,
  AdvP4C4E59: { '~': '˜', '\u0016': '¯', '^': 'ˆ', _: '˙' },
  AdvP4C4E51: { ':': '.', ';': ',', '=': '/', '@': '∂', '‘': 'ℓ', '`': 'ℓ' },
  // The Royal Society of Chemistry's
  AdvPS4721B4: GREEK,
  AdvPS3F4C13: GREEK,
  AdvPS3ECA66: GREEK,
  AdvPi1: GREEK,
  AdvPi2: GREEK,
  AdvPS3FDD77: { s: '≠', x: '≃', z: '≈', '.': '…', '/': '⋯' },
  AdvPS7DA6: { '#': '≤', $: '≥', '.': '>', ',': '<' },
  AdvPS40C6FB: { '#': '⇌', '4': '↔' },
  AdvPS4731B1: { N: '∞', f: '∝' },
  AdvPS44A44B: { '^': '≡' },
  AdvPS3EA34C: { c: '•' },
  // Cell Press's, from TeX's fonts; the last one holds a plus-minus and nothing else
  CM_Maths_Symbols: { '\u0000': '−', '\u0001': '·' },
  CM_Maths_Extension: { '\u0000': '(', '\u0001': ')' },
  TeX_CM_Maths_Italic: { ':': '.', ';': ',', '=': '/' },
  TeX_CM_Roman: { '~': '˜', _: '˙', '€': '¨' },
  'Universal-NewswithCommPi': { '5': '±' },
};
/** Joined letters that some fonts keep where Unicode has none: "signi\ue103cant" */
const JOINED: Record<string, string> = { '\ue09a': 'fj', '\ue09d': 'ft', '\ue103': 'fi', '\ue104': 'fl' };
/** Word keeps the characters of its Symbol font at U+F020 to U+F0FE, where no other font has a letter */
const SYMBOL_LETTERS = 'αβχδεφγηιϕκλμνοπθρστυϖωξψζ';
const SYMBOL_CAPITALS = 'ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ';
const SYMBOL_SIGNS: Record<number, string> = {
  0x22: '∀', 0x24: '∃', 0x27: '∋', 0x2a: '∗', 0x2d: '−', 0x40: '≅', 0x5c: '∴', 0x5e: '⊥', 0x7e: '∼', 0xa2: '′', 0xa3: '≤', 0xa4: '/', 0xa5: '∞', 0xab: '↔', 0xac: '←', 0xad: '↑', 0xae: '→', 0xaf: '↓',
  0xb0: '°', 0xb1: '±', 0xb2: '″', 0xb3: '≥', 0xb4: '×', 0xb5: '∝', 0xb6: '∂', 0xb7: '•', 0xb8: '÷', 0xb9: '≠', 0xba: '≡', 0xbb: '≈', 0xbc: '…', 0xc4: '⊗', 0xc5: '⊕', 0xc6: '∅', 0xc7: '∩', 0xc8: '∪',
  0xcc: '⊂', 0xcd: '⊆', 0xce: '∈', 0xcf: '∉', 0xd0: '∠', 0xd1: '∇', 0xd5: '∏', 0xd6: '√', 0xd7: '⋅', 0xd8: '¬', 0xd9: '∧', 0xda: '∨', 0xdb: '⇔', 0xdc: '⇐', 0xde: '⇒', 0xe1: '⟨', 0xe5: '∑', 0xf1: '⟩', 0xf2: '∫',
};
export function readSymbolFont(str: string): string {
  return str.replace(/[\uf020-\uf0fe]/g, (c) => {
    const code = c.charCodeAt(0) - 0xf000;
    if (code >= 0x61 && code <= 0x7a) return SYMBOL_LETTERS[code - 0x61];
    if (code >= 0x41 && code <= 0x5a) return SYMBOL_CAPITALS[code - 0x41];
    return SYMBOL_SIGNS[code] ?? (code < 0x7f ? String.fromCharCode(code) : c);
  });
}
/** One of them is TeX's own font of large brackets under another name */
const BIG_ALIAS = /^AdvP4C4E46/;
/** The bar over a root, drawn as a row of ligatures; the root can't be read as text then */
export const ROOT_BAR = '\ue100';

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
  const signs = readShapes(page.commonObjs, operators, OPS, fontName);
  const items = content.items
    // The round "S" and "sı" badges that ACS sets before "Supporting Information"
    .filter((it) => typeof it.str === 'string' && it.str !== 'sı' && !/PI_chars/.test(fontName(it.fontName)))
    .map((it) => {
      const [a, b, c, d, e, f] = it.transform as Matrix;
      // A dash that the font names but doesn't map to a character
      const font = fontName(it.fontName);
      // Wiley's journals set "F I G U R E 1" and "T A B L E 1" with wide letters
      const str = (it.str as string).replace(/^(?:F I G U R E|T A B L E|S C H E M E)(?=\s|$)/, (label) => label.replace(/ /g, ''));
      return { str: decode([...str].map((c) => signs(it.fontName, c) ?? c).join(''), font), x: e - ox, y: f - oy, width: it.width as number, size: Math.hypot(c, d), font: BIG_ALIAS.test(font) ? 'CMEX10' : font, rotated: Math.abs(b) > Math.abs(a), ...(Math.abs(b) > Math.abs(a) && b < 0 ? { isDown: true } : {}) };
    });
  // A raised dot between digits is a decimal point: "0·68", but not "4·10⁵"
  items.forEach((it, i) => {
    const before = items[i - 1];
    const after = items[i + 1];
    if (it.str !== '·' || !/\d$/.test(before?.str ?? '') || !/^\d/.test(after?.str ?? '') || /^10$/.test(after.str)) return;
    if (Math.abs(before.y - after.y) > 0.5 || before.font !== after.font) it.str = '.';
    else {
      Object.assign(after, { str: `${before.str}.${after.str}`, width: after.x + after.width - before.x, x: before.x });
      Object.assign(before, { str: '', width: 0 });
      Object.assign(it, { str: '', width: 0 });
    }
  });
  // An accent inside a name, stored on its own: "S", "ˇ", "kolová"
  items.forEach((it, i) => {
    const before = items[i - 1];
    const after = items[i + 1];
    if (!/^[˜´ˆ¨ˇ˚¸]$/.test(it.str) || !/\p{L}$/u.test(before?.str ?? '') || !/^\p{Ll}{2}/u.test(after?.str ?? '') || Math.abs(after.x - before.x - before.width) > 1.5) return;
    const whole = compose(before.str.slice(-1), it.str);
    if (!whole) return;
    before.str = before.str.slice(0, -1) + whole;
    Object.assign(it, { str: '', width: 0 });
  });
  // A letter printed twice on the same spot, to carry an accent
  items.forEach((it, i) => {
    const before = items[i - 1];
    if (before && it.str.length === 1 && it.str.trim() && it.str === before.str && it.font === before.font && Math.abs(it.x - before.x) < 0.3 && Math.abs(it.y - before.y) < 0.3) Object.assign(before, { str: '', width: 0 });
  });
  const { graphics, hidden, shown } = readGraphics(operators, OPS, viewport, ox, oy);
  // A figure cut out of another page brings the rest of that page along, out of sight
  const nearest = (it: { x: number; y: number }, at: [number, number][]) => Math.min(...at.filter(([x, y]) => Math.abs(it.y - y) < 0.5 && Math.abs(it.x - x) < 1).map(([x, y]) => Math.abs(it.x - x) + Math.abs(it.y - y)));
  // Hidden and visible text can begin on almost the same spot
  const isHidden = (it: { x: number; y: number }) => {
    const away = nearest(it, hidden);
    return away < Infinity && away <= nearest(it, shown);
  };
  return { pageNumber: page.pageNumber, width: viewport.width, height: viewport.height, items: hidden.length ? items.filter((it) => !isHidden(it)) : items, graphics };
}

const COMBINING: Record<string, string> = { '˜': '\u0303', '´': '\u0301', '`': '\u0300', 'ˆ': '\u0302', '¨': '\u0308', 'ˇ': '\u030c', '˚': '\u030a', '¸': '\u0327' };

/** "n" and "˜" as "ñ", or null when no such letter exists */
function compose(letter: string, accent: string): string | null {
  const whole = `${letter}${COMBINING[accent] ?? ''}`.normalize('NFC');
  return COMBINING[accent] && [...whole].length === 1 ? whole : null;
}

function decode(raw: string, font: string): string {
  const base = font.replace(/[+.].*$/, '');
  const legacy = LEGACY_FONTS[base];
  const str = base.startsWith('AdvOT') ? raw.replace(/[\ue09a\ue09d\ue103\ue104]/g, (c) => JOINED[c]) : raw;
  const named = legacy ? [...str].map((c) => legacy[c] ?? c).join('') : /dingbat|wingding/i.test(font) ? str.replace(/[\uf020-\uf0fe]/g, '•') : readSymbolFont(str.replace(/\ufffd/g, '—'));
  if (BIG_ALIAS.test(font)) {
    // Its first brackets sit one code later than in TeX's font
    if (named === 's') return '√';
    return named.replace(/[\u0001-\u0008]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 1)).replace(/\(/g, '{').replace(/\)/g, '}');
  }
  // Letters and accents set one after the other: "Gon˜i", "65 A˚"
  return joinAccents(named, true).replace(/(\p{L})([`ˆ¸])/gu, (pair, letter: string, accent: string) => compose(letter, accent) ?? pair).replace(/(?:ffi){2,}/g, ROOT_BAR);
}

function readGraphics(list: { fnArray: number[]; argsArray: any[] }, OPS: Record<string, number>, page: { width: number; height: number }, ox: number, oy: number): { graphics: PdfGraphic[]; hidden: [number, number][]; shown: [number, number][] } {
  const out: PdfGraphic[] = [];
  /** Where text begins that lies outside of what its clip region shows */
  const hidden: [number, number][] = [];
  const shown: [number, number][] = [];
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
  // The pen, followed only as far as needed to know where each piece of text starts
  let text: Matrix = [1, 0, 0, 1, 0, 0];
  let line = text;
  let size = 1;
  let spacing = 0;
  let wordSpacing = 0;
  let stretch = 1;
  let leading = 0;
  const moveLine = (x: number, y: number) => (text = line = multiply(line, [1, 0, 0, 1, x, y]));
  const show = (glyphs: any[]) => {
    const at = multiply(ctm, text);
    const [x, y] = [at[4] - ox, at[5] - oy];
    const isOut = x < clip[0] - 3 || x > clip[2] + 3 || y < clip[1] - 3 || y > clip[3] + 3;
    if (isOut && x > 0 && x < page.width && y > 0 && y < page.height) hidden.push([x, y]);
    else if (!isOut) shown.push([x, y]);
    let width = 0;
    for (const g of glyphs) {
      if (typeof g === 'number') width -= (g * size) / 1000;
      else if (g) width += (g.width * size) / 1000 + spacing + (g.isSpace ? wordSpacing : 0);
    }
    text = multiply(text, [1, 0, 0, 1, width * stretch, 0]);
  };
  const pen: [number, (args: any[]) => void][] = [
    [OPS.beginText, () => (text = line = [1, 0, 0, 1, 0, 0])],
    [OPS.setTextMatrix, (args) => (text = line = (Array.isArray(args[0]) || ArrayBuffer.isView(args[0]) ? [...(args[0] as number[])] : [...args]) as Matrix)],
    [OPS.moveText, (args) => moveLine(args[0], args[1])],
    [OPS.setLeadingMoveText, (args) => ((leading = args[1]), moveLine(args[0], args[1]))],
    [OPS.setLeading, (args) => (leading = -args[0])],
    [OPS.nextLine, () => moveLine(0, leading)],
    [OPS.setFont, (args) => (size = args[1])],
    [OPS.setCharSpacing, (args) => (spacing = args[0])],
    [OPS.setWordSpacing, (args) => (wordSpacing = args[0])],
    [OPS.setHScale, (args) => (stretch = args[0] / 100)],
    [OPS.showText, (args) => show(args[0])],
  ];
  const writes = new Map(pen);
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
    const write = writes.get(fn);
    if (write) write(args ?? []);
    else if (fn === OPS.save) stack.push([ctm, clip]);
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
  return { graphics: out, hidden, shown };
}
