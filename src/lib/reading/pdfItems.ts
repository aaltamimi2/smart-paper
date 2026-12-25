import { joinAccents } from './accents.ts';
import { joinPieces } from './bracketPieces.ts';
import { closeSpaced, splitRaised, type TextRun } from './raisedPieces.ts';
import { placeSigns, addDrawnSigns, type DrawnPath, isDrawnSign } from './drawnSigns.ts';
import { orderFormulas, type RawText, splitFormulas } from './formulaForms.ts';
import { MATHTYPE_FONT, readShapes } from './glyphShapes.ts';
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
  '\u0001': '·', '\u0002': '×', '\u0003': '∗', '\u0005': '', '\u0006': '±', '\u000e': '°', '\u0011': '≡', '\u0014': '≤', '\u0015': '≥', '\u0018': '∼', '\u0019': '≈', '!': '→', '\u008a': ']', '½': '[', Þ: ')', ð: '(', '¼': '=', þ: '+',
  '’': '≃', '"': '↑', '#': '↓', '0': '′', '1': '∞', '2': '∈', '8': '∀', '9': '∃', f: '{', g: '}', h: '⟨', i: '⟩', j: '|', k: '‖', p: '√', r: '∇', y: '†', A: '𝒜', E: 'ℰ', F: 'ℱ', H: 'ℋ', L: 'ℒ', N: '𝒩', U: '𝒰',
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
  AdvP4C4E59: { '~': '˜', '\u0013': '´', '\u0014': 'ˇ', '\u0016': '¯', '^': 'ˆ', _: '˙', '€': '¨' },
  AdvP4C4E51: { ':': '.', ';': ',', '=': '/', '@': '∂', '‘': 'ℓ', '`': 'ℓ' },
  // The Royal Society of Chemistry's
  AdvPS4721B4: { ...GREEK, '4': 'φ' },
  AdvPS3F4C13: GREEK,
  AdvPS3ECA66: GREEK,
  AdvPi1: GREEK,
  AdvPi2: GREEK,
  AdvPS3FDD77: { s: '≠', x: '≃', z: '≈', '.': '…', '/': '⋯' },
  AdvPS7DA6: { '#': '≤', $: '≥', '.': '>', ',': '<' },
  AdvPS40C6FB: { '#': '⇌', '4': '↔', '/': '→', t: '⊥' },
  AdvPS4731B1: { N: '∞', f: '∝', '%': '≤', R: '≥' },
  AdvPS44A44B: { '^': '≡', D: '+', ']': '=', $: '·' },
  AdvPS3EA34C: { c: '•' },
  // Biophysical Journal's: "19 ± 8" is stored as "19 5 8"
  AdvPS586D: { '5': '±' },
  AdvPS4C0356: { C: '⟨', D: '⟩' },
  AdvPS3D56D5: { t: 'τ' },
  AdvPS3D85E2: { t: 'τ' },
  AdvPSMP10: { s: 'τ' },
  AdvPS4BD310: { m: 'μ' },
  AdvPS97F5: { x: '¸' },
  AdvPSSym: { Ó: '©' },
  // APS journals: "1/(γ − 2)" is stored as "1=(γ − 2)"
  AdvTTd0b5fdba: { '=': '/', ';': ',', ':': '.' },
  AdvOTb92eb7df: { '3': 'ε' },
  LucidaSansUnicode22: { '\u0002': 'Δ' },
  AdvTTab7e17fd: { '\u0008': '∈' },
  'AdvEls-ent5': { '1': '°' },
  'AdvEls-ent6': { Q: '=' },
  'AdvEls-ent7': { B: '∼' },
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
/** The bar over a root, drawn as a row of ligatures */
export const ROOT_BAR = '\ue100';

