import type { PdfGraphic } from './pdfLines.ts';

/**
 * The publishers behind ACS, APS, AIP and NIH manuscripts leave Greek letters, minus signs, roots and
 * brackets out of a page's text and draw them as little pictures instead: "where  is the" for "where
 * λ is the". They all draw them from the same outlines, so the steps of an outline (move, line,
 * curve, close) tell which sign it is.
 */

/** The sign, its height and how far it starts above the baseline (both in parts of the letter size), and its outline */
const SIGNS: [string, number, number, string][] = [
  ['l', 0.68, -0.01, 'mcclcccccclcccccz'],
  ['Γ', 0.66, 0, 'mlllclclllclclclz'],
  ['Δ', 0.67, 0, 'mllllzmlllz'],
  ['Θ', 0.68, -0.01, 'mcclclclcclclclzmcccccczmccccccccz'],
  ['Θ', 0.7, -0.02, 'mcclclclcclclclzmcccczmcccccccz'],
  ['Λ', 0.67, 0, 'mlclllclllcclllccccccclclllz'],
  ['Ξ', 0.66, 0.01, 'mllllclclzmllclclllclclzmllclclllz'],
  ['Π', 0.66, 0, 'mlclclllclclllclclclcllz'],
  ['Σ', 0.66, 0, 'mlcllllclllllllllz'],
  ['Φ', 0.66, 0, 'mclllclcccccllclllcllcccccccclzmcccclzmcclz'],
  ['Ψ', 0.685, 0, 'mccccccllclllcllcccccclccccclclllclccccclz'],
  ['Ω', 0.68, 0, 'mllcllccccccllcllllccccccllz'],
  ['α', 0.455, -0.01, 'mllccccccclccllzmcccccccz'],
  ['α', 0.465, -0.01, 'mllccccccccclcclzmccccccccz'],
  ['β', 0.885, -0.2, 'mclclcccclccccccclzmcccccccccclz'],
  ['γ', 0.635, -0.2, 'mllccccclccccccccccccclz'],
  ['δ', 0.68, -0.01, 'mccccccccccccccccccccccczmccccccz'],
  ['ε', 0.455, -0.01, 'mccccccccccccccccccccclz'],
  ['ε', 0.47, -0.02, 'mccclcccccccccccccccclz'],
  ['ζ', 0.86, -0.18, 'mcclccccccccccccccccccclz'],
  ['ζ', 0.895, -0.2, 'mcccccccccccccccccccccccclz'],
  ['η', 0.65, -0.2, 'mcccclccccccccclllccclcclcclccclz'],
  ['η', 0.66, -0.21, 'mlccclcccllcccccclcclcccclz'],
  ['θ', 0.695, -0.01, 'mcccccczmccccclzmcccccclz'],
  ['θ', 0.705, -0.01, 'mcccccczmcccclzmcccclz'],
  ['κ', 0.455, -0.01, 'mllcllccllllcclclcccccclz'],
  ['κ', 0.47, -0.01, 'mlcllcclllllcccccclclccccccclz'],
  ['λ', 0.7, -0.015, 'mccccclccclllccccclz'],
  ['λ', 0.71, -0.02, 'mccccclccccccclccllllccclz'],
  ['μ', 0.635, -0.2, 'mccclllcccclllclcccccccllccclz'],
  ['μ', 0.65, -0.2, 'mccclllccclllclclcccclccclz'],
  ['μ', 0.66, -0.2, 'mcclcclcclllcclllclclz'],
  ['ν', 0.46, -0.02, 'mcllllcclccccccclz'],
  ['ν', 0.47, -0.02, 'mcllclccllccccclz'],
  ['ν', 0.48, -0.02, 'mcccccllllcllccccclz'],
  ['ξ', 0.86, -0.18, 'mcccccccccccccccccccccccccccccccclz'],
  ['π', 0.44, -0.02, 'mlclcllcccccccllccclcccccllz'],
  ['ρ', 0.645, -0.2, 'mclclcccccccclzmcccccccz'],
  ['ρ', 0.655, -0.21, 'mclclcccccclzmcccccclz'],
  ['σ', 0.43, -0.01, 'mlccccccccllzmccccz'],
  ['τ', 0.43, -0.01, 'mlclclccclcccllz'],
  ['φ', 0.65, -0.205, 'mcccclcccclllccccccccclzmcccccclz'],
  ['χ', 0.65, -0.21, 'mllcccccccclccllllccclccclz'],
  ['ψ', 0.645, -0.205, 'mlccccccclllcccllccccllllcccccclz'],
  ['ψ', 0.65, -0.2, 'mlcccccclllcccllccclllcccccclz'],
  ['ω', 0.44, -0.01, 'mlccccccccccccccccllccccccccccclz'],
  ['ϕ', 0.885, -0.205, 'mlllccccccclllccccccclzmcccclzmccccclz'],
  ['ϕ', 0.89, -0.2, 'mllccccclllccclzmccclzmccclz'],
  ['ϱ', 0.68, -0.21, 'mcccccclcccccccccccccclzmcccccccccz'],
  ['ϵ', 0.475, -0.01, 'mcclllccccclllccccclz'],
  ['′', 0.275, 0.455, 'mllccccclz'],
  ['″', 0.28, 0.45, 'mllccclzmllccclz'],
  ['ℂ', 0.685, -0.01, 'mlcclccllcccczmcclz'],
  ['ℋ', 0.75, -0.03, 'mlccccccccccccccccccccccccccccclcccccz'],
  ['ℋ', 0.75, -0.035, 'mlccccccccccccccccccccccccccccccclcccccz'],
  ['ℏ', 0.69, -0.01, 'mccclcccllllllclclccllllllcccclccclz'],
  ['ℐ', 0.72, -0.02, 'mcccccccccccccccccccccccccccz'],
  ['ℒ', 0.77, -0.08, 'mlcclccccclcccccccccccclccccz'],
  ['ℒ', 0.775, -0.085, 'mlccccccccclccccccccccclccccz'],
  ['ℙ', 0.65, 0, 'mccllllccczmcclcczmllllz'],
  ['ℛ', 0.71, -0.02, 'mcclcccccccccccccccccccccccccczmccccccz'],
  ['ℛ', 0.7, -0.01, 'mccccclccccccccccclcccccccccczmcccccccz'],
  ['ℜ', 0.73, -0.03, 'mcccccclcclcccccccclccccccccccccccllccclcclclzmccccclz'],
  ['ℝ', 0.66, 0, 'mlcccclllllllzmcclccczmllllz'],
  ['ℬ', 0.71, -0.03, 'mccccclcccccccccccclcccccccczmccccccczmccccccz'],
  ['ℰ', 0.7, -0.01, 'mcccccccclccccccclccccccccccccccz'],
  ['ℱ', 0.77, -0.07, 'mcccccccccccccccclcccccccclclclcccccz'],
  ['←', 0.4, 0.05, 'mllccclclclccclz'],
  ['↑', 0.82, -0.15, 'mclclccclllccclz'],
  ['→', 0.395, 0.055, 'mclccclllccclclz'],
  ['↓', 0.82, -0.15, 'mccclllccclclclz'],
  ['↔', 0.39, 0.06, 'mclccclccclclclccclccclclz'],
  ['⇒', 0.61, -0.05, 'mcccclccccclllcclllccclcccclz'],
  ['⇔', 0.53, -0.01, 'mclcccclcccclclclccccclccccccclclzmcclcclz'],
  ['∀', 0.66, 0, 'mllllllllzmlllz'],
  ['∂', 0.67, -0.01, 'mccccccccccccclzmcccccz'],
  ['∈', 0.56, -0.03, 'mllclllclllcccclz'],
  ['∉', 0.81, -0.15, 'mllcllllllllllllcclllclzmllclzmlclz'],
  ['∏', 1.38, -0.4, 'mllclcllllclclllllclllclllz'],
  ['∑', 1.38, -0.4, 'mlcllllclllllllz'],
  ['−', 0.06, 0.22, 'mllllz'],
  ['∝', 0.43, 0, 'mclclcccccccccclzmccccccclz'],
  ['∞', 0.43, 0, 'mcccccccccccczmccccccclzmccccccclz'],
  ['∩', 0.57, -0.04, 'mlcclllccllz'],
  ['∪', 0.57, -0.04, 'mllcclllcclz'],
  ['∫', 1.84, -0.65, 'mcccccccccclccccccclz'],
  ['∫', 2, -0.75, 'mccccccclccccccclz'],
  ['∼', 0.225, 0.14, 'mccccclccccclz'],
  ['≃', 0.39, 0.06, 'mccccclccccclzmllllz'],
  ['≈', 0.47, 0.02, 'mccccclccccclzmccccclccccclz'],
  ['≔', 0.34, 0.08, 'mllllzmllllzmcccccczmccccz'],
  ['≠', 0.825, -0.155, 'mllllllllllllllllllllz'],
  ['≡', 0.43, 0.04, 'mllllzmllllzmllllz'],
  ['≤', 0.715, -0.11, 'mlllllllzmllllz'],
  ['≪', 0.56, -0.03, 'mlllllllzmlllllllz'],
  ['⊖', 0.73, 0, 'mccccccczmcccclzmcccclz'],
  ['⊗', 0.74, -0.12, 'mccccccczmlclzmlclzmlclzmcllz'],
  ['𝒟', 0.69, -0.02, 'mcccccccccccccclccclccczmccccccccccz'],
  ['𝒢', 0.84, -0.16, 'mlcccccccccccccccccccccccccccccclcccccccccz'],
  ['𝒦', 0.72, -0.025, 'mcclcccccccccccccccccccccccccccccllcz'],
  ['𝒩', 0.72, -0.04, 'mlccllcccccccccccccccccccccz'],
  ['𝒩', 0.73, 0, 'mccclccccclcccccccccccllccccclz'],
  ['𝒪', 0.74, -0.02, 'mcccccccccccccccccccz'],
  ['𝒫', 0.71, -0.03, 'mcccccccccccllcccccclcczmcccccccz'],
  ['𝒬', 0.78, -0.06, 'mcccccccccccccccccccccccccccccz'],
  ['𝒬', 0.78, -0.06, 'mccccccccccccccccccccccccccccccz'],
  ['𝒯', 0.7, -0.02, 'mcccccccccccccccccccccccz'],
  ['𝒰', 0.715, -0.03, 'mlcccccccclcccccccccccccccccccccz'],
  ['𝔸', 0.67, 0, 'mllclclclzmlllzmllllz'],
  ['𝔹', 0.66, 0, 'mcclccclllcczmccllcczmcccllczmllllz'],
  ['𝔾', 0.68, -0.02, 'mlllccclccllcccczmcclz'],
  ['𝕌', 0.68, -0.01, 'mlllcccclllccccczmcclllcz'],
  ['𝕍', 0.67, -0.01, 'mlccllllzmllllz'],
  ['𝕏', 0.66, 0, 'mllllllllllllzmllllz'],
  ['𝕐', 0.66, 0, 'mlcclclllczmllllz'],
];
const BY_OUTLINE = new Map(SIGNS.map(([sign, height, rise, outline]) => [outline, { sign, height, rise }]));

