import type { ReadingBlock } from './blocks.ts';

const ROMAN = ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi', 'xvii', 'xviii', 'xix', 'xx'];

/** "Fig. 2" and "Figure 2" are the same, and so are "TABLE II" and "Table 2" */
const floatKey = (b: ReadingBlock) =>
  (b.label || '')
    .toLowerCase()
    .replace(/^fig\.?\s/, 'figure ')
    .replace(/ ([ivx]+)$/, (all, n: string) => (ROMAN.indexOf(n) > 0 ? ` ${ROMAN.indexOf(n)}` : all));

const captionWords = (text: string) => new Set(text.replace(/\$[^$]*\$/g, ' ').toLowerCase().replace(/^\s*\S+\s+\S+/, '').match(/\p{L}{3,}/gu) ?? []);

/**
 * Which figure or table of the HTML is which of the PDF, by number. LaTeXML sometimes counts them
 * differently than the printed paper does, so the captions must agree, and where the numbers
 * don't, the captions decide.
 */
export function pairFloats(html: ReadingBlock[], pdf: ReadingBlock[]): Map<number, number> {
  const floats = (blocks: ReadingBlock[]) => blocks.flatMap((b, i) => ((b.kind === 'figure' || b.kind === 'table') && b.label ? [{ i, key: floatKey(b), words: captionWords(b.text) }] : []));
  const [ours, theirs] = [floats(html), floats(pdf)];
  const alone = (list: typeof ours, key: string) => list.filter((f) => f.key === key).length === 1;
  const pairs = ours.flatMap((h) =>
    theirs.flatMap((p) => {
      const fewer = Math.min(h.words.size, p.words.size);
      const alike = [...h.words].filter((w) => p.words.has(w)).length / Math.max(1, fewer);
      const isSame = h.key === p.key && alone(ours, h.key) && alone(theirs, p.key);
      return (isSame && (alike >= 0.5 || fewer < 4)) || (alike >= 0.8 && fewer >= 4) ? [{ h: h.i, p: p.i, score: alike + (isSame ? 0.3 : 0) }] : [];
    })
  );
  const out = new Map<number, number>();
  const used = new Set<number>();
  for (const { h, p } of pairs.sort((a, b) => b.score - a.score)) {
    if (out.has(h) || used.has(p)) continue;
    out.set(h, p);
    used.add(p);
  }
  return out;
}
