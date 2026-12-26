import type { PaperDocument } from '../../types/paper';
import { atOnce, type Steps } from '../steps.ts';
import { findInLibrary, freshness, matchLibrary, reasonFor, share, titleKey, type Candidate } from '../recommend/rank.ts';

/** An article on the home page. With the source 'doi' it can only be opened at its publisher. */
export interface Article extends Candidate {
  doi?: string;
  /** The address of a figure from an open article */
  figure?: string;
}

export interface FeedArticle extends Article {
  /** Why it is here, in one short line */
  reason?: string;
}

const MAX_FOR_YOU = 80;
/** Below this, two papers only share everyday words of science, and naming one as the reason would be wrong */
const CLOSE = 0.06;
/** How far a journal, and a group of sources, step back for each of their articles among the last few listed */
const REPEAT_JOURNAL = 0.05;
const REPEAT_GROUP = 0.09;
const LOOK_BACK = 6;
/** The same for articles that are there because of one paper in the library */
const REPEAT_PAPER = 0.2;
/** Of three articles in a row, so many are chosen for the library. The third is what everyone is reading. */
const FOR_LIBRARY = 2;

const FLAGSHIPS = new Set(['Nature', 'Science']);
const LEADING = new Set([
  'Journal of the American Chemical Society', 'ACS Central Science', 'Nature Chemistry', 'Nature Materials', 'Angewandte Chemie',
]);

/** Sources that take turns on the page. Papers with votes are nearly all about AI, so they are a group of their own. */
function groupOf(a: Article): string {
  if (a.source === 'arxiv') return a.votes ? 'voted' : 'arXiv';
  if (FLAGSHIPS.has(a.venue)) return 'flagship';
  return /Rxiv$/.test(a.venue) ? a.venue : 'journal';
}

/**
 * 0 to 1. ChemRxiv papers have neither votes nor citations at first, so they get a head start.
 * Votes, citations and a journal's own selection are different scales, so the strongest one counts.
 */
function heat(a: Article): number {
  const venue = FLAGSHIPS.has(a.venue) ? 0.55 : LEADING.has(a.venue) ? 0.4 : a.venue === 'ChemRxiv' ? 0.3 : 0.15;
  return Math.max(venue, share(a.votes ?? 0, 1000), share(a.citations ?? 0, 12));
}

/** Drops what the reader has, and the preprint or second copy of an article that is already listed. */
function* unseen(articles: Article[], papers: PaperDocument[]): Steps<Article[]> {
  const owned = yield* findInLibrary(papers);
  const seen = new Set<string>();
  const left: Article[] = [];
  for (const a of articles) {
    yield;
    const key = titleKey(a.title);
    if (seen.has(a.ref) || seen.has(key) || owned(a)) continue;
    seen.add(a.ref).add(key);
    left.push(a);
  }
  return left;
}

/** A copy that opens here is kept over one that doesn't. */
const openFirst = (articles: Article[]) => [...articles].sort((a, b) => Number(a.source === 'doi') - Number(b.source === 'doi'));

function heatReason(a: Article): string | undefined {
  if ((a.votes ?? 0) >= 20) return 'Popular with AI researchers now';
  if ((a.citations ?? 0) >= 3) return `Already cited ${a.citations} times`;
  return undefined;
}

interface Waiting {
  article: FeedArticle;
  score: number;
  /** What it steps back for when the articles just before it have it too, and how far */
  repeats: [string, number][];
}

/** The best one, once those that repeat what was `listed` last have stepped back. It is taken out of `waiting`. */
function takeNext(waiting: Waiting[], listed: Waiting[]): Waiting | undefined {
  const recent = listed.slice(-LOOK_BACK).flatMap((w) => w.repeats.map(([what]) => what));
  let pick = 0;
  let best = -Infinity;
  waiting.forEach(({ score, repeats }, i) => {
    const back = repeats.reduce((sum, [what, by]) => sum + by * recent.filter((r) => r === what).length, 0);
    if (score - back > best) [pick, best] = [i, score - back];
  });
  return waiting.splice(pick, 1)[0];
}

/**
 * New articles close to what is on the reader's shelves, and between them the hottest ones of all. The shelves' papers
 * take turns, and so do journals and archives, so that no single one fills the page. An empty library gets the hottest.
 */