/** Signs of any height: brackets, whose sides mirror each other, and roots */
const PAIRS: Record<string, [string, string]> = {
  mlllllllz: ['⟨', '⟩'],
  mlllllz: ['⟨', '⟩'],
  mcclcclz: ['(', ')'],
  mllclclllllz: ['[', ']'],
  mllllclclllz: ['[', ']'],
  mclcclclcclcclcclz: ['{', '}'],
  mcclclcclclcclcclz: ['{', '}'],
};
/** Set over a letter; without a letter under them, a tilde is "about" and a dot is a product */
const OVER: Record<string, [string, string?]> = {
  mcccclcccclz: ['˜', '∼'],
  mcclcclcclcclz: ['˜', '∼'],
  mccccz: ['˙', '·'],
  mccccczmcccccz: ['¨'],
  mllcclllclclz: ['˘'],
  mlllllllllz: ['⃗'],
  mlllllllz: ['ˆ'],
  mllcccccclllcllz: ['⃗'],
};
const ROOTS = new Set(['mllllllllllz', 'mcclllllllllllz']);
const ACCENTS = new Set(['˜', '⃗', '˘', '˙', '¨', '¯', 'ˆ']);
const isLetter = (it: { str: string }): boolean => /^\p{L}$/u.test(it.str.trim());

