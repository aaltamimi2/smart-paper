import type { PaperDocument } from '../../types/paper';
import { isOwnDocument, withoutVersion } from '../paperView.ts';
import { atOnce, type Steps } from '../steps.ts';
import { shelfOf } from '../shelves.ts';

/** A recent paper the server found, before it is compared with the library */
export interface Candidate {
  /** An arXiv ID without its version, a PubMed Central ID, or the DOI of a paper that can't be opened from here */
  ref: string;
  source: 'arxiv' | 'pmc' | 'doi';
  title: string;
  authors: string;
  abstract: string;
  /** YYYY-MM-DD */
  publishedOn: string;
  venue: string;
  /** Votes by Hugging Face readers, for papers listed there */
  votes?: number;
  /** Citations so far, for journal papers */
  citations?: number;
}

export interface Recommendation extends Candidate {
  /** Why it was picked, in one short line */
  reason: string;
}

const MAX_PICKS = 10;
const MAX_SEEDS = 6;
/** Papers that are looked at for the subjects to search for, the strongest first */
const MAX_LOOKED_AT = 60;
const MAX_PHRASES = 4;
/** Searched for two at a time, since one alone matches far too much */
const MAX_SEARCH_WORDS = 5;
/** Popularity lists also bring back old papers */
const MAX_AGE_DAYS = 190;
const BODY_WEIGHT = 0.1;
/** Similarity of two papers on one subject, and the least that two related papers share (0 to 1) */
const GOOD_MATCH = 0.12;
const MIN_MATCH = 0.04;
/** From here on, two papers of the library are on one subject */
const SAME_SUBJECT = 0.2;

const STOPWORDS = new Set(
  `a an the and or but nor not no if then than that this these those there here of in on at by to from for with without within into onto over
  under between among across through during via per as is are was were be been being am do does did done has have had can could may might must
  shall should will would we our us you your they their them it its he she his her i which who whom whose what when where why how all any both
  each every few more most much many other another some such only own same so too very also just however thus hence therefore while whereas
  about above below after before again against up down out off further once et al`.split(/\s+/)
);

/** Words that fill every abstract and say nothing about the subject */
const COMMON = new Set(
  `method methods approach approaches paper study studies result results analysis model models system systems using use used uses based new novel
  show shows shown propose proposed present presents introduce provide provides data high low large small different various several general
  specific significant significantly important performance effect effects effective efficient improve improved improving improvement application
  applications work works task tasks problem problems framework recent recently state art first second one two three well make need given find
  found finding findings evaluate evaluation experiment experiments experimental demonstrate demonstrates demonstrated achieve achieves
  including potential role understanding toward towards overview review survey introduction case design development investigation better best
  fully highly best quality number set order time further key simple existing current across real world compared comparison remains further`.split(/\s+/)
);

const MATH = /\$[^$]*\$/g;
/** Characters of a text that are read in one go, well under a millisecond's work */
const PART_LENGTH = 8000;

function words(text: string): string[] {
  const plain = text.replace(MATH, ' ').normalize('NFKD').toLowerCase();
  return plain.match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? [];
}

