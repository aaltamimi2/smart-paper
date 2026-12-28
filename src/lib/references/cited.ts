import type { PaperDocument } from '../../types/paper';
import { sayIsotope } from '../reading/elements.ts';
import { splitMath } from '../reader/wordMap.ts';

/*
 * Finds where a paper names its sources and its figures: "[13]", "word.^12,13", "(4, 5)", "Smith et al. (2020)" and
 * "Fig. 2a". It works from the text on the page, so papers that were added long ago have it too. What can't be told
 * with certainty is no link.
 */

/** An entry of a paper's reference list */
export interface Reference {
  /** Its place in the list, from 0 */
  index: number;
  /** The number or name it is printed with, such as "13" or "RWC+19". Empty in a list by authors. */
  label: string;
  /** The entry without its label */
  text: string;
  /** The key of its block on the page */
  block: string;
  /** The blocks of its other parts, where the end of a page or column cut it */
  more?: string[];
  /** Its first part then, which its key is made from */
  head?: string;
}

/** A stretch of a text that leads somewhere, from one character up to another */
export type Span = { from: number; to: number } & (
  | {
      /** The entries it names */
      refs: number[];
      /** All that are named in the same brackets */
      group: number[];
    }
  /** The passage of the figure or table it names */
  | { float: number }
);

const YEAR = '(?:1[89]|20)\\d\\d';
const LABEL = /^\s*(?:\[([^\]]{1,14})\]\.?|\((\d{1,3})\)|(\d{1,3})\.(?!\d)|\^?(\d{1,3})(?=\s))\s*/;
/** Some pages at arXiv put "Chen (1999)" before the entry itself */
const NAMED = new RegExp(`^[^()]{2,60}\\(${YEAR}[a-z]?\\)\\s+(?=\\p{L}.*${YEAR})`, 'u');

/** Without accents and capital letters */
const bare = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').replace(/’/g, "'").toLowerCase();

/** The reference list of a paper, in its order */
export function referencesOf({ unread = [] }: Pick<PaperDocument, 'unread'>): Reference[] {
  // Numbered as buildReaderBlocks does
  const entries = [...unread].sort((a, b) => a.afterSegmentIndex - b.afterSegmentIndex).flatMap((u, i) => (u.kind === 'reference' ? [{ ...u, block: `unread_${i}` }] : []));
  const labels = entries.map(({ text }) => LABEL.exec(text));
  const numbers = labels.map((m) => Number(m?.slice(1).find(Boolean)));
  const isLabelled = labels.filter(Boolean).length > entries.length * 0.6;
  // "2015. Journal" at the start of a line is no label
  const isCounting = numbers.filter((n, i) => n > (numbers[i - 1] || 0) && n <= entries.length + 20).length > entries.length * 0.5;
  const list = entries.map(({ text, block }, index) => {
    const m = labels[index];
    const isLabel = m && isLabelled && (isCounting || m[1]);
    const rest = isLabel ? text.slice(m[0].length) : text;
    return { index, label: isLabel ? m.slice(1).find(Boolean)! : '', text: rest.replace(NAMED, '').trim(), block };
  });
  return isLabelled ? list : withoutCuts(list);
}