/** TeX hangs its large brackets below the point they are written at and builds a bar from pieces: moves them onto the line they belong to. */
function settleBigSigns<T extends PdfPageText['items'][number]>(signs: T[], items: T[]): T[] {
  const settle = (sign: T, y: number): T => {
    const near = items.filter((it) => it.str.trim() && Math.abs(it.y - y) < sign.size * 0.15 && it.x < sign.x + sign.width + sign.size && it.x + it.width > sign.x - sign.size);
    const line = near.sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y))[0];
    return line ? { ...sign, y: line.y, font: line.font } : sign;
  };
  return signs.flatMap((sign) => {
    if (sign.font !== 'CMEX10') return [sign];
    if (sign.str !== '|') return [settle(sign, sign.y - sign.size * 0.8)];
    const pieces = signs.filter((o) => o.str === '|' && o.font === 'CMEX10' && Math.abs(o.x - sign.x) < 0.3 && Math.abs(o.y - sign.y) < sign.size * 0.7);
    if (pieces.length !== 2) return [sign];
    const low = Math.min(...pieces.map((o) => o.y));
    return sign.y === low ? [settle(sign, low - sign.size * 0.26)] : [];
  });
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
  const signs = readShapes(page.commonObjs, operators, OPS, fontName);
  const { graphics, hidden, shown, paths, formulas, runs, blanks } = readGraphics(operators, OPS, viewport, ox, oy);
  let items = splitFormulas(splitRaised(closeSpaced(content.items, runs), runs), formulas, new Set(paths.filter(isDrawnSign).map((p) => p.form)))
    // The round "S" and "sı" badges that ACS sets before "Supporting Information"
    .filter((it) => typeof it.str === 'string' && it.str !== 'sı' && !/PI_chars/.test(fontName(it.fontName)))
    .map((it) => {
      const [a, b, c, d, e, f] = it.transform as Matrix;
      // A dash that the font names but doesn't map to a character
      const font = fontName(it.fontName);
      // Wiley's journals set "F I G U R E 1" and "T A B L E 1" with wide letters
      const str = (it.str as string).replace(/^(?:F I G U R E|T A B L E|S C H E M E)(?=\s|$)/, (label) => label.replace(/ /g, ''));
      return { str: decode([...str.replace(/[\ufe00-\ufe0f\u20d3]/g, '')].map((c) => signs(it.fontName, c) ?? c).join(''), font), x: e - ox, y: f - oy, width: it.width as number, size: Math.hypot(c, d), font: BIG_ALIAS.test(font) ? 'CMEX10' : font, rotated: Math.abs(b) > Math.abs(a), ...(it.form && { form: it.form as number }), ...(Math.abs(b) > Math.abs(a) && b < 0 ? { isDown: true } : {}) };
    });
  // Some fonts number a sign like a tab or a line's end, so PDF.js takes it for a space
  const lost = blanks.flatMap((r) => {
    const font = fontName(r.fontName);
    const isBig = BIG_ALIAS.test(font);
    const str = isBig ? ({ '\n': '⟨', '\v': '⟩', '\f': '|' } as Record<string, string>)[r.str] : MATHTYPE_FONT.test(font) && signs(r.fontName, r.str);
    if (!str) return [];
    const sign = { str, x: r.transform[4] - ox, y: r.transform[5] - oy, width: r.width, size: Math.hypot(r.transform[2], r.transform[3]), font: isBig ? 'CMEX10' : font, rotated: Math.abs(r.transform[1]) > Math.abs(r.transform[0]) };
    const around = items.find((it) => it.font === font && it.str.trim() && Math.abs(it.y - sign.y) < 0.5 && it.x < sign.x - 0.5 && it.x + it.width > sign.x + sign.width + 0.5);
    if (!around) return [sign];
    if (around.str.split(' ').length === 2) around.str = around.str.replace(' ', str);
    return [];
  });
  if (lost.length) items = placeSigns(items, settleBigSigns(lost, items));
  // Author manuscripts state spaces ten times as wide as they are, which looks like the gap between two columns
  items.forEach((it, i) => {
    const after = items[i + 1];
    if (it.str.trim() || it.width < it.size * 1.25 || !after || Math.abs(after.y - it.y) > it.size * 0.6) return;
    if (after.x > it.x && after.x < it.x + it.width * 0.5) it.width = after.x - it.x;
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
  // "≠" as a stroke and an equals sign
  items.forEach((it, i) => {
    const stroke = it.str.match(/\u0338\s*$/);
    const next = stroke && items.slice(i + 1, i + 4).find((n) => n.str.trim());
    if (!stroke || !next || Math.abs(next.x - it.x - it.width) > it.size * 0.4) return;
    const [sign] = next.str.trimStart();
    const whole = sign === '⪯' ? '⋠' : `${sign}\u0338`.normalize('NFC');
    if ([...whole].length !== 1) return;
    next.str = whole + next.str.trimStart().slice(sign.length);
    it.str = it.str.slice(0, stroke.index);
  });
  // PNAS sets the prime of "C′" as a raised full stop
  items.forEach((it, i) => {
    if (it.str !== '.' || !/^MTSYN/.test(it.font)) return;
    const letter = items.slice(Math.max(0, i - 4), i).reverse().find((o) => o.str.trim());
    if (letter && it.size < letter.size * 0.88 && it.y - letter.y > letter.size * 0.18 && it.y - letter.y < letter.size) it.str = '′';
  });
  // Two brackets written in one go, with what they hold set between them afterwards: "()" and "t" for "(t)"
  items = items.flatMap((it, i) => {
    const [, open, close] = it.str.match(/^\s*([([|⟨])\s*([)\]|⟩])\s*$/) ?? [];
    const width = it.size * 0.34;
    if (!open || it.width < width * 2.2) return [it];
    const held = items.slice(Math.max(0, i - 8), i + 9).some((o) => o !== it && o.str.trim() && Math.abs(o.y - it.y) < 0.6 && o.x > it.x + width * 0.5 && o.x + o.width < it.x + it.width - width * 0.3);
    return held ? [{ ...it, str: open, width }, { ...it, str: close, x: it.x + it.width - width, width }] : [it];
  });
  // The ring of "4 °C" stands on its number's line in most fonts, so it does in all
  items.forEach((it, i) => {
    const before = items[i - 1];
    if (it.str === '°' && /\d\s*$/.test(before?.str ?? '') && Math.abs(it.y - before.y) < before.size * 0.6) Object.assign(it, { y: before.y, size: before.size });
  });
  // The ring over the A of "2 Å" or "1-Å", stored on its own
  items.forEach((it, i) => {
    const after = items.slice(i + 1, i + 4).find((n) => !/^[−\s]*$/.test(n.str));
    // One font leaves all its accents without a name; those over other letters can't be told
    const isNameless = it.str === '\ufffd' && /^TeX_CM_Roman/.test(it.font);
    if (isNameless && /^\p{Ll}/u.test(after?.str ?? '') && /\p{L}$/u.test(items[i - 1]?.str ?? '')) Object.assign(it, { str: '', width: 0 });
    if ((it.str !== '˚' && !isNameless) || !after?.str.startsWith('A') || it.x < after.x - 1 || it.x > after.x + after.size * 0.6 || Math.abs(it.y - after.y) > after.size * 0.4) return;
    after.str = `Å${after.str.slice(1)}`;
    Object.assign(it, { str: '', width: 0 });
  });
  // An accent without a width of its own that follows its letter: "Schro", "̈", "dinger"
  items.forEach((it, i) => {
    const before = items[i - 1];
    if (!/^[\u0300-\u030c\u0327]$/.test(it.str) || /Math/.test(it.font) || !/\p{L}$/u.test(before?.str ?? '') || Math.abs(it.x - before.x - before.width) > 1.5) return;
    // The hat of "L̂" in a formula
    if (/^\p{L}$/u.test(before.str.trim()) && /[\u0302-\u0305\u0307]/.test(it.str) && !/^\p{Ll}/u.test(items[i + 1]?.str ?? '')) {
      it.x = before.x + before.width / 2;
      return;
    }
    // A bar over an "o" is the letter "ō"
    const whole = `${before.str.slice(-1)}${it.str === '\u0305' && /[oO]$/.test(before.str) ? '\u0304' : it.str}`.normalize('NFC');
    before.str = before.str.slice(0, -1) + whole;
    Object.assign(it, { str: '', width: 0 });
    // "Schrö", " ", "dinger": the space only ends the accent
    const [space, rest] = items.slice(i + 1, i + 3);
    if (space && !space.str.trim() && /^\p{Ll}/u.test(rest?.str ?? '') && Math.abs(rest.y - before.y) < 0.5 && rest.x - before.x - before.width < before.size * 0.08) Object.assign(space, { str: '', width: 0 });
  });
  // An accent inside a name, stored on its own: "S", "ˇ", "kolová"
  items.forEach((it, i) => {
    const before = items[i - 1];
    const after = items[i + 1];
    // The cedilla of "Gümüş" is set back under its letter
    if (it.str === '¸' && /[sScCtT]$/.test(before?.str ?? '') && it.x < before.x + before.width + 1 && it.x > before.x) {
      before.str = before.str.slice(0, -1) + compose(before.str.slice(-1), '¸');
      Object.assign(it, { str: '', width: 0 });
      return;
    }
    const isInWord = /^\p{Ll}{2}/u.test(after?.str ?? '') || (/^\p{Ll}/u.test(after?.str ?? '') && /\p{L}{3}$/u.test(`${items[i - 3]?.str ?? ''}${items[i - 2]?.str ?? ''}${before?.str ?? ''}`));
    if (!/^[˜´ˆ¨ˇ˚¸]$/.test(it.str) || !/\p{L}$/u.test(before?.str ?? '') || !isInWord || Math.abs(after.x - before.x - before.width) > 1.5) return;
    // Over the letter that follows it: "Universit", "´", "e"
    const onNext = it.x + it.width / 2 > after.x && compose(after.str[0], it.str);
    if (onNext) {
      after.str = onNext + after.str.slice(1);
      Object.assign(it, { str: '', width: 0 });
      return;
    }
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
  // Those bars are lines like any other, and their root sign, drawn last, comes before what is under them
  let bar: PdfGraphic | null = null;
  for (const it of items.filter((i) => i.str === ROOT_BAR)) {
    const sign = items.find((i) => i.str === '√' && Math.abs(i.x + i.width - it.x) < 1.5 && Math.abs(i.y - it.y) < 1);
    if (sign && items.indexOf(sign) > items.indexOf(it)) {
      items.splice(items.indexOf(sign), 1);
      items.splice(items.indexOf(it), 0, sign);
    }
    if (bar && Math.abs(bar.y0 - it.y) < 0.1 && it.x < bar.x1 + 1 && it.x > bar.x0) bar.x1 = Math.max(bar.x1, it.x + it.width);
    else graphics.push((bar = { x0: it.x, x1: it.x + it.width, y0: it.y, y1: it.y + 0.5, image: false }));
    Object.assign(it, { str: '', width: 0 });
  }
  // A figure cut out of another page brings the rest of that page along, out of sight
  const nearest = (it: { x: number; y: number }, at: [number, number][]) => Math.min(...at.filter(([x, y]) => Math.abs(it.y - y) < 0.5 && Math.abs(it.x - x) < 1).map(([x, y]) => Math.abs(it.x - x) + Math.abs(it.y - y)));
  // Hidden and visible text can begin on almost the same spot
  const isHidden = (it: { x: number; y: number }) => {
    const away = nearest(it, hidden);
    return away < Infinity && away <= nearest(it, shown);
  };
  // Author manuscripts set the text in Times and only the formulas in the plain STIX font
  const count = (font: RegExp) => items.reduce((n, it) => n + (font.test(it.font) ? it.str.length : 0), 0);
  if (count(/^STIX-Regular$/) < count(/^Times/)) for (const it of items) if (it.font === 'STIX-Regular') it.font = 'STIXMath';
  const drawn = addDrawnSigns(joinPieces(hidden.length ? items.filter((it) => !isHidden(it)) : items), graphics, paths);
  return { pageNumber: page.pageNumber, width: viewport.width, height: viewport.height, items: orderFormulas(drawn.items, drawn.graphics), graphics: drawn.graphics };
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
  // TeX's italic letters: an epsilon that the PDF names only by its number
  if (/^CMMI/.test(base)) return raw.replace(/\u000f/g, 'ϵ');
  // Dots drawn as thick circles, in front of a list's points
  if (/^LCIRCLE/i.test(base)) return raw.replace(/[\u0000-\u001f]/g, '•');
  // An apostrophe there is "≃", as TeX numbers it
  if (/^CMB?SY\d/.test(base)) return raw.replace(/'/g, '≃');
  const named = legacy ? [...str].map((c) => legacy[c] ?? c).join('') : /dingbat|wingding/i.test(font) ? str.replace(/[\uf020-\uf0fe]/g, '•') : readSymbolFont(str.replace(/\ufffd/g, '—'));
  if (BIG_ALIAS.test(font)) {
    if (/^(?:ffi)+$/.test(raw)) return ROOT_BAR;
    // Its first brackets sit one code later than in TeX's font
    // Its roots grow from "p" to "s"; a taller one has its top at "v" and pieces below
    if (/^[pqrsv]$/.test(named)) return '√';
    if (/^[tu]$/.test(named)) return '';
    return named.replace(/[\u0001-\u0008]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 1)).replace(/\(/g, '{').replace(/\)/g, '}');
  }
  // Letters and accents set one after the other: "Gon˜i", "65 A˚"
  return joinAccents(named, true).replace(/(\p{L})([`ˆ¸])/gu, (pair, letter: string, accent: string) => compose(letter, accent) ?? pair).replace(/(?:ffi){2,}/g, ROOT_BAR);
}

function readGraphics(list: { fnArray: number[]; argsArray: any[] }, OPS: Record<string, number>, page: { width: number; height: number }, ox: number, oy: number): { graphics: PdfGraphic[]; hidden: [number, number][]; shown: [number, number][]; paths: DrawnPath[]; formulas: Map<number, RawText[]>; runs: TextRun[]; blanks: RawText[] } {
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
  let steps: { fns: number[]; at: ArrayLike<number> } | null = null;
  const paths: DrawnPath[] = [];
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
  let rise = 0;
  let fontId = '';
  /** The letters of each small drawing with text in it, which is how some publishers place formulas */
  const formulas = new Map<number, RawText[]>();
  const runs: TextRun[] = [];
  /** Letters that a font numbers like a tab or a line's end */
  const blanks: RawText[] = [];
  const forms: number[] = [];
  let form = 0;
  const moveLine = (x: number, y: number) => (text = line = multiply(line, [1, 0, 0, 1, x, y]));
  const show = (glyphs: any[]) => {
    const at = multiply(ctm, text);
    const [x, y] = [at[4] - ox, at[5] - oy];
    const isOut = x < clip[0] - 3 || x > clip[2] + 3 || y < clip[1] - 3 || y > clip[3] + 3;
    if (isOut && x > 0 && x < page.width && y > 0 && y < page.height) hidden.push([x, y]);
    else if (!isOut) shown.push([x, y]);
    const letters = formulas.get(forms.at(-1) ?? 0);
    let width = 0;
    const [a, b, c, d, e, f] = multiply(at, [1, 0, 0, 1, 0, rise]);
    let str = '';
    for (const g of glyphs) {
      if (typeof g?.unicode === 'string') str += g.unicode;
      else if (typeof g === 'number' && g < -180 && str) str += ' ';
      if (letters && typeof g?.unicode === 'string') {
        const [a, b, c, d, e, f] = multiply(at, [1, 0, 0, 1, width * stretch, rise]);
        letters.push({ str: g.unicode, transform: [a * size, b * size, c * size, d * size, e, f], width: (g.width * size * Math.hypot(a, b) * stretch) / 1000, fontName: fontId, form: forms.at(-1) });
      }
      if (/^[\t\n\v\f\r]$/.test(g?.unicode ?? '')) {
        const [a, b, c, d, e, f] = multiply(at, [1, 0, 0, 1, width * stretch, rise]);
        blanks.push({ str: g.unicode, transform: [a * size, b * size, c * size, d * size, e, f], width: (g.width * size * Math.hypot(a, b) * stretch) / 1000, fontName: fontId });
      }
      if (typeof g === 'number') width -= (g * size) / 1000;
      else if (g) width += (g.width * size) / 1000 + spacing + (g.isSpace ? wordSpacing : 0);
    }
    if (str) runs.push({ str, transform: [a * size, b * size, c * size, d * size, e, f], width: width * Math.hypot(a, b) * stretch, fontName: fontId });
    text = multiply(text, [1, 0, 0, 1, width * stretch, 0]);
  };
  const pen: [number, (args: any[]) => void][] = [
    [OPS.beginText, () => (text = line = [1, 0, 0, 1, 0, 0])],
    [OPS.setTextMatrix, (args) => (text = line = (Array.isArray(args[0]) || ArrayBuffer.isView(args[0]) ? [...(args[0] as number[])] : [...args]) as Matrix)],
    [OPS.moveText, (args) => moveLine(args[0], args[1])],
    [OPS.setLeadingMoveText, (args) => ((leading = args[1]), moveLine(args[0], args[1]))],
    [OPS.setLeading, (args) => (leading = -args[0])],
    [OPS.nextLine, () => moveLine(0, leading)],
    [OPS.setFont, (args) => ([fontId, size] = args as [string, number])],
    [OPS.setTextRise, (args) => (rise = args[0])],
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
    if (g.x1 < g.x0 || g.y1 < g.y0 || whole) return null;
    out.push(g);
    return g;
  };
  /** The outline of a drawing that is small enough to be a sign */
  const addPath = (g: PdfGraphic) => {
    if (!steps?.fns?.length || g.x1 - g.x0 > 250 || g.y1 - g.y0 > 60 || steps.fns.length > 60) return;
    let outline = '';
    let i = 0;
    const points: [number, number][] = [];
    for (const step of steps.fns) {
      const [letter, count] = step === OPS.moveTo ? ['m', 2] : step === OPS.lineTo ? ['l', 2] : step === OPS.curveTo ? ['c', 6] : step === OPS.closePath ? ['z', 0] : ['', 0];
      if (!letter) return;
      outline += letter;
      i += count;
      if (!count) continue;
      const corner = (back: number): [number, number] => [ctm[0] * steps!.at[i - back] + ctm[2] * steps!.at[i - back + 1] + ctm[4] - ox, ctm[1] * steps!.at[i - back] + ctm[3] * steps!.at[i - back + 1] + ctm[5] - oy];
      const from = points[points.length - 1];
      const to = corner(2);
      // A curve can reach further than its two ends
      if (count === 6 && from)
        for (const t of [0.2, 0.35, 0.5, 0.65, 0.8]) {
          const at = (n: 0 | 1) => (1 - t) ** 3 * from[n] + 3 * (1 - t) ** 2 * t * corner(6)[n] + 3 * (1 - t) * t ** 2 * corner(4)[n] + t ** 3 * to[n];
          points.push([at(0), at(1)]);
        }
      points.push(to);
    }
    // PDF.js gives no proper box for an outline made of curves alone
    const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
    paths.push({ outline, points, box: { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }, graphic: g, form: forms.at(-1) });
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
      forms.push(++form);
      if (clip[2] - clip[0] < page.width * 0.5 && clip[3] - clip[1] < 90) formulas.set(form, []);
    } else if (fn === OPS.paintFormXObjectEnd) {
      [ctm, clip] = stack.pop() ?? [ctm, clip];
      forms.pop();
    }
    else if (fn === OPS.constructPath) {
      const [x0, y0, x1, y1] = args[2] as number[];
      pending = Number.isFinite(x0) ? [x0, y0, x1, y1] : null;
      steps = { fns: args[0], at: args[1] };
    } else if (painted.has(fn)) {
      const drawing = pending && add(pending, false);
      if (drawing && (fn === OPS.fill || fn === OPS.eoFill)) addPath(drawing);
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
  return { graphics: out, hidden, shown, paths, formulas, runs, blanks };
}
