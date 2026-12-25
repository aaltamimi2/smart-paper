/**
 * Some journals' fonts number their signs in the order a paper uses them, so the same code is a
 * minus in one paper and a times in the next. What the sign looks like is the only thing to go by.
 */

/** A drawn sign: where each closed line of it lies, in parts of the font size, and how far it moves the pen */
type Shape = { parts: [number, number, number, number][]; advance: number; /** The middle of each line's corners */ means?: [number, number][] };

const flat = ([x0, y0, x1, y1]: Shape['parts'][number]) => y1 - y0 < 0.08 && x1 - x0 > 0.4;

/**
 * The fonts of APS journals (MathType's and the AMS's) leave Greek capitals and rarer signs without a name.
 * What is not known for certain has no sign, so that its formula is shown as a picture.
 */
export function mathTypeSign({ parts, advance, means = [] }: Shape, font: string): string | null {
  const boxes = parts.map(([x0, y0, x1, y1]) => ({ x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 }));
  const [a, b, c] = boxes;
  if (!a || means.length !== parts.length) return null;
  const near = (value: number, wanted: number, by = 0.03) => Math.abs(value - wanted) < by;
  // Corners lie closer together at the open side of a "<"
  const opensRight = (i: number) => means[i][0] > (boxes[i].x0 + boxes[i].x1) / 2;
  if (/^RMTMI/.test(font)) {
    if (!near(a.h, 0.67) || Math.abs(a.y0) > 0.03) return null;
    if (parts.length === 1) return near(a.w, 0.52) && near(advance, 0.642, 0.015) ? 'Γ' : near(a.w, 0.67, 0.015) && near(advance, 0.796, 0.01) ? 'Λ' : near(a.w, 0.65, 0.015) && near(advance, 0.778, 0.008) ? 'Ω' : null;
    if (parts.length === 2) return near(b.w, 0.46) && near(advance, 0.804, 0.015) ? 'Δ' : null;
    // A ring with a bar in it, and one that a stroke cuts in two
    if (parts.length === 3 && near(advance, 0.8, 0.015)) return b.w > 0.4 && c.y0 > 0.15 && c.y1 < 0.5 ? 'Θ' : b.w < 0.25 && c.w < 0.25 && (b.x1 < c.x0 || c.x1 < b.x0) ? 'Φ' : null;
    return null;
  }
  if (/^MTMI/.test(font)) return parts.length === 1 && near(a.w, 0.38) && near(a.h, 0.47) && near(advance, 0.437, 0.01) ? 'ϵ' : null;
  if (/^MTSY/.test(font)) {
    if (parts.length === 1) {
      if (advance < 0.01 && near(a.w, 0.5) && near(a.h, 0.87)) return '\u0338';
      if (!near(a.w, 0.25) || !near(a.h, 0.85) || !near(advance, 0.444, 0.01)) return null;
      const isTop = means[0][1] > (a.y0 + a.y1) / 2;
      return a.x0 > 0.1 ? (isTop ? '⌈' : '⌊') : isTop ? '⌉' : '⌋';
    }
    if (parts.length !== 2) return null;
    if (near(advance, 0.984, 0.01) && near(a.w, b.w) && near(a.h, b.h) && opensRight(0) === opensRight(1)) return opensRight(0) ? '≪' : '≫';
    return near(advance, 0.78, 0.01) && a.h < 0.08 && a.y1 < b.y0 && near(b.h, 0.21) ? '≃' : null;
  }
  if (/^MSBM/.test(font)) return parts.length === 1 && a.w > 0.6 && near(a.y0, 0.02) && near(a.h, 0.46) ? '≁' : null;
  if (parts.length === 2) {
    // Signs with a slanted line under them, and with a wave
    if (near(a.y0, 0.05) && near(a.h, 0.6) && near(b.y0, -0.15) && near(b.w, a.w)) return opensRight(0) ? '≤' : '≥';
    return near(a.y0, 0.15) && near(a.h, 0.58) && near(b.y0, -0.23) && b.w > a.w ? (opensRight(0) ? '≲' : '≳') : null;
  }
  if (parts.length !== 1) return null;
  if (near(a.w, 0.66) && near(a.h, 0.69) && Math.abs(a.y0) < 0.02) return '■';
  if (near(a.w, 0.55) && near(a.h, 0.85)) return '◆';
  if (near(a.w, 0.56) && near(a.h, 0.6)) return means[0][1] > (a.y0 + a.y1) / 2 ? '▼' : '▲';
  return near(a.w, 0.84) && near(a.h, 0.8) ? '★' : null;
}

