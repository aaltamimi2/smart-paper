/*
 * The letters that a PDF prints, one after the other as the file has them, each with its place on the page. Only
 * letters and digits count, in lower case and without accents: signs, spaces and hyphens are where a paper's text
 * and its PDF differ the most.
 *
 * Lengths are in widths of the page, from its top left corner.
 */

/** What PDF.js says about the text of a page */
export interface PageText {
  width: number;
  height: number;
  /** From the PDF's points to the page as it is shown */
  transform: number[];
  items: { str: string; transform: number[]; width: number }[];
}

export interface Letters {
  /** Letter n of the file is character n */
  text: string;
  page: Uint16Array;
  x0: Float32Array;
  x1: Float32Array;
  /** The baseline */
  base: Float32Array;
  size: Float32Array;
  /** 1 where a word begins, 2 where a line does */
  starts: Uint8Array;
  /** Where the letters of each page begin, by its number. Page 1 is at 1. */
  from: number[];
  /** What the first page prints, piece by piece, with its letters from `first` up to `end` */
  cover: { str: string; x0: number; x1: number; base: number; size: number; first: number; end: number }[];
}

/** What is left of a character: none, one or, of joined letters, several */
export function bareOf(char: string): string {
  return char
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')
    .replace(/ς/g, 'σ')
    .replace(/[\u{10000}-\u{10ffff}]/gu, '');
}

const known = new Map<string, string>();
/** The same, quickly. Papers have few different characters. */
export function bare(char: string): string {
  let it = known.get(char);
  if (it === undefined) known.set(char, (it = bareOf(char)));
  return it;
}

/** How wide letters are in a book's type, in tenths of its size. PDF.js only says how long a whole piece of text is. */
const NARROW: Record<string, number> = { i: 2.8, j: 2.8, l: 2.8, t: 2.8, f: 3.3, r: 3.3, I: 3.3, s: 3.9, J: 3.9, ' ': 2.5, '.': 2.5, ',': 2.5, ';': 2.8, ':': 2.8, '-': 3.3, '(': 3.3, ')': 3.3, '[': 3.3, ']': 3.3, '’': 3.3, "'": 1.8, c: 4.4, a: 4.4, e: 4.4, z: 4.4, m: 7.8, w: 7.2, W: 9.4, M: 8.9 };
const widthOf = (char: string) => NARROW[char] ?? (/\p{Lu}/u.test(char) ? 6.8 : 5);

const times = (m: number[], n: number[]) => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

export function readLetters(pages: PageText[]): Letters {
  const most = pages.reduce((n, { items }) => n + items.reduce((m, it) => m + it.str.length * 3, 0), 0);
  const page = new Uint16Array(most);
  const [x0, x1, base, size] = [0, 1, 2, 3].map(() => new Float32Array(most));
  const starts = new Uint8Array(most);
  const from = [0];
  const text: string[] = [];
  const cover: Letters['cover'] = [];
  let n = 0;
  pages.forEach(({ width, transform, items }, p) => {
    from.push(n);
    let last = { end: -1, base: -1 };
    let isApart = true;
    for (const it of items) {
      const [a, b, c, d, e, f] = times(transform, it.transform);
      const high = Math.hypot(c, d) / width;
      // What runs up the page is the name of an axis, or arXiv's stamp
      if (!it.str || a <= 0 || Math.abs(b) > a * 0.1 || !high) continue;
      const line = f / width;
      let at = e / width;
      const isLine = Math.abs(line - last.base) > high * 0.5 || at < last.end - high;
      if (isLine || at > last.end + high * 0.12) isApart = true;
      const chars = [...it.str];
      const scale = it.width / width / (chars.reduce((sum, ch) => sum + widthOf(ch), 0) || 1);
      let begins = isLine;
      const first = n;
      for (const ch of chars) {
        const end = at + widthOf(ch) * scale;
        const left = bare(ch);
        if (!left) {
          // An accent that stands for itself doesn't end a word, nor does the hyphen inside one
          if (!/[\p{M}´`¨ˆ˜ˇ˚¸-]/u.test(ch)) isApart = true;
        } else {
          for (let i = 0; i < left.length; i++) {
            text.push(left[i]);
            page[n] = p + 1;
            x0[n] = at + ((end - at) * i) / left.length;
            x1[n] = at + ((end - at) * (i + 1)) / left.length;
            base[n] = line;
            size[n] = high;
            starts[n] = i ? 0 : begins ? 2 : isApart ? 1 : 0;
            n++;
          }
          begins = isApart = false;
        }
        at = end;
      }
      last = { end: at, base: line };
      if (!p && it.str.trim()) cover.push({ str: it.str, x0: e / width, x1: at, base: line, size: high, first, end: n });
    }
  });
  from.push(n);
  return { text: text.join(''), page, x0, x1, base, size, starts, from, cover };
}
