import type { PaperDocument } from '../../types/paper';
import { inLibrary, matchLibrary, reasonFor, titleKey, type Candidate } from '../recommend/rank.ts';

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
const CLOSE = 0.09;
/** How far a journal, and a group of sources, step back for each of their articles among the last few listed */
const REPEAT_JOURNAL = 0.05;
const REPEAT_GROUP = 0.09;
const LOOK_BACK = 6;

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
export function heat(a: Article): number {
  const share = (count: number, ceiling: number) => Math.min(1, Math.log1p(count) / Math.log1p(ceiling));
  const venue = FLAGSHIPS.has(a.venue) ? 0.55 : LEADING.has(a.venue) ? 0.4 : a.venue === 'ChemRxiv' ? 0.3 : 0.15;
  return Math.max(venue, share(a.votes ?? 0, 1000), share(a.citations ?? 0, 12));
}

/** Drops what the reader has, and the preprint or second copy of an article that is already listed. */
function unseen(articles: Article[], papers: PaperDocument[]): Article[] {
  const owned = inLibrary(papers);
  const seen = new Set<string>();
  return articles.filter((a) => {
    const key = titleKey(a.title);
    if (seen.has(a.ref) || seen.has(key) || owned(a)) return false;
    seen.add(a.ref).add(key);
    return true;
  });
}

/** A copy that opens here is kept over one that doesn't. */
const openFirst = (articles: Article[]) => [...articles].sort((a, b) => Number(a.source === 'doi') - Number(b.source === 'doi'));

function heatReason(a: Article): string | undefined {
  if ((a.votes ?? 0) >= 20) return 'Popular with AI researchers now';
  if ((a.citations ?? 0) >= 3) return `Already cited ${a.citations} times`;
  return undefined;
}

/**
 * The hottest new articles first, moved up when they are close to what is on the reader's shelves.
 * Journals and archives take turns, so that no single one fills the page.
 */
export function rankForYou(articles: Article[], papers: PaperDocument[], now = Date.now()): FeedArticle[] {
  const fresh = unseen(openFirst(articles), papers);
  const { matches } = matchLibrary(fresh, papers, now);
  const waiting = fresh.map((article, i) => {
    const { because, raw, match } = matches[i];
    const suits = raw >= CLOSE && because;
    const ageDays = Math.max(0, now - Date.parse(article.publishedOn)) / 86_400_000;
    const newness = Number.isFinite(ageDays) ? Math.exp(-ageDays / 21) : 0;
    return {
      article: { ...article, reason: suits ? reasonFor(because) : heatReason(article) },
      score: 0.5 * heat(article) + 0.3 * (suits ? Math.min(1, match) : 0) + 0.2 * newness,
    };
  });
  waiting.sort((a, b) => b.score - a.score);

  const listed: FeedArticle[] = [];
  while (waiting.length > 0 && listed.length < MAX_FOR_YOU) {
    const recent = listed.slice(-LOOK_BACK).map((a) => ({ venue: a.venue, group: groupOf(a) }));
    let pick = 0;
    let best = -Infinity;
    waiting.forEach(({ article, score }, i) => {
      const group = groupOf(article);
      const repeats = recent.reduce(
        (sum, r) => sum + (r.group === group ? REPEAT_GROUP : 0) + (r.venue === article.venue ? REPEAT_JOURNAL : 0),
        0
      );
      const worth = score - repeats;
      if (worth > best) [pick, best] = [i, worth];
    });
    listed.push(waiting.splice(pick, 1)[0].article);
  }
  return listed;
}

/** Everything new on the followed topics, the newest first, each with the topics it belongs to. */
export function mergeTopics(found: { topic: string; articles: Article[] }[], papers: PaperDocument[]): (FeedArticle & { topics: string[] })[] {
  const topics = new Map<string, string[]>();
  for (const { topic, articles } of found) {
    for (const key of new Set(articles.map((a) => titleKey(a.title)))) topics.set(key, [...(topics.get(key) ?? []), topic]);
  }
  return unseen(openFirst(found.flatMap((f) => f.articles)), papers)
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

/* --------------------------------------------------------------- topics */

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