/** A year as lists by authors have it, after the names */
const DATED = new RegExp(`\\(${YEAR}[a-z]?\\)`);
/** How such an entry begins: "Marrink, S. J." or "VAN DER BERG , H." */
const BEGINS = /^(?:\p{Lu}|(?:van|von|de|den|der|del|di|da|la|le|ten|ter)\s)[\p{L}'’\s.-]{0,40},\s*\p{Lu}\s?\./u;
const MOSTLY = 0.7;

/**
 * Joins the entries that the end of a page or column cut in two, as in "Lee, K. (2001). On drops." and "J. Mem. 3, 4."
 * Only in lists where nearly every entry begins with its authors and has its year in brackets, which tells a part.
 */
function withoutCuts(list: Reference[]): Reference[] {
  if (list.filter(({ text }) => DATED.test(text) && BEGINS.test(text)).length < list.length * MOSTLY) return list;
  const whole: Reference[] = [];
  for (const entry of list) {
    const { text, block } = entry;
    const before = whole.at(-1);
    const isPart = DATED.exec(text)?.index === 0 || /^&\s/.test(text) || (!DATED.test(text) && !BEGINS.test(text));
    if (!before || !isPart) whole.push({ ...entry, index: whole.length });
    else whole[whole.length - 1] = { ...before, text: `${before.text} ${text}`, head: before.head ?? before.text, more: [...(before.more ?? []), block] };
  }
  return whole;
}

/**
 * A short name for an entry, made from its letters and numbers. What is known of the entry is kept under it, also when
 * the paper is read again and its list has other places. (The hash is cyrb53.)
 */
export function keyOf({ text, head = text }: Pick<Reference, 'text' | 'head'>): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (const letter of (bare(head).match(/[\p{L}\p{N}]/gu) ?? []).join('')) {
    const code = letter.codePointAt(0)!;
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** The same length, without formulas, which name nothing */
const withoutMath = (text: string) =>
  splitMath(text)
    .map((p) => (p.math ? '\u0001'.repeat(p.text.length + 2) : p.text))
    .join('');

type Finder = (text: string) => Span[];

/* ------------------------------------------------------------- numbers */

const DASH = /\s?[−–—-]\s?/;
const LONGEST_RANGE = 40;

/** The entries that "4", "4–7" or "RWC+19" names. Null when one of them isn't in the list. */
function entriesOf(piece: string, byLabel: Map<string, number>): number[] | null {
  const one = byLabel.get(piece);
  if (one !== undefined) return [one];
  const [low, high, more] = piece.split(DASH).map(Number);
  if (more !== undefined || !(high > low) || high - low > LONGEST_RANGE) return null;
  const all = Array.from({ length: high - low + 1 }, (_, i) => byLabel.get(String(low + i)));
  return all.every((n) => n !== undefined) ? (all as number[]) : null;
}

/** Links for each piece of a list such as "4, 6–8", which starts at a character of the text. The first must be a source. */
function piecesOf(list: string, start: number, byLabel: Map<string, number>, asOne = false): Span[] {
  const spans: { from: number; to: number; refs: number[] }[] = [];
  let at = start;
  for (const [i, part] of list.split(/([,;]|\sand\s)/).entries()) {
    const piece = part.trim();
    const refs = i % 2 ? null : entriesOf(piece, byLabel);
    if (!refs && i === 0) return [];
    if (refs) spans.push({ from: at + part.indexOf(piece), to: at + part.indexOf(piece) + piece.length, refs });
    // "[8, Eqs. (5) and 7 of it]" says where in the source, from there on
    else if (i % 2 === 0) break;
    at += part.length;
  }
  const group = [...new Set(spans.flatMap((s) => s.refs))];
  if (asOne) return [{ from: spans[0].from, to: spans.at(-1)!.to, refs: group, group }];
  return spans.map((s) => ({ ...s, group }));
}

/** "Ref. 12" and "Refs. 5 and 6", in any paper with numbers */
const NAMED_NUMBER = /\b(?:[Rr]efs?\.|[Rr]eferences?)\s?(\d{1,3}(?:(?:\s?[,−–-]\s?|\sand\s)\d{1,3})*)(?![\d.]*\d|\s?%)/g;

const inBrackets =
  (byLabel: Map<string, number>): Finder =>
  (text) =>
    [...text.matchAll(/\[([^[\]\u0001]{1,120})\]/g)].flatMap((m) => piecesOf(m[1], m.index + 1, byLabel));

/** Letters before a raised number that make it a power: a sign, a unit, or a number */
const POWER = /(?:(?<![\p{L}\d])\p{L}|\d|(?<!\p{L})(?:[kcdmnpfμµ]?m|[kmnμµ]?s|[kmnμµ]?M|[kmμµ]?g|min|hr?|Hz|Å|eV|mol|km|kT|pH|SD|sin|cos|tan|sinh|cosh|tanh|sech|log|ln|exp)|\d\s?\p{L}{1,3}\)|[=<>~±×·/*(])$/u;

const raised =
  (byLabel: Map<string, number>): Finder =>
  (text) =>
    [...text.matchAll(/\^(\d{1,3}(?:[,−–-]\d{1,3})*)(?![\d+]|[−–-](?!\p{L}))/gu)].flatMap((m) => {
      const before = text.slice(Math.max(0, m.index - 14), m.index);
      const symbol = /^\s?(\p{Lu}\p{Ll}?)(?!\p{Ll})/u.exec(text.slice(m.index + m[0].length))?.[1];
      if (!before.trim() || POWER.test(before) || (symbol && sayIsotope(m[1], symbol))) return [];
      if (before.endsWith('\u0001') && Number(m[1]) < 4) return [];
      // They are small and stand close together, so one tap takes them all
      return piecesOf(m[1], m.index + 1, byLabel, true).map((s) => ({ ...s, from: m.index }));
    });

/** What else is numbered in round brackets */
const EQUATION = /(?:\b(?:eqn?s?|equations?|expressions?|formulas?|relations?|conditions?|inequalit(?:y|ies)|steps?|cases?|problems?)\.?\s*(?:\(\d+\w?\)\s*(?:,|and|or|to|[−–-])?\s*)*|(?:^|[.:;])\s*|[^\s([“"])$/i;

const inRound =
  (byLabel: Map<string, number>): Finder =>
  (text) =>
    [...text.matchAll(/\((\d{1,3}(?:(?:\s?[,;−–-]\s?|\sand\s)\d{1,3})*)\)/g)].flatMap((m) =>
      EQUATION.test(text.slice(Math.max(0, m.index - 60), m.index)) ? [] : piecesOf(m[1], m.index + 1, byLabel)
    );

/* ------------------------------------------------------------- authors */

const WORD = "\\p{Lu}[\\p{L}'’-]*\\p{Ll}[\\p{L}'’-]*";
const AUTHOR = `(?:(?:[Vv]an|[Vv]on|[Dd]e|[Dd]er|[Dd]en|[Dd]el|[Dd]i|[Dd]a|[Ll]a|[Ll]e|[Tt]en|[Tt]er)\\s+)*${WORD}`;
const MENTION = new RegExp(`(${AUTHOR})((?:,\\s+${AUTHOR})*,?\\s+(?:and|&)\\s+${AUTHOR}|,?\\s+et\\s+al\\.?|)(,?\\s*[([]?\\s*)(${YEAR}[a-z]?)((?:\\s*,\\s*(?:${YEAR}[a-z]?|[a-z](?![\\p{L}])))*)(?![\\d\\p{L}])`, 'gu');
/** Where the authors of an entry stand: before its year, or before its title where the year comes last */
const AUTHORS_WITHIN = 400;

function byAuthors(references: Reference[]): Finder {
  const known = references.map(({ index, text }) => {
    const years = [...text.matchAll(new RegExp(`(?<!\\d)${YEAR}[a-z]?(?![\\d\\p{L}])`, 'gu'))];
    const authors = bare(text.slice(0, Math.min(AUTHORS_WITHIN, years[0] && years[0].index > 8 ? years[0].index : AUTHORS_WITHIN)));
    return { index, authors, years: years.map((y) => y[0]), isDated: years.length > 0 };
  });
  const find = (leader: string, others: string[], isMany: boolean, year: string): number[] => {
    const names = [leader, ...others].map(bare);
    const at = (authors: string, name: string) => {
      const m = new RegExp(`(?<!\\p{L})${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\p{L})`, 'u').exec(authors);
      return m ? m.index : -1;
    };
    const all = known.filter((k) => (!k.isDated || k.years.some((y) => y === year || (!/\d$/.test(y) && y.slice(0, 4) === year))) && at(k.authors, names[0]) >= 0 && names.every((n) => at(k.authors, n) >= 0));
    // The one it is named after comes first, with only initials before it
    const first = all.filter((k) => at(k.authors, names[0]) < 14);
    const led = first.some((k) => k.isDated) ? first.filter((k) => k.isDated) : first;
    const fit = led.length ? led : isMany ? [] : all.filter((k) => k.isDated).slice(0, 1);
    return fit.map((k) => k.index);
  };
  return (text) =>
    [...text.matchAll(MENTION)].flatMap((m) => {
      const [all, first, more, gap, year, later] = m;
      const isMany = /et\s+al/.test(more);
      const others = isMany ? [] : [...more.matchAll(new RegExp(AUTHOR, 'gu'))].map((o) => o[0]);
      const spans: Span[] = [];
      const add = (from: number, to: number, on: string) => {
        const refs = find(first, others, isMany, on);
        // Three papers of one group in a year can't be told apart, but they are few enough to show
        if (refs.length && refs.length < 4) spans.push({ from, to, refs, group: refs });
      };
      const yearEnd = m.index + first.length + more.length + gap.length + year.length;
      // With the bracket of "Smith (2020)" that opened in between
      add(m.index, yearEnd + (/[([]/.test(gap) && /^[)\]]/.test(text.slice(yearEnd)) ? 1 : 0), year);
      for (const next of later.matchAll(new RegExp(`${YEAR}[a-z]?|[a-z]`, 'g'))) {
        const from = m.index + all.length - later.length + next.index;
        add(from, from + next[0].length, /\d/.test(next[0]) ? next[0] : year.slice(0, 4) + next[0]);
      }
      return spans;
    });
}

/* ------------------------------------------------- figures and tables */

const SERIES = '(?:(Extended\\s+Data|Supplement(?:ary|al)|Supporting|E?SI)\\s+)?';
const PART = '[a-zA-Z](?!\\p{L})(?:\\s?[−–,-](?!\\sa\\s\\p{Ll})\\s?[a-zA-Z](?![\\p{L}\\d]))*';
const ITEM = '[SE]?(?:\\d{1,3}(?:\\.\\d+)*(?:\\s?(?:PART|\\(PART\\)))?|[IVXL]+)(?![\\p{L}\\d])'.replaceAll('PART', PART);
const FLOAT = new RegExp(`${SERIES}\\b(Fig(?:ures?|s)?|Tab(?:les?|s)?|Schemes?|Charts?)\\.?\\s?(${ITEM})((?:\\s?(?:,|and|&|[−–-]|to|,\\s?and)\\s?${ITEM})*)`, 'gu');

const kindOf = (word: string) => word.slice(0, 3).toLowerCase();
const floatKey = (kind: string, number: string) => `${kindOf(kind)} ${number.replace(/[\s.]+$/, '').toUpperCase()}`;

/** Where the figures and tables of a paper stand, by "fig 2" or "tab S1" */
function floatsOf(segments: PaperDocument['segments']): Map<string, number> {
  const floats = new Map<string, number>();
  segments.forEach(({ type, figureLabel = '' }, index) => {
    if (type !== 'figure' && type !== 'table') return;
    const [, series, kind, number] = figureLabel.match(/^(Extended Data |Supplementary )?(\p{L}+)\.?\s+(\S+)$/u) ?? [];
    if (!number) return;
    const key = floatKey(kind, `${series && /^\d/.test(number) ? series[0] : ''}${number}`);
    if (!floats.has(key)) floats.set(key, index);
  });
  return floats;
}

function toFloats(floats: Map<string, number>): Finder {
  if (!floats.size) return () => [];
  const find = (series: string | undefined, kind: string, item: string) => {
    const letter = series && /^\d/.test(item) ? (/^Ext/.test(series) ? 'E' : 'S') : '';
    const part = item.match(/^[SE]?(?:\d+(?:\.\d+)*|[IVXL]+)/)?.[0] ?? '';
    return floats.get(floatKey(kind, letter + item)) ?? floats.get(floatKey(kind, letter + part));
  };
  return (text) =>
    [...text.matchAll(FLOAT)].flatMap((m) => {
      const [all, series, kind, first, rest] = m;
      const spans: Span[] = [];
      const add = (from: number, to: number, item: string) => {
        const float = find(series, kind, item);
        if (float !== undefined) spans.push({ from, to, float });
      };
      const restAt = m.index + all.length - rest.length;
      add(m.index, restAt, first);
      // After "Fig. 2, 10 mM" comes no second figure, after "Figs. 2, 10" one does
      if (/s$/.test(kind)) for (const more of rest.matchAll(new RegExp(ITEM, 'gu'))) add(restAt + more.index, restAt + more.index + more[0].length, more[0]);
      return spans;
    });
}

/* --------------------------------------------------------------- paper */

export interface PaperLinks {
  references: Reference[];
  /** What a passage's text leads to, in order. A caption doesn't lead to its own figure. */
  spansIn: (text: string, segmentIndex?: number) => Span[];
}

/** Of a list, the share that has to be named in one way for that to be the paper's way */
const ENOUGH = 0.3;

const isCitation = (s: Span): s is Extract<Span, { refs: number[] }> => 'refs' in s;

/** The way a paper names its sources, told by how much of its list is named so */
function citationFinder(references: Reference[], texts: string[]): Finder | null {
  if (!references.length) return null;
  const byLabel = new Map(references.flatMap((r) => (r.label ? [[r.label, r.index] as const] : [])));
  const ways = byLabel.size ? [inBrackets(byLabel), byAuthors(references), raised(byLabel), inRound(byLabel)] : [byAuthors(references)];
  const shares = ways.map((find) => new Set(texts.flatMap((t) => find(t).filter(isCitation).flatMap((s) => s.refs))).size / references.length);
  const best = shares.findIndex((s) => s >= ENOUGH);
  const at = best >= 0 ? best : shares.indexOf(Math.max(...shares));
  if (!shares[at]) return null;
  const isNumbered = byLabel.size > 0 && at !== 1;
  if (!isNumbered) return ways[at];
  return (text) => [...ways[at](text), ...[...text.matchAll(NAMED_NUMBER)].flatMap((m) => piecesOf(m[1], m.index + m[0].length - m[1].length, byLabel))];
}

export function linksOf(paper: Pick<PaperDocument, 'segments' | 'unread'>): PaperLinks {
  const references = referencesOf(paper);
  const spoken = paper.segments.filter((s) => s.type !== 'equation').map((s) => withoutMath(s.figureCaption || s.displayText));
  const cite = citationFinder(references, spoken);
  const floats = toFloats(floatsOf(paper.segments));
  return {
    references,
    spansIn(text, segmentIndex) {
      const plain = withoutMath(text);
      const all = [...(cite?.(plain) ?? []), ...floats(plain).filter((s) => !('float' in s) || s.float !== segmentIndex)].sort((a, b) => a.from - b.from);
      let end = 0;
      return all.filter((s) => s.from >= end && (end = s.to));
    },
  };
}
