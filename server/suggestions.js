// Collects recent open-access papers that might suit the reader. The browser ranks them, because
// only it knows the library. What leaves the server is a few search phrases, never the library.
import { locatePmcPdf } from './openPaper.js';

const DAY_MS = 86_400_000;
const TIMEOUT_MS = 20_000;
const CACHE_MS = 12 * 3600_000;
const CACHE_ENTRIES = 40;
const PER_ARXIV_SEARCH = 100;
/** Fewer, because each one's PDF is looked up */
const PER_JOURNAL_SEARCH = 40;
const POPULAR_PAGES = 3;
/** arXiv has no citation counts, so only the newest work is wanted; journals need time to be cited */
const ARXIV_DAYS = 60;
const JOURNAL_DAYS = 180;
/** arXiv asks programs to leave three seconds between requests */
const ARXIV_GAP_MS = 3000;
const MAX_ABSTRACT = 1200;

const MAX_GROUPS = 4;
const MAX_PHRASES = 5;
const PHRASE = /^[a-z0-9][a-z0-9 -]{1,58}[a-z0-9]$/;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function plainText(markup) {
  return String(markup ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(amp|lt|gt|quot|apos));/gi, (_all, dec, hex, name) =>
      name ? ENTITIES[name.toLowerCase()] : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))
    )
    .replace(/\s+/g, ' ')
    .trim();
}

const day = (ms) => new Date(ms).toISOString().slice(0, 10);

async function get(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'User-Agent': 'SmartPaperReader/1.0' },
  });
  if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
  return response;
}

export function readArxivFeed(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap(([, entry]) => {
    const field = (name) => plainText(entry.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`))?.[1]);
    const ref = field('id').match(/arxiv\.org\/abs\/(.+?)(?:v\d+)?$/)?.[1];
    if (!ref || !field('title')) return [];
    return {
      ref,
      source: 'arxiv',
      title: field('title'),
      authors: [...entry.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((m) => plainText(m[1])).join(', '),
      abstract: field('summary').slice(0, MAX_ABSTRACT),
      publishedOn: field('published').slice(0, 10),
      venue: 'arXiv',
    };
  });
}

let arxivTurn = Promise.resolve();

/** One request at a time, however many searches are waiting */
function searchArxiv(phrases, now) {
  const words = phrases.flatMap((p) => [`ti:"${p}"`, `abs:"${p}"`]).join(' OR ');
  const since = day(now - ARXIV_DAYS * DAY_MS).replaceAll('-', '');
  const until = day(now + DAY_MS).replaceAll('-', '');
  const params = new URLSearchParams({
    search_query: `(${words}) AND submittedDate:[${since}0000 TO ${until}0000]`,
    sortBy: 'relevance',
    max_results: String(PER_ARXIV_SEARCH),
  });
  const result = arxivTurn.then(async () => {
    const response = await get(`https://export.arxiv.org/api/query?${params}`);
    return readArxivFeed(await response.text());
  });
  const pause = () => new Promise((resolve) => setTimeout(resolve, ARXIV_GAP_MS));
  arxivTurn = result.then(pause, pause);
  return result;
}

export function readEuropePmc(data) {
  return (data?.resultList?.result ?? []).flatMap((r) => {
    if (!/^PMC\d+$/.test(r.pmcid ?? '') || !r.title) return [];
    return {
      ref: r.pmcid,
      source: 'pmc',
      title: plainText(r.title).replace(/\.$/, ''),
      authors: plainText(r.authorString).replace(/\.$/, ''),
      abstract: plainText(r.abstractText).slice(0, MAX_ABSTRACT),
      publishedOn: r.firstPublicationDate ?? '',
      venue: plainText(r.journalInfo?.journal?.title ?? r.bookOrReportDetails?.publisher ?? 'PubMed Central'),
      citations: Number(r.citedByCount) || 0,
    };
  });
}

/** Open-access journal articles, and preprints that PubMed Central holds in full */
async function searchJournals(phrases, now) {
  const words = phrases.map((p) => `TITLE_ABS:"${p}"`).join(' OR ');
  const params = new URLSearchParams({
    query: `(${words}) AND OPEN_ACCESS:Y AND IN_PMC:Y AND FIRST_PDATE:[${day(now - JOURNAL_DAYS * DAY_MS)} TO ${day(now)}]`,
    format: 'json',
    resultType: 'core',
    pageSize: String(PER_JOURNAL_SEARCH),
  });
  const response = await get(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`);
  const found = readEuropePmc(await response.json());
  // Only papers whose PDF really is there, so that one tap always opens them
  const opens = await Promise.all(found.map((p) => locatePmcPdf(p.ref).catch(() => null)));
  return found.filter((_p, i) => opens[i]);
}

export function readDailyPapers(list) {
  return (Array.isArray(list) ? list : []).flatMap(({ paper }) => {
    if (!/^\d{4}\.\d{4,5}$/.test(paper?.id ?? '') || !paper.title) return [];
    return {
      ref: paper.id,
      source: 'arxiv',
      title: plainText(paper.title),
      authors: (paper.authors ?? []).map((a) => plainText(a?.name)).filter(Boolean).join(', '),
      abstract: plainText(paper.summary).slice(0, MAX_ABSTRACT),
      publishedOn: String(paper.publishedAt ?? '').slice(0, 10),
      venue: 'arXiv',
      votes: Number(paper.upvotes) || 0,
    };
  });
}

/** Papers that Hugging Face readers are voting for now. Nearly all are about AI. */
async function popularPapers(now) {
  const pages = await Promise.all(
    Array.from({ length: POPULAR_PAGES }, async (_, p) =>
      (await get(`https://huggingface.co/api/daily_papers?sort=trending&limit=100&p=${p}`)).json()
    )
  );
  const since = day(now - ARXIV_DAYS * DAY_MS);
  // The list also brings back older papers that people have found again
  return pages.flatMap(readDailyPapers).filter((p) => p.publishedOn >= since);
}

/** The same paper can come back from several searches; its vote count must survive */
function mergeByRef(papers) {
  const merged = new Map();
  for (const paper of papers) merged.set(paper.ref, { ...merged.get(paper.ref), ...paper });
  return [...merged.values()];
}

async function collect(groups) {
  const now = Date.now();
  const searches = [popularPapers(now), ...groups.flatMap((g) => [searchArxiv(g, now), searchJournals(g, now)])];
  const settled = await Promise.allSettled(searches);
  const failures = settled.filter((s) => s.status === 'rejected');
  for (const f of failures) console.warn('A search for suggestions failed:', f.reason?.message);
  return {
    papers: mergeByRef(settled.flatMap((s) => (s.status === 'fulfilled' ? s.value : []))),
    complete: failures.length === 0,
  };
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
  const cache = new Map();
  app.post('/api/suggestions', ...guards, async (req, res) => {
    const groups = readGroups(req.body);
    if (!groups) return res.status(400).json({ error: 'Send up to four groups of search phrases.' });
    const key = JSON.stringify(groups);
    let entry = cache.get(key);
    if (!entry || Date.now() - entry.at > CACHE_MS) {
      entry = { at: Date.now(), found: collect(groups) };
      cache.set(key, entry);
      if (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value);
    }
    const found = await entry.found;
    // A search that failed is tried again next time
    if (!found.complete && cache.get(key) === entry) cache.delete(key);
    if (!found.papers.length && !found.complete) {
      return res.status(502).json({ error: 'Could not reach the paper archives.' });
    }
    return res.json(found);
  });
}
