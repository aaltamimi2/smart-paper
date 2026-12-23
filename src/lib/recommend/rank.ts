import type { PaperDocument } from '../../types/paper';
import { shelfOf } from '../shelves.ts';

/** A recent paper the server found, before it is compared with the library */
export interface Candidate {
  /** An arXiv ID without its version, or a PubMed Central ID */
  ref: string;
  source: 'arxiv' | 'pmc';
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
const MAX_SEEDS = 4;
const MAX_PHRASES = 4;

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

function words(text: string): string[] {
  const plain = text.replace(/\$[^$]*\$/g, ' ').normalize('NFKD').toLowerCase();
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

/* ------------------------------------------------------------ the reader */

/** How much a paper says about what the reader wants more of: from 1 down to -0.6 for a disliked one. */
export function interestIn(paper: PaperDocument, now = Date.now()): number {
  const shelf = shelfOf(paper);
  let interest = { reading: 1, read: 0.8, want: 0.8, dropped: -0.5 }[shelf];
  if (paper.rating) interest = (paper.rating - 2.5) / 2.5;
  if (interest <= 0) return Math.max(-0.6, interest);
  const ageDays = Math.max(0, now - (paper.updatedAt || paper.createdAt)) / 86_400_000;
  return interest * (0.5 + 0.5 * Math.exp(-ageDays / 180));
}

/** The papers that steer the search, the strongest first. */
export function seedPapers(papers: PaperDocument[], now = Date.now()): PaperDocument[] {
  return papers
    .map((paper) => ({ paper, interest: interestIn(paper, now) }))
    .filter((s) => s.interest > 0)
    .sort((a, b) => b.interest - a.interest)
    .slice(0, MAX_SEEDS)
    .map((s) => s.paper);
}

/** The few phrases that say best what a paper is about. */
export function searchPhrases(paper: PaperDocument): string[] {
  const title = words(paper.title);
  const summary = words(summaryOf(paper));
  const times = (list: string[]) => {
    const counts = new Map<string, number>();
    for (const item of list) counts.set(item, (counts.get(item) ?? 0) + 1);
    return counts;
  };
  const pairCounts = times(pairs(summary));
  const wordCounts = times(summary);
  const scores = new Map<string, number>();
  for (const pair of pairs(title)) scores.set(pair, 3 + 2 * (pairCounts.get(pair) ?? 0));
  for (const [pair, count] of pairCounts) if (count > 1 && !scores.has(pair)) scores.set(pair, 1.5 * count);
  for (const word of title) {
    if (isSubject(word) && word.length > 3) scores.set(word, 0.5 + Math.min(4, wordCounts.get(word) ?? 0));
  }
  const chosen: string[] = [];
  for (const [phrase] of [...scores].sort((a, b) => b[1] - a[1])) {
    if (chosen.length === MAX_PHRASES) break;
    if (phrase.length <= 60 && !chosen.some((c) => c.split(' ').includes(phrase))) chosen.push(phrase);
  }
  return chosen;
}

/**
 * What the archives are searched for, one group of phrases per paper. Word files are the reader's own
 * writing, so nothing from them is sent anywhere. They still count when the results are ranked.
 */
export function searchGroups(papers: PaperDocument[], now = Date.now()): string[][] {
  const shareable = papers.filter((p) => !/\.docx?$/i.test(p.sourceRef) && (p.sourceType as string) !== 'docx');
  return seedPapers(shareable, now)
    .map(searchPhrases)
    .filter((phrases) => phrases.length > 0);
}

/* ----------------------------------------------------------- comparing */

type Vector = Map<string, number>;

/** Title words count three times. Two-word terms are kept whole, beside their words. */
function termCounts(title: string, summary: string): Vector {
  const counts: Vector = new Map();
  for (const [text, weight] of [[title, 3], [summary, 1]] as const) {
    const list = words(text).flatMap((w) => w.split('-')).map(stem);
    for (const term of [...list.filter(isSubject), ...pairs(list)]) counts.set(term, (counts.get(term) ?? 0) + weight);
  }
  return counts;
}

/** Rare terms weigh more, and every paper's vector has length 1. */
function weigh(all: Vector[]): Vector[] {
  const inPapers = new Map<string, number>();
  for (const v of all) for (const term of v.keys()) inPapers.set(term, (inPapers.get(term) ?? 0) + 1);
  return all.map((v) => {
    const weighed = [...v].map(([term, n]) => [term, (1 + Math.log(n)) * Math.log(1 + all.length / (inPapers.get(term) ?? 1))] as const);
    const length = Math.hypot(...weighed.map(([, w]) => w)) || 1;
    return new Map(weighed.map(([term, w]) => [term, w / length]));
  });
}

function similarity(a: Vector, b: Vector): number {
  let sum = 0;
  for (const [term, w] of a) sum += w * (b.get(term) ?? 0);
  return sum;
}

const titleKey = (title: string) => words(title).join(' ');

function inLibrary(papers: PaperDocument[]): (c: Candidate) => boolean {
  const refs = new Set(papers.map((p) => p.sourceRef.replace(/v\d+$/, '')));
  const titles = new Set(papers.map((p) => titleKey(p.title)));
  return (c) => refs.has(c.ref) || titles.has(titleKey(c.title));
}

/** 0 to 1. Votes and citations are on different scales, so each has its own ceiling. */
function popularity(c: Candidate): number {
  const share = (count: number, ceiling: number) => Math.min(1, Math.log1p(count) / Math.log1p(ceiling));
  return Math.max(share(c.votes ?? 0, 150), share(c.citations ?? 0, 25));
}

function freshness(c: Candidate, now: number): number {
  const ageDays = (now - Date.parse(c.publishedOn)) / 86_400_000;
  return Number.isFinite(ageDays) ? Math.exp(-Math.max(0, ageDays) / 60) : 0;
}

function shortTitle(title: string): string {
  if (title.length <= 60) return title;
  return `${title.slice(0, 58).replace(/\s+\S*$/, '').replace(/[,:;–-]$/, '')}…`;
}

function reasonFor(paper: PaperDocument): string {
  const title = shortTitle(paper.title);
  const shelf = shelfOf(paper);
  if (shelf === 'reading') return `Because you’re reading ${title}`;
  if (shelf === 'read') return `Because you read ${title}`;
  return `Because you want to read ${title}`;
}

/**
 * The best suggestions first. Most of a paper's score is how close its title and abstract are to the
 * papers on the reader's shelves; votes or citations and how new it is decide between close matches.
 * With an empty library, votes and freshness decide alone.
 */
export function rankPapers(candidates: Candidate[], papers: PaperDocument[], now = Date.now()): Recommendation[] {
  const owned = inLibrary(papers);
  const seen = new Set<string>();
  const fresh = candidates.filter((c) => {
    const key = titleKey(c.title);
    if (owned(c) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  const history = papers.map((paper) => ({ paper, interest: interestIn(paper, now) })).filter((h) => h.interest !== 0);
  const liked = history.filter((h) => h.interest > 0);
  const vectors = weigh([
    ...history.map((h) => termCounts(h.paper.title, summaryOf(h.paper))),
    ...fresh.map((c) => termCounts(c.title, c.abstract)),
  ]);

  const scored = fresh.map((candidate, i) => {
    const pulls = history.map((h, j) => ({ paper: h.paper, pull: h.interest * similarity(vectors[history.length + i], vectors[j]) }));
    const best = pulls.reduce((a, b) => (b.pull > a.pull ? b : a), { paper: null as PaperDocument | null, pull: 0 });
    const sum = pulls.reduce((total, p) => total + p.pull, 0);
    return { candidate, because: best.paper, match: Math.max(0, best.pull + 0.25 * (sum - best.pull)) };
  });
  const closest = Math.max(...scored.map((s) => s.match), 0);

  const ranked = scored
    .map((s) => {
      const match = closest > 0 ? s.match / closest : 0;
      const extra = 0.25 * popularity(s.candidate) + 0.1 * freshness(s.candidate, now);
      return { ...s, match, score: 0.65 * match + extra };
    })
    // A popular paper on an unrelated subject is not a suggestion for this reader
    .filter((s) => liked.length === 0 || s.match >= 0.2)
    .sort((a, b) => b.score - a.score);

  // One paper on the shelves must not fill the whole list while others have good matches too
  const share = Math.ceil(MAX_PICKS / Math.max(1, Math.min(MAX_SEEDS, liked.length))) + 1;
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
