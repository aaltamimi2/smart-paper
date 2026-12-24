/**
 * Some journals' fonts number their signs in the order a paper uses them, so the same code is a
 * minus in one paper and a times in the next. What the sign looks like is the only thing to go by.
 */

/** A drawn sign: where each closed line of it lies, in parts of the font size, and how far it moves the pen */
type Shape = { parts: [number, number, number, number][]; advance: number };

const flat = ([x0, y0, x1, y1]: Shape['parts'][number]) => y1 - y0 < 0.08 && x1 - x0 > 0.4;

export function signOfShape({ parts, advance }: Shape, isLetters = false): string | null {
  if (!parts.length) return null;
  const x0 = Math.min(...parts.map((p) => p[0]));
  const y0 = Math.min(...parts.map((p) => p[1]));
  const w = Math.max(...parts.map((p) => p[2])) - x0;
  const h = Math.max(...parts.map((p) => p[3])) - y0;
  const middle = y0 + h / 2;
  const isSquare = Math.abs(w - h) < 0.12 * Math.max(w, h);
  if (isLetters) {
    // A slanted alphabet's capitals: a triangle in a triangle, and a horseshoe
    if (h < 0.6 || h > 0.75 || Math.abs(y0) > 0.03 || w < 0.6 || w > 0.75) return null;
    return parts.length === 2 ? 'Δ' : parts.length === 1 ? 'Ω' : null;
  }
  if (parts.length === 1) {
    if (flat(parts[0])) return middle > 0.12 && middle < 0.4 ? '−' : null;
    if (advance < 0.6 && w > 0.3 && w < 0.5 && h > 0.35 && h < 0.55 && middle > 0.15 && middle < 0.35) return '∗';
    if (!isSquare) return null;
    if (w < 0.2) return middle > 0.15 && middle < 0.35 ? '·' : Math.abs(y0) < 0.04 ? '.' : null;
    if (w > 0.35 && w < 0.55 && middle > 0.15 && middle < 0.35) return '×';
    if (w > 0.6 && w < 0.75) return Math.abs(y0) < 0.03 ? '±' : middle > 0.2 && middle < 0.3 ? '+' : null;
    return null;
  }
  if (parts.length < 4 && parts.every(flat)) return parts.length === 2 ? '=' : '≡';
  if (parts.length === 2 && w > 0.6 && parts.every((p) => p[2] - p[0] > w * 0.9 && p[3] - p[1] < 0.25)) return w > 0.8 ? '⇌' : '≈';
  return null;
}

/** Fonts whose unnamed signs are read by their shape */
const SIGNS = /^(?:Adv(?:P4C4E74|MacMthSy)|CM_Maths_Symbols|TeX_CM_Maths_Symbols|MSAM\d|Universal-NewswithCommPi)/;
const LETTERS = /^RMTMI/;
/** These hold signs only, also under the keys of ordinary characters */
const SIGNS_ONLY = /^Universal-NewswithCommPi/;

interface FontStore {
  get(id: string): any;
}
/** A glyph's outline is sent once per document, so what it was is remembered with the document's fonts. */
const known = new WeakMap<FontStore, Map<string, string | null>>();

/** The signs that a page's fonts leave without a name, by font and character */
export function readShapes(store: FontStore, operators: { fnArray: number[]; argsArray: any[] }, OPS: Record<string, number>, nameOf: (id: string) => string): (id: string, char: string) => string | null {
  const signs = known.get(store) ?? new Map<string, string | null>();
  known.set(store, signs);
  let font = '';
  let name = '';
  operators.fnArray.forEach((fn, i) => {
    const args = operators.argsArray[i];
    if (fn === OPS.setFont) {
      font = args[0];
      name = nameOf(font);
    } else if (fn === OPS.showText && (SIGNS.test(name) || LETTERS.test(name))) {
      for (const glyph of args[0]) {
        const char = glyph?.unicode;
        if (typeof char !== 'string' || (char >= ' ' && !SIGNS_ONLY.test(name)) || signs.has(`${font} ${char}`)) continue;
        try {
          const shape = { parts: outline(store.get(`${font}_path_${glyph.fontChar}`)), advance: glyph.width / 1000 };
          signs.set(`${font} ${char}`, signOfShape(shape, LETTERS.test(name)));
        } catch {
          // The outline was already used to draw the page
        }
      }
    }
  });
  return (id, char) => signs.get(`${id} ${char}`) ?? null;
}

/** The boxes of the closed lines in an SVG path such as "M0.1 0.2L0.3 0.2…" */
export function outline(path: unknown): Shape['parts'] {
  if (typeof path !== 'string') return [];
  return path
    .split('M')
    .slice(1)
    .map((part) => {
      const numbers = part.replace(/[A-Z]/gi, (c) => (c === 'e' ? c : ' ')).trim().split(/[\s,]+/).map(Number);
      const xs = numbers.filter((_, i) => i % 2 === 0);
      const ys = numbers.filter((_, i) => i % 2 === 1);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    });
}