export function signOfShape({ parts, advance }: Shape): string | null {
  if (!parts.length) return null;
  const x0 = Math.min(...parts.map((p) => p[0]));
  const y0 = Math.min(...parts.map((p) => p[1]));
  const w = Math.max(...parts.map((p) => p[2])) - x0;
  const h = Math.max(...parts.map((p) => p[3])) - y0;
  const middle = y0 + h / 2;
  const isSquare = Math.abs(w - h) < 0.12 * Math.max(w, h);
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
  // A ring, and a plus in a circle: the circle and the four fields the plus leaves
  if (parts.length === 2 && isSquare && w > 0.3 && w < 0.5 && parts.every((p) => p[2] - p[0] > w * 0.6 && p[3] - p[1] > h * 0.6)) return '°';
  if (parts.length === 5 && isSquare && w > 0.6 && parts.filter((p) => p[2] < x0 + w * 0.55).length === 2 && parts.filter((p) => p[0] > x0 + w * 0.45).length === 2) return '⊕';
  if (parts.length === 2 && w > 0.6 && parts.every((p) => p[2] - p[0] > w * 0.9 && p[3] - p[1] < 0.25)) return w > 0.8 ? '⇌' : '≈';
  return null;
}

/** Fonts whose unnamed signs are read by their shape */
const SIGNS = /^(?:Adv(?:P4C4E74|MacMthSy)|CM_Maths_Symbols|TeX_CM_Maths_Symbols|MSAM\d|Universal-NewswithCommPi)/;
export const MATHTYPE_FONT = /^(?:R?MTMI|MTSY|MSAM\d|MSBM\d)/;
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
  const stack: [string, string][] = [];
  operators.fnArray.forEach((fn, i) => {
    const args = operators.argsArray[i];
    if (fn === OPS.setFont) {
      font = args[0];
      name = nameOf(font);
    } else if (fn === OPS.save || fn === OPS.paintFormXObjectBegin) stack.push([font, name]);
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) [font, name] = stack.pop() ?? [font, name];
    else if (fn === OPS.showText && (SIGNS.test(name) || MATHTYPE_FONT.test(name))) {
      for (const glyph of args[0]) {
        const char = glyph?.unicode;
        if (typeof char !== 'string' || (char >= ' ' && !SIGNS_ONLY.test(name)) || signs.has(`${font} ${char}`)) continue;
        try {
          const path = store.get(`${font}_path_${glyph.fontChar}`);
          const shape = { parts: outline(path), advance: glyph.width / 1000 };
          signs.set(`${font} ${char}`, (MATHTYPE_FONT.test(name) ? mathTypeSign({ ...shape, means: middles(path) }, name) : null) ?? (SIGNS.test(name) ? signOfShape(shape) : null));
        } catch {
          // The outline was already used to draw the page
        }
      }
    }
  });
  return (id, char) => signs.get(`${id} ${char}`) ?? null;
}

/** The closed lines of an SVG path such as "M0.1 0.2L0.3 0.2…", as the numbers across and up */
const linesOf = (path: unknown): { xs: number[]; ys: number[] }[] =>
  typeof path !== 'string'
    ? []
    : path
        .split('M')
        .slice(1)
        .map((part) => {
          const numbers = part.replace(/[A-Z]/gi, (c) => (c === 'e' ? c : ' ')).trim().split(/[\s,]+/).map(Number);
          return { xs: numbers.filter((_, i) => i % 2 === 0), ys: numbers.filter((_, i) => i % 2 === 1) };
        });

/** The boxes of the closed lines in a path */
export const outline = (path: unknown): Shape['parts'] => linesOf(path).map(({ xs, ys }) => [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);

const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
export const middles = (path: unknown): [number, number][] => linesOf(path).map(({ xs, ys }) => [mean(xs), mean(ys)]);