export interface DrawnPath {
  outline: string;
  points: [number, number][];
  box: { x0: number; y0: number; x1: number; y1: number };
  graphic: PdfGraphic;
  /** The drawing it is in, with the text of the same formula */
  form?: number;
}

/** Whether an outline is one of a sign that means something by itself */
export const isDrawnSign = (p: DrawnPath): boolean => (BY_OUTLINE.get(p.outline)?.sign ?? '−') !== '−' || p.outline in PAIRS || ROOTS.has(p.outline);

interface Item {
  str: string;
  x: number;
  y: number;
  width: number;
  size: number;
  font: string;
  rotated?: boolean;
  form?: number;
}

export const SIGN_FONT = 'DrawnMath';
/** Tall signs hang from their top, like those of TeX's extension font */
export const TALL_SIGN_FONT = 'DrawnMathExtension';

/** Puts the signs that are drawn on a page among its text, and takes them out of its drawings */
export function addDrawnSigns<T extends Item>(items: T[], graphics: PdfGraphic[], paths: DrawnPath[]): { items: T[]; graphics: PdfGraphic[] } {
  const isTheirs = paths.some((p) => (BY_OUTLINE.get(p.outline)?.sign ?? '−') !== '−' || p.outline === 'mcclcclz' || ROOTS.has(p.outline));
  if (!isTheirs) return { items, graphics };
  const text = items.filter((it) => it.str.trim() && !it.rotated);
  const used = new Set<PdfGraphic>();
  const bars: PdfGraphic[] = [];
  const signs: Item[] = [];
  const nextTo = (b: DrawnPath['box'], reach: number) =>
    [...text, ...signs].filter((it) => (it.font === TALL_SIGN_FONT ? it.y - it.size * 1.2 < b.y1 && it.y > b.y0 : it.y < b.y1 && it.y + it.size * 0.7 > b.y0) && (Math.abs(b.x0 - it.x - it.width) < reach || Math.abs(it.x - b.x1) < reach || (it.x < b.x1 && it.x + it.width > b.x0)));
  const written = new Set(items.flatMap((it) => it.form ?? []));
  const isAlone = (p: DrawnPath, reach: number) => !(p.form && written.has(p.form)) && !nextTo(p.box, reach).length;
  const add = (p: DrawnPath, sign: Item) => {
    signs.push({ ...sign, ...(p.form && { form: p.form }) });
    used.add(p.graphic);
  };

  for (const p of paths) {
    const known = BY_OUTLINE.get(p.outline);
    if (!known) continue;
    const { x0, y0, x1, y1 } = p.box;
    const [w, h] = [x1 - x0, y1 - y0];
    let { sign } = known;
    // A minus lies flat; the same four corners upright are a bar
    if (sign === '−' && (w < h * 4 || w > h * 16)) continue;
    if (sign === '≤' && !pointsLeft(p)) sign = '≥';
    // Upside down, a delta is the sign of a gradient
    if (sign === 'Δ' && p.points.filter(([, y]) => y > y1 - h * 0.1).length > p.points.filter(([, y]) => y < y0 + h * 0.1).length) sign = '∇';
    const size = sign === '−' ? w / 0.55 : h / known.height;
    // A minus right on top of a letter is its bar
    const barred = sign === '−' && [...text, ...signs].find((it) => isLetter(it) && Math.abs(it.x + it.width / 2 - (x0 + x1) / 2) < it.size * 0.17 && y0 > it.y + it.size * 0.47 && y0 < it.y + it.size * 0.86 && w < it.width + 3.2);
    if (size < 3 || size > 20 || (!barred && isAlone(p, size * 1.6))) continue;
    // An arrow close over a letter makes it a vector
    const letter = sign === '→' && text.find((it) => /^\p{L}{1,3}$/u.test(it.str.trim()) && Math.abs(it.x + it.width / 2 - (x0 + x1) / 2) < 1.6 && y0 > it.y + it.size * 0.46 && y0 < it.y + it.size * 0.95 && w < it.width + 4);
    if (letter) add(p, { str: '⃗', x: x0, y: letter.y, width: w, size: letter.size, font: SIGN_FONT });
    else if (barred) add(p, { str: '¯', x: x0, y: barred.y, width: w, size: barred.size, font: SIGN_FONT });
    // Large operators hang from their top
    else if (/[∑∏∫]/.test(sign)) add(p, { str: sign, x: x0, y: y1, width: w, size: h, font: TALL_SIGN_FONT });
    else add(p, { str: sign, x: x0, y: y0 - known.rise * size, width: w, size, font: SIGN_FONT });
  }
  const isInDrawing = (p: DrawnPath) => paths.some((q) => q !== p && q.box.x0 < p.box.x0 && q.box.x1 > p.box.x1 && q.box.y0 < p.box.y0 && q.box.y1 > p.box.y1);
  const size = sizeOf(text);
  for (const p of paths) {
    const over = OVER[p.outline];
    if (!over) continue;
    const { x0, y0, x1, y1 } = p.box;
    // Upright, the outline of a hat is that of ⟨
    if (over[0] === 'ˆ' && x1 - x0 < y1 - y0) continue;
    const middle = (x0 + x1) / 2;
    const under = [...text, ...signs].find((it) => it.str.trim().length < 4 && it.x < middle && it.x + it.width > middle - 0.5 && y0 > it.y + it.size * 0.4 && y1 < it.y + it.size * 1.3);
    // The small ones are the tips of an arrow
    if (under && over[0] === 'ˆ' && x1 - x0 < under.size * 0.25) continue;
    if (under) add(p, { str: over[0], x: x0, y: under.y, width: x1 - x0, size: under.size, font: SIGN_FONT });
    else if (over[1] && !isInDrawing(p)) {
      const beside = nextTo(p.box, size * 0.7).find((it) => Math.abs((y0 + y1) / 2 - it.y - it.size * 0.25) < it.size * 0.08);
      if (beside) add(p, { str: over[1], x: x0, y: beside.y, width: x1 - x0, size: beside.size, font: SIGN_FONT });
    }
  }
  for (const p of paths) {
    const { x0, y0, x1, y1 } = p.box;
    const [w, h] = [x1 - x0, y1 - y0];
    if (used.has(p.graphic) || isAlone(p, size * 0.6) || h < size * 0.4 || h > size * 5) continue;
    if (ROOTS.has(p.outline)) {
      // The hook ends where the line over the root begins
      const hook = Math.min(...p.points.filter(([, y]) => y > y1 - Math.max(0.4, h * 0.03)).map(([x]) => x)) - x0;
      add(p, { str: '√', x: x0, y: y1, width: hook, size: h, font: TALL_SIGN_FONT });
      bars.push({ x0: x0 + hook, x1, y0: y1 - 0.5, y1, image: false });
      continue;
    }
    const isBar = /^mllll?z$/.test(p.outline) && w < 1 && h > size * (p.form && written.has(p.form) ? 0.6 : 0.85);
    const isDouble = p.outline === 'mllllzmllllz' && w < 4 && h > size * 0.6;
    const pair = PAIRS[p.outline];
    if ((!pair && !isBar && !isDouble) || w > h * 0.45 || w > size) continue;
    // One stroke hollowed out is the "1" with a double line that stands for the identity
    const isHollow = isDouble && Math.min(...p.points.slice(5).map(([x]) => x)) > x0 + w * 0.05 && Math.max(...p.points.slice(5).map(([x]) => x)) < x1 - w * 0.05;
    const str = isHollow ? '1' : isDouble ? '‖' : pair ? pair[pointsLeft(p) ? 0 : 1] : '|';
    // As tall as the letters, a bracket is set like one of them
    if (isHollow) add(p, { str, x: x0, y: y0, width: w, size: h / 0.66, font: SIGN_FONT });
    else if (h < size * 1.25) {
      const middle = (y0 + y1) / 2;
      const off = (it: Item) => Math.abs(it.y + it.size * 0.25 - middle);
      const beside = isBar && nextTo(p.box, size * 0.6).filter((it) => it.str.trim() && it.font !== TALL_SIGN_FONT).sort((a, b) => off(a) - off(b))[0];
      add(p, beside && off(beside) < 1 ? { str, x: x0, y: beside.y, width: w, size: beside.size, font: SIGN_FONT } : { str, x: x0, y: y0 + h / 4, width: w, size: h, font: SIGN_FONT });
    }
    else add(p, { str, x: x0, y: y1, width: w, size: h / 1.2, font: TALL_SIGN_FONT });
  }
  if (!signs.length) return { items, graphics };
  return { items: placeSigns(items, signs as T[]), graphics: [...graphics.filter((g) => !used.has(g)), ...bars] };
}

