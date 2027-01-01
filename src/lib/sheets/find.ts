/*
 * Finds the text of a paper among the letters that its PDF prints. The two are never quite the same: the paper's
 * text may come from arXiv's web page, a formula is TeX in the one and loose signs in the other, and a paragraph
 * goes on behind a figure or on the next page.
 */

import type { Letters } from './letters.ts';

/** How many letters in a row have to be the same to be told from chance */
const SEED = 8;
/** What going on elsewhere on the page costs, in letters that are the same */
const JUMP = 7;
const BACK = 16;
/** Gaps up to this length are compared letter by letter */
const SMALL = 260;

interface Run {
  s: number;
  p: number;
  length: number;
}

/** `rather`: a heading, which may have its line to itself. `only`: nothing else will do. */
export type LineRule = 'rather' | 'only';

export interface Finder {
  /**
   * For each letter of `text` its number among the PDF's, or -1. Letters that were given away are not given again.
   * `near` is where the text is expected to begin, and `within` are the first and the last page that it may be on.
   */
  find(text: string, near: number, within: [number, number], line?: LineRule): Int32Array | null;
  /** Whether nothing was found yet at these letters */
  isFree(from: number, length: number): boolean;
}

export function createFinder(letters: Letters): Finder {
  const { text: all, starts, from } = letters;
  const used = new Uint8Array(all.length);
  const last = from.length - 2;
  let seeds: Map<string, number[]> | undefined;
  const seedsOf = (key: string) => {
    if (!seeds) {
      seeds = new Map();
      for (let i = 0; i + SEED <= all.length; i++) {
        const seed = all.slice(i, i + SEED);
        const places = seeds.get(seed);
        if (places) places.push(i);
        else seeds.set(seed, [i]);
      }
    }
    return seeds.get(key) ?? [];
  };
  const isFree = (p: number, length: number) => {
    for (let i = p; i < p + length; i++) if (used[i]) return false;
    return true;
  };
  const isWhole = (p: number, length: number) => starts[p] > 0 && (p + length >= all.length || starts[p + length] > 0);

  /** The whole text in one piece, at the nearest place. Short ones have to be words of their own. */
  const whole = (text: string, near: number, lo: number, hi: number, line?: LineRule): number => {
    let best = -1;
    let least = Infinity;
    for (let p = all.indexOf(text, lo); p >= 0 && p + text.length <= hi; p = all.indexOf(text, p + 1)) {
      if (!isFree(p, text.length) || (text.length < 40 && !isWhole(p, text.length))) continue;
      const isLine = starts[p] === 2 && (p + text.length >= all.length || starts[p + text.length] === 2);
      if (line === 'only' && !isLine) continue;
      const far = (p >= near ? p - near : (near - p) * 3) + (line && !isLine ? 4000 : 0);
      if (far < least) [best, least] = [p, far];
    }
    return best;
  };

  /** The stretches that are the same, put together to the likeliest way through the page */
  const chain = (text: string, near: number, lo: number, hi: number): Run[] => {
    const runs: Run[] = [];
    const open = new Map<number, Run>();
    for (let s = 0; s + SEED <= text.length; s++) {
      for (const p of seedsOf(text.slice(s, s + SEED))) {
        if (p < lo || p >= hi || used[p]) continue;
        const run = open.get(p - s);
        if (run && run.s + run.length >= s) run.length = s + SEED - run.s;
        else {
          const begun = { s, p, length: SEED };
          open.set(p - s, begun);
          runs.push(begun);
        }
      }
    }
    runs.sort((a, b) => a.s - b.s);
    const score: number[] = [];
    const before: number[] = [];
    let best = -1;
    runs.forEach((r, i) => {
      // The first one rather begins where the text before it ended
      score[i] = r.length - Math.min(6, Math.abs(r.p - r.s - near) / 400);
      before[i] = -1;
      for (let j = i - 1; j >= 0 && j > i - 400; j--) {
        const q = runs[j];
        const over = Math.max(0, q.s + q.length - r.s, r.p >= q.p ? q.p + q.length - r.p : 0);
        if (over >= r.length) continue;
        const skipped = r.p - q.p - (r.s - q.s);
        const cost = r.p < q.p ? BACK : Math.abs(skipped) < 3 ? 1 : Math.abs(skipped) < 60 ? 3 : JUMP;
        const total = score[j] + r.length - over - cost;
        if (total > score[i]) [score[i], before[i]] = [total, j];
      }
      if (best < 0 || score[i] > score[best]) best = i;
    });
    const way: Run[] = [];
    for (let i = best; i >= 0; i = before[i]) way.unshift(runs[i]);
    return way;
  };

  /** Pairs the letters of two short stretches, in order */
  const pair = (text: string, s0: number, s1: number, p0: number, p1: number, found: Int32Array) => {
    const [n, m] = [s1 - s0, p1 - p0];
    if (n <= 0 || m <= 0 || n > SMALL || m > SMALL) return;
    const width = m + 1;
    const best = new Uint16Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        best[i * width + j] = text[s0 + i] === all[p0 + j] && !used[p0 + j] ? best[(i + 1) * width + j + 1] + 1 : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (text[s0 + i] === all[p0 + j] && !used[p0 + j]) found[s0 + i++] = p0 + j++;
      else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
      else j++;
    }
  };

  return {
    isFree,
    find(text, near, within, line) {
      if (!text) return null;
      const lo = from[Math.min(last, Math.max(1, within[0]))];
      const hi = from[Math.min(last, Math.max(1, within[1])) + 1];
      const found = new Int32Array(text.length).fill(-1);
      const at = whole(text, near, lo, hi, line);
      if (at >= 0) found.forEach((_, i) => (found[i] = at + i));
      else if (line === 'only') return null;
      else {
        const way = chain(text, near, lo, hi);
        const same = way.reduce((sum, r) => sum + r.length, 0);
        // A few letters in a row are found anywhere
        if (!way.length || (same < 24 && same < text.length * 0.5)) return null;
        let [s, p] = [0, Math.max(lo, way[0].p - way[0].s - 12)];
        for (const r of way) {
          // Where two stretches share letters, the first has them
          const skip = Math.max(0, s - r.s, r.p >= p ? 0 : r.p + r.length > p && r.p > p - r.length ? p - r.p : 0);
          if (r.p > p) pair(text, s, r.s, r.p - p > SMALL ? r.p - Math.min(SMALL, (r.s - s) * 2 + 10) : p, r.p, found);
          for (let i = skip; i < r.length; i++) found[r.s + i] = r.p + i;
          [s, p] = [r.s + r.length, r.p + r.length];
        }
        pair(text, s, text.length, p, Math.min(hi, p + (text.length - s) * 2 + 12), found);
      }
      for (const p of found) if (p >= 0) used[p] = 1;
      return found;
    },
  };
}
