/**
 * Connects the words a voice says to the words printed in the paper.
 *
 * The two differ wherever speech needs it: "Fig. 2" is read as "Figure 2", "[12]" is silent and
 * `$d_k$` becomes "d sub k". So the highlight can't count words. It lines the two texts up instead.
 */

import { splitWords as spokenWords } from '../playback/speechChunks.ts';

export { spokenWords };

export type TokenPart = { math: boolean; text: string };

/** What sits between two spaces on the page: a word, a formula, or a formula with its comma. */
export interface DisplayToken {
  parts: TokenPart[];
  /** The start of a new sentence */
  startsSentence: boolean;
}

// "$5 and $10" is money: a digit follows both dollar signs. In "3$\times$3" it follows only one.
const MATH = /\$(?!\s|\d[^$]*\$\d)(?:\\.|[^$\\])+?(?<!\s)\$/;
const TOKEN = new RegExp(`(?:${MATH.source}|\\S)+`, 'g');
const CITATION = /^[([]*\d+[a-z]?(?:[,;–-]\d+)*[,;]?[)\]]*[.,;:]?$/;
const ABBREVIATION = /(?:^|[^A-Za-z])(?:e\.g|i\.e|cf|vs|al|etc|Figs?|Eqs?|Secs?|Tabs?|Refs?|Thms?|Def|App|Dr|Prof|resp|approx|w\.r\.t|s\.t|no|[A-Z])\.$/;

export function tokenizeDisplay(text: string): DisplayToken[] {
  const raw = text.match(TOKEN) ?? [];
  let previous = '';
  return raw.map((token, i) => {
    const ends = /[.?!]["”’)\]]*$/.test(previous) && !ABBREVIATION.test(previous.replace(/["”’)\]]+$/, ''));
    const startsSentence = i === 0 || (ends && /^["“‘([]*[A-Z0-9$]/.test(token) && !CITATION.test(token));
    // A citation after the full stop belongs to the sentence before it, which still ends there
    if (!CITATION.test(token) || startsSentence || token.endsWith('.')) previous = token;
    return { parts: splitMath(token), startsSentence };
  });
}

export function splitMath(text: string): TokenPart[] {
  const parts: TokenPart[] = [];
  let from = 0;
  for (const m of text.matchAll(new RegExp(MATH.source, 'g'))) {
    if (m.index > from) parts.push({ math: false, text: text.slice(from, m.index) });
    parts.push({ math: true, text: m[0].slice(1, -1) });
    from = m.index + m[0].length;
  }
  if (from < text.length) parts.push({ math: false, text: text.slice(from) });
  return parts;
}

/** Which words hold a text, the first and the last, or null. All of them are bare: without signs and spaces. */
export function wordsHolding(words: string[], wanted: string): [number, number] | null {
  const at = wanted ? words.join('').indexOf(wanted) : -1;
  if (at < 0) return null;
  let end = 0;
  const ends = words.map((w) => (end += w.length));
  return [ends.findIndex((e) => e > at), ends.findIndex((e) => e >= at + wanted.length)];
}

export interface WordMap {
  /** For each spoken word, the index of the display token to highlight */
  tokenOf: number[];
  /** Whether the voice is reading this text, and not commenting on it */
  isReading: boolean;
}

const normalize = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function mapSpokenToDisplay(spoken: string[], tokens: DisplayToken[]): WordMap {
  const n = spoken.length;
  const m = tokens.length;
  if (!n || !m) return { tokenOf: spoken.map(() => 0), isReading: false };

  const said = spoken.map(normalize);
  const shown = tokens.map((t) => (t.parts.some((p) => p.math) ? '' : normalize(t.parts[0].text.replace(/\^\d+(?:[,−–-]\d+)*/, ''))));
  const pairs = matchWords(said, shown);

  // Words that match hold the rest in place. What lies between two of them is shared out.
  const tokenOf = new Array<number>(n).fill(0);
  let s = 0;
  let d = 0;
  for (const [ps, pd] of [...pairs, [n, m] as [number, number]]) {
    shareOut(tokenOf, tokens, s, ps, d, pd);
    if (ps < n) tokenOf[ps] = pd;
    s = ps + 1;
    d = pd + 1;
  }

  // A caption being read has most of its words said, and few said that it doesn't have. Only a
  // formula takes many words that aren't printed.
  const plainWords = shown.filter((w) => w && !/^\d+$/.test(w)).length;
  const formulas = tokens.length - shown.filter(Boolean).length;
  const extraWords = n - pairs.length;
  const isReading = pairs.length >= plainWords * 0.5 && extraWords <= plainWords * 0.5 + 3 + formulas * 30;
  return { tokenOf, isReading };
}

/** The longest run of equal words in the same order in both texts. Empty words match nothing. */
export function matchWords(a: string[], b: string[]): [number, number][] {
  const width = b.length + 1;
  const best = new Uint16Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      best[i * width + j] =
        a[i] && a[i] === b[j]
          ? best[(i + 1) * width + j + 1] + 1
          : Math.max(best[(i + 1) * width + j], best[i * width + j + 1]);
    }
  }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] && a[i] === b[j]) pairs.push([i++, j++]);
    else if (best[(i + 1) * width + j] >= best[i * width + j + 1]) i++;
    else j++;
  }
  return pairs;
}

/** Spreads spoken words s0..s1 over display tokens d0..d1, giving a formula its longer share. */
function shareOut(tokenOf: number[], tokens: DisplayToken[], s0: number, s1: number, d0: number, d1: number) {
  if (s0 >= s1) return;
  const weights = tokens.slice(d0, d1).map(tokenWeight);
  const total = weights.reduce((a, b) => a + b, 0);
  for (let s = s0; s < s1; s++) {
    if (!total) {
      // Extra spoken words with nothing of their own on the page stay on the word before
      tokenOf[s] = Math.max(0, d0 - 1);
      continue;
    }
    const at = ((s - s0 + 0.5) / (s1 - s0)) * total;
    let sum = 0;
    let k = 0;
    while (k < weights.length - 1 && (sum += weights[k]) < at) k++;
    while (k > 0 && !weights[k]) k--;
    tokenOf[s] = d0 + k;
  }
}

function tokenWeight(token: DisplayToken): number {
  const [first] = token.parts;
  if (token.parts.length === 1 && !first.math) {
    return CITATION.test(first.text) || !normalize(first.text) ? 0 : 1;
  }
  return token.parts.reduce((sum, p) => sum + (p.math ? Math.max(1, p.text.replace(/\\[a-zA-Z]+/g, 'x').replace(/[{}\s]/g, '').length) : 0), 0);
}

/** The last cue whose phrase the voice has reached, or -1 before the first one. */
export function activeCue(spoken: string[], cues: { spokenCue?: string }[] | undefined, wordIndex: number): number {
  if (!cues?.length || wordIndex < 0) return -1;
  const said = spoken.map(normalize);
  let active = -1;
  let latest = -1;
  cues.forEach((cue, i) => {
    const phrase = spokenWords(cue.spokenCue ?? '').map(normalize).filter(Boolean);
    if (!phrase.length) return;
    const at = said.findIndex((_, k) => phrase.every((w, j) => said[k + j] === w));
    if (at >= 0 && at <= wordIndex && at > latest) {
      active = i;
      latest = at;
    }
  });
  return active;
}