export function* rankForYou(articles: Article[], papers: PaperDocument[], now = Date.now()): Steps<FeedArticle[]> {
  const fresh = yield* unseen(openFirst(articles), papers);
  const { matches } = yield* matchLibrary(fresh, papers, now);
  const close: Waiting[] = [];
  const hot: Waiting[] = [];
  fresh.forEach((article, i) => {
    const { because, raw, match } = matches[i];
    const suits = Math.min(1, match);
    if (because && raw >= CLOSE) {
      close.push({
        article: { ...article, reason: reasonFor(because) },
        // A close one goes down with every week, so that newer ones get their turn
        score: suits * (0.3 + 0.7 * freshness(article, now, 30)) + 0.15 * heat(article),
        repeats: [[`paper ${because.id}`, REPEAT_PAPER], [`in ${article.venue}`, REPEAT_JOURNAL]],
      });
    } else {
      hot.push({
        article: { ...article, reason: heatReason(article) },
        score: 0.5 * heat(article) + 0.2 * suits + 0.2 * freshness(article, now, 21),
        repeats: [[groupOf(article), REPEAT_GROUP], [`in ${article.venue}`, REPEAT_JOURNAL]],
      });
    }
  });

  const listed: { close: Waiting[]; hot: Waiting[] } = { close: [], hot: [] };
  const list: FeedArticle[] = [];
  while (list.length < MAX_FOR_YOU && close.length + hot.length > 0) {
    const forLibrary = close.length > 0 && (hot.length === 0 || list.length % (FOR_LIBRARY + 1) < FOR_LIBRARY);
    const next = forLibrary ? takeNext(close, listed.close) : takeNext(hot, listed.hot);
    if (!next) break;
    listed[forLibrary ? 'close' : 'hot'].push(next);
    list.push(next.article);
    yield;
  }
  return list;
}

/** Everything new on the followed topics, the newest first, each with the topics it belongs to. */
export function mergeTopics(found: { topic: string; articles: Article[] }[], papers: PaperDocument[]): (FeedArticle & { topics: string[] })[] {
  const topics = new Map<string, string[]>();
  for (const { topic, articles } of found) {
    for (const key of new Set(articles.map((a) => titleKey(a.title)))) topics.set(key, [...(topics.get(key) ?? []), topic]);
  }
  return atOnce(unseen(openFirst(found.flatMap((f) => f.articles)), papers))
    .map((a) => ({ ...a, topics: topics.get(titleKey(a.title)) ?? [] }))
    .sort((a, b) => b.publishedOn.localeCompare(a.publishedOn));
}

const PUBLISHERS: [RegExp, string][] = [
  [/^10\.1021\//, 'ACS'],
  [/^10\.1126\//, 'Science'],
  [/^10\.1038\//, 'Nature'],
  [/^10\.26434\//, 'ChemRxiv'],
  [/^10\.(?:1101|64898)\//, 'bioRxiv'],
  [/^10\.1039\//, 'RSC'],
  [/^10\.1002\//, 'Wiley'],
  [/^10\.1016\//, 'ScienceDirect'],
  [/^10\.1073\//, 'PNAS'],
];

/** Where an article's own page is, by name, for "Open at ACS". */
export function publisherOf(a: Article): string {
  if (a.source === 'arxiv') return 'arXiv';
  if (a.source === 'pmc') return 'PubMed Central';
  if (a.venue === 'medRxiv') return 'medRxiv';
  return PUBLISHERS.find(([doi]) => doi.test(a.doi ?? a.ref))?.[1] ?? 'the publisher';
}

export function pageOf(a: Article): string {
  if (a.source === 'arxiv') return `https://arxiv.org/abs/${a.ref}`;
  if (a.source === 'pmc') return `https://pmc.ncbi.nlm.nih.gov/articles/${a.ref}/`;
  return `https://doi.org/${encodeURI(a.doi ?? a.ref)}`;
}

export const MAX_TOPICS = 20;
/** The same rule as the server's */
const TOPIC = /^[\p{L}\p{N}][\p{L}\p{N} .+/'’-]{0,58}[\p{L}\p{N}+]$/u;

/** Splits what was typed at commas, and leaves out what is already followed. Null when a topic can't be searched for. */
export function addTopics(topics: string[], typed: string): string[] | null {
  const added = typed.split(/[,;\n]/).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (added.length === 0 || added.some((t) => !TOPIC.test(t))) return null;
  const next = [...topics];
  for (const topic of added) if (!next.some((t) => t.toLowerCase() === topic.toLowerCase())) next.push(topic);
  return next.length > MAX_TOPICS ? null : next;
}
