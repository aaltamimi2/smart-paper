// Collects recent papers that might suit the reader, for Home and the queue. The browser ranks them, because
// only it knows the library. What leaves the server is a few search phrases, never the library.
import { json } from '../cloudflare/http.js';
import { createAnswers, gather, popularPapers, searchArxiv } from './archives.js';
import { journals, searchChemrxiv } from './feed.js';

const CACHE_MS = 12 * 3600_000;
const CACHE_ENTRIES = 40;
const PER_ARXIV_SEARCH = 30;
const PER_JOURNAL_SEARCH = 40;
const FROM_CHEMRXIV = 40;
/** arXiv has no citation counts, so only the newest work is wanted; journals need time to be cited */
const PREPRINT_DAYS = 60;
const JOURNAL_DAYS = 120;

const MAX_GROUPS = 6;
const MAX_PHRASES = 10;
const PHRASE = /^[a-z0-9][a-z0-9 -]{1,58}[a-z0-9]$/;

/** Any of the phrases, or any two of the single words. A word alone matches far too much, so it only counts when it is all there is. */
export function anyOf(terms, field) {
  const phrases = terms.filter((t) => t.includes(' '));
  const words = terms.filter((t) => !t.includes(' '));
  const pairs = words.flatMap((a, i) => words.slice(i + 1).map((b) => `(${field(a)} AND ${field(b)})`));
  return [...phrases.map(field), ...(terms.length === 1 ? words.map(field) : pairs)].join(' OR ');
}

function collect(groups) {
  const now = Date.now();
  const words = [...new Set(groups.flat().filter((t) => !t.includes(' ')))].join(' ');
  return gather([
    popularPapers(PREPRINT_DAYS, now),
    // One search for all, because its list takes one request at a time
    ...(words ? [searchChemrxiv({ words, days: PREPRINT_DAYS, max: FROM_CHEMRXIV, sort: 'relevance' }, now)] : []),
    ...groups.flatMap((g) => [
      searchArxiv(anyOf(g, (t) => `(ti:"${t}" OR abs:"${t}")`), { days: PREPRINT_DAYS, max: PER_ARXIV_SEARCH, sortBy: 'relevance' }, now),
      // Without a sort, the archive puts what fits best first
      journals(`(${anyOf(g, (t) => `TITLE_ABS:"${t}"`)})`, { days: JOURNAL_DAYS, max: PER_JOURNAL_SEARCH }, now),
    ]),
  ]);
}

export function readGroups(body) {
  const groups = body?.groups;
  if (!Array.isArray(groups) || groups.length > MAX_GROUPS) return null;
  const valid = groups.every(
    (g) => Array.isArray(g) && g.length > 0 && g.length <= MAX_PHRASES && g.every((p) => typeof p === 'string' && PHRASE.test(p))
  );
  return valid ? groups : null;
}

const answer = createAnswers(CACHE_MS, CACHE_ENTRIES);

export const suggestionRoutes = {
  /**
   * { groups: [['protein folding', 'folding', 'diffusion']] } answers { papers, complete }. Papers with the source
   * 'doi' can only be opened at their publisher.
   */
  'POST /api/suggestions': async ({ body }) => {
    const groups = readGroups(body);
    if (!groups) return json({ error: 'Send up to six groups of search phrases.' }, 400);
    const found = await answer(JSON.stringify(groups), () => collect(groups));
    if (!found.papers.length && !found.complete) return json({ error: 'Could not reach the paper archives.' }, 502);
    return json(found);
  },
};
