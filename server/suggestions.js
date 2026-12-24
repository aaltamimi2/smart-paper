// Collects recent open-access papers that might suit the reader. The browser ranks them, because
// only it knows the library. What leaves the server is a few search phrases, never the library.
import { createAnswers, gather, plainText, popularPapers, searchArxiv, searchEuropePmc, shorten } from './archives.js';
import { locatePmcPdf } from './openPaper.js';

const CACHE_MS = 12 * 3600_000;
const CACHE_ENTRIES = 40;
const PER_ARXIV_SEARCH = 100;
/** Fewer, because each one's PDF is looked up */
const PER_JOURNAL_SEARCH = 40;
/** arXiv has no citation counts, so only the newest work is wanted; journals need time to be cited */
const ARXIV_DAYS = 60;
const JOURNAL_DAYS = 180;

const MAX_GROUPS = 4;
const MAX_PHRASES = 5;
const PHRASE = /^[a-z0-9][a-z0-9 -]{1,58}[a-z0-9]$/;

function searchPreprints(phrases, now) {
  const words = phrases.flatMap((p) => [`ti:"${p}"`, `abs:"${p}"`]).join(' OR ');
  return searchArxiv(words, { days: ARXIV_DAYS, max: PER_ARXIV_SEARCH, sortBy: 'relevance' }, now);
}

export function readEuropePmc(data) {
  return (data?.resultList?.result ?? []).flatMap((r) => {
    if (!/^PMC\d+$/.test(r.pmcid ?? '') || !r.title) return [];
    return {
      ref: r.pmcid,
      source: 'pmc',
      title: plainText(r.title).replace(/\.$/, ''),
      authors: plainText(r.authorString).replace(/\.$/, ''),
      abstract: shorten(plainText(r.abstractText)),
      publishedOn: r.firstPublicationDate ?? '',
      venue: plainText(r.journalInfo?.journal?.title ?? r.bookOrReportDetails?.publisher ?? 'PubMed Central'),
      citations: Number(r.citedByCount) || 0,
    };
  });
}

/** Open-access journal articles, and preprints that PubMed Central holds in full */
async function searchJournals(phrases, now) {
  const words = phrases.map((p) => `TITLE_ABS:"${p}"`).join(' OR ');
  const found = readEuropePmc(
    await searchEuropePmc(`(${words}) AND OPEN_ACCESS:Y AND IN_PMC:Y`, { days: JOURNAL_DAYS, max: PER_JOURNAL_SEARCH }, now)
  );
  // Only papers whose PDF really is there, so that one tap always opens them
  const opens = await Promise.all(found.map((p) => locatePmcPdf(p.ref).catch(() => null)));
  return found.filter((_p, i) => opens[i]);
}

function collect(groups) {
  const now = Date.now();
  return gather([popularPapers(ARXIV_DAYS, now), ...groups.flatMap((g) => [searchPreprints(g, now), searchJournals(g, now)])]);
}

export function readGroups(body) {
  const groups = body?.groups;
  if (!Array.isArray(groups) || groups.length > MAX_GROUPS) return null;
  const valid = groups.every(
    (g) => Array.isArray(g) && g.length > 0 && g.length <= MAX_PHRASES && g.every((p) => typeof p === 'string' && PHRASE.test(p))
  );
  return valid ? groups : null;
}

/** POST /api/suggestions { groups: [['protein folding', 'diffusion']] } answers { papers, complete } */
export function registerSuggestionRoute(app, ...guards) {
  const answer = createAnswers(CACHE_MS, CACHE_ENTRIES);
  app.post('/api/suggestions', ...guards, async (req, res) => {
    const groups = readGroups(req.body);
    if (!groups) return res.status(400).json({ error: 'Send up to four groups of search phrases.' });
    const found = await answer(JSON.stringify(groups), () => collect(groups));
    if (!found.papers.length && !found.complete) {
      return res.status(502).json({ error: 'Could not reach the paper archives.' });
    }
    return res.json(found);
  });
}