/** Whether the middle of a shape lies further left than its ends, as in "(", "[", "{", "⟨" and "≤" */
function pointsLeft({ points, box }: DrawnPath): boolean {
  const middle = (box.y0 + box.y1) / 2;
  const h = box.y1 - box.y0;
  const mean = (at: [number, number][]) => at.reduce((s, [x]) => s + x, 0) / Math.max(1, at.length);
  const ends = points.filter(([, y]) => Math.abs(y - middle) > h * 0.4);
  const inner = points.filter(([, y]) => Math.abs(y - middle) < h * 0.3);
  // A square bracket has all its corners at its ends: its back is the side with the fewer corners
  if (!inner.length) return points.filter(([x]) => x < box.x0 + (box.x1 - box.x0) * 0.1).length < points.filter(([x]) => x > box.x1 - (box.x1 - box.x0) * 0.1).length;
  return mean(inner) < mean(ends);
}

function sizeOf(text: Item[]): number {
  const count = new Map<number, number>();
  for (const it of text) count.set(Math.round(it.size), (count.get(Math.round(it.size)) ?? 0) + it.str.length);
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;
}

/** Each sign goes behind the piece of text on its left, or before the one on its right */
export function placeSigns<T extends Item>(items: T[], signs: T[]): T[] {
  const out = [...items];
  // A sign inside of a formula's own drawing is sorted in with its letters later
  const forms = new Set(items.flatMap((it) => it.form ?? []));
  for (const sign of signs) if (sign.form && forms.has(sign.form)) out.splice(out.findIndex((it) => it.form === sign.form), 0, sign);
  const left = signs.filter((s) => !s.form || !forms.has(s.form)).sort((a, b) => a.x - b.x);
  for (const pass of [0, 1]) {
    for (const sign of left.splice(0)) {
      const isTall = sign.font === TALL_SIGN_FONT;
      const [low, high] = isTall ? [sign.y - sign.size, sign.y] : [sign.y - sign.size * 0.6, sign.y + sign.size * 0.9];
      const level = out.filter((it) => it.str.trim() && !it.rotated && it.y + it.size * 0.6 > low && it.y < high && (isTall || Math.abs(it.y - sign.y) < Math.max(it.size, sign.size) * 0.75));
      const isAccent = ACCENTS.has(sign.str);
      const under = isAccent && level.find((it) => it.x < sign.x + sign.width / 2 && it.x + it.width > sign.x + sign.width / 2);
      const before = level.filter((it) => it.x + it.width / 2 < sign.x + sign.width / 2 && it.x + it.width > sign.x - 40);
      const end = Math.max(...before.map((it) => it.x + it.width));
      const last = before.filter((it) => it.x + it.width > end - sign.size * 0.4).at(-1);
      const next = level.filter((it) => it.x + it.width / 2 >= sign.x + sign.width / 2 && it.x < sign.x + sign.width + 40).sort((a, b) => a.x - b.x)[0];
      if (under) out.splice(out.indexOf(under), 0, sign);
      else if (last) {
        let at = out.indexOf(last) + 1;
        while (out[at] && !out[at].str.trim() && out[at].width && out[at].x + out[at].width / 2 < sign.x && Math.abs(out[at].y - last.y) < 0.5) at++;
        out.splice(at, 0, sign);
      }
      else if (next) out.splice(out.indexOf(next), 0, sign);
      else if (!pass) left.push(sign);
    }
  }
  // The gap that a sign leaves in the text is stored as a wide space
  for (const it of out) {
    if (it.str.trim() || !it.width) continue;
    const sign = signs.find((s) => s.x < it.x + it.width - 0.5 && s.x + s.width > it.x + 0.5 && Math.abs(it.y - (s.font === TALL_SIGN_FONT ? s.y - s.size / 2 : s.y)) < Math.max(it.size, s.size));
    if (sign) Object.assign(it, { str: '', width: 0 });
  }
  return out;
}
