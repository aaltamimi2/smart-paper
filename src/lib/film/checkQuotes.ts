import type { PaperSegment } from '../../types/paper';
import type { FilmSource } from '../../types/film.ts';
import { tableLines } from '../../../server/tableText.js';
import { shownText } from '../reader/notes.ts';
import { tokenizeDisplay } from '../reader/wordMap.ts';

// Finds the words that a model says it copied. Models change spaces, hyphens, quotation marks and TeX, so those
// don't count, and what is kept in the end is always the paper's own wording.

const GREEK: Record<string, string> = Object.fromEntries(
  'α alpha β beta γ gamma δ delta ε epsilon ϵ epsilon ζ zeta η eta θ theta ϑ theta ι iota κ kappa λ lambda μ mu ν nu ξ xi π pi ρ rho σ sigma ς sigma τ tau υ upsilon φ phi ϕ phi χ chi ψ psi ω omega'
    .split(' ')
    .reduce<[string, string][]>((pairs, word, i, all) => (i % 2 ? pairs : [...pairs, [word, all[i + 1]]]), [])
);
/** TeX that says how something looks and not what it is */
const LOOKS = /\\(?:text(?:bf|it|rm|sf|tt)?|math(?:rm|bf|it|sf|cal|bb|frak)|operatorname|boldsymbol|left|right|big+[lr]?|frac|dfrac|tfrac|hat|bar|tilde|vec|overline|underline|quad|qquad|displaystyle|limits)(?![a-zA-Z])/gi;