/** "networks" and "network" count as the same word */
function stem(word: string): string {
  if (word.length > 5 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  return word.length > 4 && /[^sui]s$/.test(word) ? word.slice(0, -1) : word;
}

const isSubject = (word: string) => word.length > 2 && !/^\d+$/.test(word) && !STOPWORDS.has(word) && !COMMON.has(word);

function pairs(list: string[]): string[] {
  return list.slice(1).flatMap((word, i) => (isSubject(list[i]) && isSubject(word) ? [`${list[i]} ${word}`] : []));
}

/** Some files have no abstract that could be told apart, so their opening stands in for it. */
function summaryOf(paper: PaperDocument): string {
  if (paper.abstract) return paper.abstract;
  const prose = paper.segments.filter((s) => s.type === 'prose' && !s.isBoilerplate);
  return prose.slice(0, 10).map((s) => s.displayText).join(' ');
}

function bodyOf(paper: PaperDocument): string {
  return paper.segments.filter((s) => s.type === 'prose').map((s) => s.displayText).join(' ');
}

/** The words of a long text, some at a time. Formulas are taken out first, since one could lie across a cut. */
function* wordsInParts(text: string): Generator<string[], void, void> {
  const plain = text.replace(MATH, ' ');
  for (let from = 0; from < plain.length; ) {
    const space = plain.indexOf(' ', from + PART_LENGTH);
    const to = space < 0 ? plain.length : space;
    yield words(plain.slice(from, to));
    from = to;
  }
}

/** What was worked out from a paper's text. A paper keeps its passages while its reading spot or shelf changes. */
function perText<T>(): { get: (paper: PaperDocument) => T | undefined; keep: (paper: PaperDocument, value: T) => T } {
  const kept = new WeakMap<PaperDocument['segments'], { title: string; abstract: string; value: T }>();
  return {
    get: ({ segments, title, abstract }) => {
      const known = kept.get(segments);
      return known?.title === title && known.abstract === abstract ? known.value : undefined;
    },
    keep: ({ segments, title, abstract }, value) => {
      kept.set(segments, { title, abstract, value });
      return value;
    },
  };
}

/** How much a paper says about what the reader wants more of: from 1 down to -0.6 for a disliked one. */
function interestIn(paper: PaperDocument, now = Date.now()): number {
  const shelf = shelfOf(paper);
  let interest = { reading: 1, read: 0.8, want: 0.8, dropped: -0.5 }[shelf];
  if (paper.rating) interest = (paper.rating - 2.5) / 2.5;
  if (interest <= 0) return Math.max(-0.6, interest);
  const ageDays = Math.max(0, now - (paper.updatedAt || paper.createdAt)) / 86_400_000;
  return interest * (0.5 + 0.5 * Math.exp(-ageDays / 180));
}

/**
 * The papers that steer the search. The strongest comes first, and each further one counts less the closer it is to
 * those before it, so that five papers on one subject don't keep the reader's other subjects out.
 */
function* seedPapers(papers: PaperDocument[], now = Date.now()): Steps<PaperDocument[]> {
  const liked = papers
    .map((paper) => ({ paper, interest: interestIn(paper, now) }))
    .filter((s) => s.interest > 0)
    .sort((a, b) => b.interest - a.interest)
    .slice(0, MAX_LOOKED_AT);
  if (liked.length <= MAX_SEEDS) return liked.map((s) => s.paper);
  const summaries: Terms[] = [];
  for (const { paper } of liked) {
    summaries.push(counted.summaries.get(paper) ?? counted.summaries.keep(paper, yield* countTerms(paper.title, summaryOf(paper))));
  }
  const alike = yield* compare(summaries, summaries);
  const worth = liked.map((s) => s.interest);
  const nearest = liked.map(() => 0);
  const seeds: PaperDocument[] = [];
  while (seeds.length < MAX_SEEDS) {
    const next = worth.indexOf(Math.max(...worth));
    seeds.push(liked[next].paper);
    liked.forEach(({ interest }, i) => {
      nearest[i] = Math.max(nearest[i], alike[next][i]);
      worth[i] = i === next || worth[i] < 0 ? -1 : interest * (1 - 0.8 * Math.min(1, nearest[i] / SAME_SUBJECT));
    });
    yield;
  }
  return seeds;
}

/** Scores by term. Singular and plural are one term, which is written as it came first. */
type Scores = Map<string, { term: string; score: number }>;

// "attention mechanism" and "attention mechanisms" are one phrase
const keyOf = (term: string) => term.split(' ').map(stem).join(' ');

function addTo(scores: Scores, term: string, score: number): void {
  const known = scores.get(keyOf(term));
  if (known) known.score += score;
  else scores.set(keyOf(term), { term, score });
}

const bestFirst = (scores: Scores) => [...scores.values()].sort((a, b) => b.score - a.score).map((s) => s.term);

/** The few phrases that say best what a paper is about, and after them the few single words that do. */
export function* searchPhrases(paper: PaperDocument): Steps<string[]> {
  const known = counted.phrases.get(paper);
  if (known) return known;
  const phrases: Scores = new Map();
  const single: Scores = new Map();
  for (const [text, weight] of [[paper.title, 3], [summaryOf(paper), 1]] as const) {
    const list = words(text);
    for (const pair of pairs(list)) addTo(phrases, pair, weight);
    for (const word of list) if (isSubject(word) && word.length > 3) addTo(single, word, weight);
  }
  // A term the whole paper keeps using says more than one it uses once
  const uses = new Map<string, number>();
  let before: string[] = [];
  for (const part of wordsInParts(bodyOf(paper))) {
    for (const term of [...pairs([...before, ...part]), ...part]) uses.set(keyOf(term), (uses.get(keyOf(term)) ?? 0) + 1);
    before = part.slice(-1);
    yield;
  }
  for (const scores of [phrases, single]) {
    for (const [key, entry] of scores) entry.score += Math.log2(1 + (uses.get(key) ?? 0));
  }
  const short = (term: string) => term.length <= 60;
  return counted.phrases.keep(paper, [
    ...bestFirst(phrases).filter(short).slice(0, MAX_PHRASES),
    ...bestFirst(single).filter(short).slice(0, MAX_SEARCH_WORDS),
  ]);
}

/**
 * What the archives are searched for, one group of phrases and words per paper. Word files are the reader's own
 * writing, so nothing from them is sent anywhere. They still count when the results are ranked.
 */
export function* searchGroups(papers: PaperDocument[], now = Date.now()): Steps<string[][]> {
  const groups: string[][] = [];
  for (const paper of yield* seedPapers(papers.filter((p) => !isOwnDocument(p)), now)) groups.push(yield* searchPhrases(paper));
  return groups.filter((phrases) => phrases.length > 0);
}

/** The terms of a paper as numbers, and how much it says of each: the logarithm of its count */
interface Terms {
  ids: Int32Array;
  amounts: Float64Array;
}

/** What is known of the library's texts, for as long as the reader is signed in */
const nothingCounted = () => ({
  phrases: perText<string[]>(),
  terms: perText<Terms>(),
  /** The same of the title and abstract alone */
  summaries: perText<Terms>(),
  /** Numbers instead of texts, so that a library of hundreds of papers can stay counted in a phone's memory */
  stemNumbers: new Map<string, number>(),
  /** The number of a word's stem as it was written, or -1 for one that names no subject */
  wordNumbers: new Map<string, number>(),
  termNumbers: new Map<number, number>(),
});
let counted = nothingCounted();
/** More words than all papers together have */
const MAX_WORDS = 2 ** 26;

function numberIn<K>(numbers: Map<K, number>, key: K): number {
  let number = numbers.get(key);
  if (number === undefined) numbers.set(key, (number = numbers.size));
  return number;
}

function wordNumber(word: string): number {
  const { stemNumbers, wordNumbers } = counted;
  let number = wordNumbers.get(word);
  if (number === undefined) {
    const root = stem(word);
    number = isSubject(root) ? numberIn(stemNumbers, root) : -1;
    wordNumbers.set(word, number);
  }
  return number;
}

/**
 * Title words count three times. Two-word terms are kept whole, beside their words. The full text, known
 * only for library papers, counts a little: it holds the subject's vocabulary that an abstract leaves out.
 */
function* countTerms(title: string, summary: string, body = ''): Steps<Terms> {
  const counts = new Map<number, number>();
  for (const [text, weight] of [[title, 3], [summary, 1], [body, BODY_WEIGHT]] as const) {
    const add = (key: number) => {
      const term = numberIn(counted.termNumbers, key);
      counts.set(term, (counts.get(term) ?? 0) + weight);
    };
    let before = -1;
    for (const part of wordsInParts(text)) {
      for (const word of part.flatMap((w) => (w.includes('-') ? w.split('-') : w))) {
        const number = wordNumber(word);
        if (number >= 0) add(number);
        if (number >= 0 && before >= 0) add((before + 1) * MAX_WORDS + number);
        before = number;
      }
      yield;
    }
  }
  return { ids: Int32Array.from(counts.keys()), amounts: Float64Array.from(counts.values(), Math.log1p) };
}

/**
 * How alike each library paper and each candidate are, by paper. Rare terms weigh more, and a paper's length
 * makes no difference.
 */
function* compare(library: Terms[], candidates: Terms[]): Steps<Float64Array[]> {
  const count = library.length + candidates.length;
  const rarity = Float64Array.from({ length: count + 1 }, (_, papers) => Math.log(1 + count / papers));
  const inPapers = new Int32Array(counted.termNumbers.size);
  for (const { ids } of [...library, ...candidates]) {
    for (const id of ids) inPapers[id] += 1;
    yield;
  }
  const weigh = ({ ids, amounts }: Terms) => {
    const weights = amounts.map((amount, i) => amount * rarity[inPapers[ids[i]]]);
    const length = Math.sqrt(weights.reduce((sum, w) => sum + w * w, 0)) || 1;
    return weights.map((w) => w / length);
  };
  // The candidates that use a term, so that each paper is gone through once and not once for each candidate
  const uses = new Array<{ by: number; weight: number }[] | undefined>(counted.termNumbers.size);
  for (const [by, terms] of candidates.entries()) {
    weigh(terms).forEach((weight, i) => {
      (uses[terms.ids[i]] ??= []).push({ by, weight });
    });
    yield;
  }
  const close: Float64Array[] = [];
  for (const terms of library) {
    const row = new Float64Array(candidates.length);
    weigh(terms).forEach((weight, i) => {
      const list = uses[terms.ids[i]];
      if (list) for (const use of list) row[use.by] += use.weight * weight;
    });
    close.push(row);
    yield;
  }
  return close;
}

export const titleKey = (title: string) => words(title).join(' ');

type Known = Pick<PaperDocument, 'sourceRef' | 'title' | 'abstract'>;
let lastLibrary: { papers: Map<string, Known>; owned: (c: Candidate) => boolean } | null = null;

/** Tells whether a paper found online is one of these. */
export const inLibrary = (papers: PaperDocument[]) => atOnce(findInLibrary(papers));

export function* findInLibrary(papers: PaperDocument[]): Steps<(c: Candidate) => boolean> {
  // Every reading spot that is saved makes a new list of the same papers, in another order
  const isSame = ({ id, sourceRef, title, abstract }: PaperDocument) => {
    const known = lastLibrary?.papers.get(id);
    return known?.sourceRef === sourceRef && known.title === title && known.abstract === abstract;
  };
  if (lastLibrary?.papers.size === papers.length && papers.every(isSame)) return lastLibrary.owned;
  const refs = new Set(papers.map((p) => withoutVersion(p.sourceRef)));
  const titles = new Set(papers.map((p) => titleKey(p.title)));
  // A paper whose title could not be read is known by its abstract
  const runs = (text: string) => {
    const list = words(text);
    const plain = list.join(' ');
    let from = 0;
    let to = list.slice(0, 5).join(' ').length;
    return list.slice(5).map((word, i) => {
      to += word.length + 1;
      const run = plain.slice(from, to);
      from += list[i].length + 1;
      return run;
    });
  };
  const written = new Set<string>();
  for (const p of papers) {
    for (const run of runs(p.abstract)) written.add(run);
    yield;
  }
  const sameAbstract = (c: Candidate) => {
    const own = runs(c.abstract);
    return own.length > 0 && own.filter((run) => written.has(run)).length > own.length / 2;
  };
  const owned = (c: Candidate) => refs.has(c.ref) || titles.has(titleKey(c.title)) || sameAbstract(c);
  lastLibrary = { papers: new Map(papers.map(({ id, sourceRef, title, abstract }) => [id, { sourceRef, title, abstract }])), owned };
  return owned;
}

export const share = (count: number, ceiling: number) => Math.min(1, Math.log1p(count) / Math.log1p(ceiling));

/** 0 to 1. Votes and citations are on different scales, so each has its own ceiling. */
function popularity(c: Candidate): number {
  return Math.max(share(c.votes ?? 0, 150), share(c.citations ?? 0, 25));
}

/** From 1 for today down towards 0, the faster the fewer `days` */
export function freshness(c: Candidate, now: number, days: number): number {
  const ageDays = (now - Date.parse(c.publishedOn)) / 86_400_000;
  return Number.isFinite(ageDays) ? Math.exp(-Math.max(0, ageDays) / days) : 0;
}

function shortTitle(title: string): string {
  if (title.length <= 60) return title;
  return `${title.slice(0, 58).replace(/\s+\S*$/, '').replace(/[,:;–-]$/, '')}…`;
}

export function reasonFor(paper: PaperDocument): string {
  // A paper whose title could not be read is named after its file
  const title = /\s/.test(paper.title) ? shortTitle(paper.title) : 'one of your papers';
  const shelf = shelfOf(paper);
  if (shelf === 'reading') return `Because you’re reading ${title}`;
  if (shelf === 'read') return `Because you read ${title}`;
  return `Because you want to read ${title}`;
}

interface Closeness {
  papers: PaperDocument[];
  candidates: Candidate[];
  /** For each paper, how alike it and each candidate are */
  rows: Float64Array[];
}

/** One for the articles on Home, and one for the suggestions in the queue */
const MAX_KEPT = 2;
let kept: Closeness[] = [];

/** What is kept comes from the library, so it must not outlive the sign-in. */
export function forgetCloseness(): void {
  kept = [];
  lastLibrary = null;
  counted = nothingCounted();
}

const sameSummary = (a: PaperDocument | Candidate, b: PaperDocument | Candidate) => a.title === b.title && a.abstract === b.abstract;

/**
 * How alike each paper and each candidate are. This reads the full text of each new paper and compares it with
 * all others, so it is only done again for other texts. Shelves, ratings and dates have no part in it.
 */
function* closeness(papers: PaperDocument[], candidates: Candidate[]): Steps<Float64Array[]> {
  for (const k of kept) {
    if (k.candidates.length !== candidates.length || k.papers.length !== papers.length) continue;
    if (!candidates.every((c, i) => sameSummary(c, k.candidates[i]))) continue;
    // The paper read last comes first in the library, so the order can be another one
    const places = papers.map((p) => k.papers.findIndex((q) => q.segments === p.segments && sameSummary(p, q)));
    if (places.includes(-1) || new Set(places).size < places.length) continue;
    kept = [k, ...kept.filter((other) => other !== k)];
    return places.map((i) => k.rows[i]);
  }
  const library: Terms[] = [];
  for (const p of papers) library.push(counted.terms.get(p) ?? counted.terms.keep(p, yield* countTerms(p.title, summaryOf(p), bodyOf(p))));
  const found: Terms[] = [];
  for (const c of candidates) found.push(yield* countTerms(c.title, c.abstract));
  const rows = yield* compare(library, found);
  kept = [{ papers, candidates, rows }, ...kept].slice(0, MAX_KEPT);
  return rows;
}

export interface Match {
  /** The library paper it is closest to in the reader's interest */
  because: PaperDocument | null;
  /** How alike the two are, from 0 to 1 */
  raw: number;
  /** How much it suits the whole library, about 0 to 1 */
  match: number;
}

/** Compares papers with everything on the shelves. */
export function* matchLibrary(candidates: Candidate[], papers: PaperDocument[], now = Date.now()): Steps<{ matches: Match[]; liked: number }> {
  const history = papers.map((paper) => ({ paper, interest: interestIn(paper, now) })).filter((h) => h.interest !== 0);

  // Closeness counts against the best match each shelf paper has, so a paper with one near-twin among
  // the results doesn't hide what the others found. The floor keeps a poor best match from looking good.
  const close = yield* closeness(history.map((h) => h.paper), candidates);
  const best = close.map((row) => Math.max(...row, GOOD_MATCH));

  const matches: Match[] = [];
  for (const i of candidates.keys()) {
    const pulls = history.map((h, j) => ({ paper: h.paper, raw: close[j][i], pull: (h.interest * close[j][i]) / best[j] }));
    const top = pulls.reduce((a, b) => (b.pull > a.pull ? b : a), { paper: null as PaperDocument | null, raw: 0, pull: 0 });
    const rest = pulls.reduce((sum, p) => sum + p.pull, 0) - top.pull;
    const match = Math.max(0, top.pull + 0.25 * rest);
    matches.push({ because: top.paper, raw: match > 0 ? top.raw : 0, match });
    yield;
  }
  return { matches, liked: history.filter((h) => h.interest > 0).length };
}

/**
 * The best suggestions first. Most of a paper's score is how close its title and abstract are to the
 * papers on the reader's shelves; votes or citations and how new it is decide between close matches.
 * With an empty library, votes and freshness decide alone. Articles that can't be opened from here can't be
 * played either, so they are left out.
 */
export function* rankPapers(candidates: Candidate[], papers: PaperDocument[], now = Date.now()): Steps<Recommendation[]> {
  const owned = yield* findInLibrary(papers);
  const seen = new Set<string>();
  const fresh: Candidate[] = [];
  for (const c of candidates) {
    yield;
    const key = titleKey(c.title);
    const ageDays = (now - Date.parse(c.publishedOn)) / 86_400_000;
    if (c.source === 'doi' || !(ageDays <= MAX_AGE_DAYS) || owned(c) || seen.has(key)) continue;
    seen.add(key);
    fresh.push(c);
  }

  const { matches, liked } = yield* matchLibrary(fresh, papers, now);

  const ranked = fresh
    .map((candidate, i) => {
      const { because, raw, match } = matches[i];
      return { candidate, because, raw, score: 0.65 * match + 0.25 * popularity(candidate) + 0.1 * freshness(candidate, now, 60) };
    })
    // A popular paper on an unrelated subject is not a suggestion for this reader
    .filter((s) => liked === 0 || s.raw >= MIN_MATCH)
    .sort((a, b) => b.score - a.score);

  // One paper on the shelves must not fill the whole list while others have good matches too
  const share = Math.ceil(MAX_PICKS / Math.max(1, Math.min(MAX_SEEDS, liked))) + 1;
  const taken = new Map<PaperDocument | null, number>();
  const [picks, spare]: [typeof ranked, typeof ranked] = [[], []];
  for (const s of ranked) {
    const count = taken.get(s.because) ?? 0;
    taken.set(s.because, count + 1);
    (count < share || !s.because ? picks : spare).push(s);
  }
  return [...picks, ...spare].slice(0, MAX_PICKS).map(({ candidate, because }) => ({
    ...candidate,
    reason: because ? reasonFor(because) : 'Popular with AI researchers now',
  }));
}