/** Letters and digits only, the same for "θ", "\theta" and "theta" */
export const bare = (text: string): string =>
  text
    .replace(LOOKS, ' ')
    .replace(/\\var(?=[a-z])/g, '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0370-\u03ff]/g, (c) => GREEK[c] ?? c)
    .replace(/[^\p{L}\p{N}]/gu, '');

interface Words {
  /** As they stand on the page */
  shown: string[];
  bare: string[];
  joined: string;
}

const linesOf = (segment: PaperSegment): string[] => (segment.table ? tableLines(segment.table) : []);

const known = new WeakMap<PaperSegment, Words[]>();

function wordsIn(text: string): Words {
  const shown = tokenizeDisplay(text).map((t) => t.parts.map((p) => (p.math ? `$${p.text}$` : p.text)).join(''));
  const own = shown.map(bare);
  return { shown, bare: own, joined: own.join('') };
}

/** A passage's own words. Of a table its caption, its rows as they are printed and as a model reads them, and what stands under it. */
function wordsOf(segment: PaperSegment): Words[] {
  const before = known.get(segment);
  if (before) return before;
  const { rows = [], notes = '' } = segment.table ?? {};
  const words = [shownText(segment), ...rows.map((row) => row.filter(Boolean).join(' ')), ...linesOf(segment), notes].filter(Boolean).map(wordsIn);
  known.set(segment, words);
  return words;
}

/** Quotes with fewer letters are found in too many places */
const FEWEST_LETTERS = 6;
/** To be taken from another passage than the one that is named, a quote has to be unmistakable */
const FEWEST_ELSEWHERE = 16;

function sameWords({ shown, bare: own, joined }: Words, wanted: string): string | null {
  const at = wanted ? joined.indexOf(wanted) : -1;
  if (at < 0) return null;
  let end = 0;
  const ends = own.map((w) => (end += w.length));
  const from = ends.findIndex((e) => e > at);
  const to = ends.findIndex((e) => e >= at + wanted.length);
  return shown.slice(from, to + 1).join(' ');
}

/** How much of a quote may be other words than the paper's, such as "is" for "was" */
const LEAST_ALIKE = 0.75;
const FEWEST_WORDS = 5;

/** The words most like the quote, for one that was copied with a slip */
function likeWords({ shown, bare: own }: Words, wanted: string[]): string | null {
  if (wanted.length < FEWEST_WORDS) return null;
  let best = { alike: 0, from: 0, to: 0 };
  for (let start = 0; start < own.length; start++) {
    if (!wanted.slice(0, 3).includes(own[start])) continue;
    let next = 0;
    let alike = 0;
    let last = start;
    for (let i = start; i < Math.min(own.length, start + wanted.length + 3) && next < wanted.length; i++) {
      const found = wanted.slice(next, next + 3).indexOf(own[i]);
      if (found < 0) continue;
      next += found + 1;
      alike++;
      last = i;
    }
    if (alike > best.alike) best = { alike, from: start, to: last };
  }
  return best.alike >= wanted.length * LEAST_ALIKE ? shown.slice(best.from, best.to + 1).join(' ') : null;
}

/** Cells of one row of a table, for a quote that leaves out those between them */
function cellsOf(segment: PaperSegment, quote: string): string | null {
  const wanted = quote.replace(/^\s*-\s+/, '').split(';').map(bare).filter(Boolean);
  if (wanted.length < 2) return null;
  for (const line of linesOf(segment)) {
    const cells = line.split('; ');
    const found = wanted.map((w) => cells.find((cell) => bare(cell) === w));
    if (found.every(Boolean)) return found.join('; ');
  }
  return null;
}

/** The parts of a quote that was shortened with dots */
const partsOf = (quote: string) => quote.split(/\s*(?:\[\s*)?(?:\.{3,}|…)(?:\s*\])?\s*/).filter((part) => bare(part));

/**
 * A source with the exact words of the paper, and with the passage that really has them where the wrong one was
 * named. Null when they aren't in the paper.
 */
export function findSource(segments: PaperSegment[], { segment: at, quote }: FilmSource): FilmSource | null {
  const named = segments[at];
  if (named?.isBoilerplate) return null;
  // An equation is quoted as a whole, since nobody copies TeX sign by sign
  if (named?.type === 'equation') return { segment: at, quote: named.latex || named.displayText };
  const parts = partsOf(String(quote ?? '')).sort((a, b) => b.length - a.length);
  // The number of a figure stands for its picture too, so its label is enough
  if (named && (named.type === 'figure' || named.type === 'table') && (!parts.length || bare(quote) === bare(named.figureLabel ?? ''))) {
    return { segment: at, quote: firstSentence(shownText(named)) };
  }
  if (!parts.length) return null;
  const wanted = parts.map(bare);

  const everyPart = (segment: PaperSegment) => {
    const words = wordsOf(segment);
    const found = wanted.map((part) => words.map((w) => sameWords(w, part)).find(Boolean));
    return found.every(Boolean) ? found[0]! : null;
  };
  if (named && wanted[0].length >= FEWEST_LETTERS) {
    if (shownText(named).includes(quote)) return { segment: at, quote };
    const exact = everyPart(named);
    if (exact) return { segment: at, quote: exact };
  }
  const cells = named && cellsOf(named, quote);
  if (cells) return { segment: at, quote: cells };
  if (wanted[0].length >= FEWEST_ELSEWHERE) {
    const near = segments.map((_, i) => i).sort((a, b) => Math.abs(a - at) - Math.abs(b - at));
    for (const i of Number.isInteger(at) ? near : []) {
      const segment = segments[i];
      if (i === at || segment.isBoilerplate || segment.type === 'equation') continue;
      const exact = everyPart(segment);
      if (exact) return { segment: i, quote: exact };
    }
  }
  if (!named || parts.length > 1) return null;
  const words = quote.split(/\s+/).map(bare).filter(Boolean);
  // The rows of a table are too much alike for that
  for (const text of named.table ? wordsOf(named).slice(0, 1) : wordsOf(named)) {
    const alike = likeWords(text, words);
    if (alike) return { segment: at, quote: alike };
  }
  return null;
}

export function firstSentence(text: string): string {
  const tokens = tokenizeDisplay(text);
  // "Fig. 3." is no sentence worth quoting
  const end = tokens.findIndex((t, i) => i > 3 && t.startsSentence);
  return wordsIn(text).shown.slice(0, end < 0 ? undefined : end).join(' ');
}
