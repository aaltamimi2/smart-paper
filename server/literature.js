// Finds papers of any age on a question, for checking a claim against other work.
import { createTurns, DAY_MS, gather, getTwice, plainText, searchArxiv, searchEuropePmc, shorten } from './archives.js';

const LONGEST_MS = 12_000;
const AFTER_FIRST_MS = 4_000;
const PER_ARCHIVE = 6;
const ALL_DAYS = 100 * 365;
const MAX_QUERY = 300;
const CROSSREF_RETRY_MS = 1500;
const FILLER = new Set('a an and are as at be by do does for from how in is it its of on or that the their this to versus vs was were what when which why with'.split(' '));
/** Words that mean something to an archive's search */
const OPERATOR = /\b(?:AND|OR|NOT|TO)\b/g;

/** The telling words of a question, without characters that archives read as commands */
export function queryWords(query) {
  const words = String(query ?? '')
    .slice(0, MAX_QUERY)
    .replace(OPERATOR, ' ')
    .match(/[\p{L}\p{N}]+(?:[-'’.][\p{L}\p{N}]+)*/gu);
  return [...new Set((words ?? []).filter((w) => !FILLER.has(w.toLowerCase())))].slice(0, 12);
}

const yearOf = (date) => Number(String(date ?? '').slice(0, 4)) || undefined;

export function readEurope(data) {
  return (data?.resultList?.result ?? []).flatMap((r) => {
    const title = plainText(r.title).replace(/\.$/, '');
    const pmcid = /^PMC\d+$/.test(r.pmcid ?? '') ? r.pmcid : undefined;
    const doi = r.doi ? String(r.doi).toLowerCase() : undefined;
    if (!title || !(doi || pmcid)) return [];
    return {
      ref: doi ?? pmcid,
      title,
      authors: plainText(r.authorString).replace(/\.$/, ''),
      year: yearOf(r.firstPublicationDate ?? r.pubYear),
      venue: plainText(r.journalInfo?.journal?.title ?? r.journalTitle ?? r.bookOrReportDetails?.publisher ?? 'Europe PMC'),
      abstract: shorten(plainText(r.abstractText)),
      citations: Number(r.citedByCount) || 0,
      doi,
      // Its place in the archive, for its citations
      ...(r.source && r.id ? { epmc: `${r.source}/${r.id}` } : {}),
      url: doi ? `https://doi.org/${doi}` : `https://europepmc.org/article/PMC/${pmcid}`,
      // Free to read there, though not always for programs
      ...(pmcid ? { pmcid } : {}),
      // Its whole text can be read
      ...(pmcid && r.isOpenAccess === 'Y' ? { fullText: pmcid } : {}),
    };
  });
}

export function readCrossref(data) {
  return (data?.message?.items ?? []).flatMap((item) => {
    const title = plainText([item.title].flat()[0]);
    if (!title || !item.DOI) return [];
    const doi = String(item.DOI).toLowerCase();
    return {
      ref: doi,
      title,
      authors: (item.author ?? []).map((a) => a.name ?? [a.given, a.family].filter(Boolean).join(' ')).map(plainText).join(', '),
      year: item.issued?.['date-parts']?.[0]?.[0] || undefined,
      venue: plainText([item['container-title']].flat()[0] ?? item.publisher ?? ''),
      abstract: shorten(plainText(item.abstract).replace(/^abstract\s+/i, '')),
      citations: Number(item['is-referenced-by-count']) || 0,
      doi,
      url: `https://doi.org/${doi}`,
    };
  });
}

/** Crossref takes one request a second, and answers 429 to more */
const inCrossrefTurn = createTurns(1100);

async function searchCrossref(words) {
  const params = new URLSearchParams({
    'query.bibliographic': words.join(' '),
    // Without supplements, figures and whole journals
    filter: 'type:journal-article,type:posted-content,type:proceedings-article',
    rows: String(PER_ARCHIVE),
    select: 'DOI,title,author,issued,abstract,container-title,publisher,is-referenced-by-count',
  });
  const response = await inCrossrefTurn(() => getTwice(`https://api.crossref.org/works?${params}`, CROSSREF_RETRY_MS));
  return readCrossref(await response.json());
}

async function searchPreprints(words, now) {
  const found = await searchArxiv(words.map((w) => `all:"${w}"`).join(' AND '), { days: ALL_DAYS, max: PER_ARCHIVE, sortBy: 'relevance' }, now);
  return found.map(({ ref, title, authors, abstract, publishedOn, venue }) => ({
    ref,
    title,
    authors,
    year: yearOf(publishedOn),
    venue,
    abstract,
    url: `https://arxiv.org/abs/${ref}`,
    fullText: ref,
  }));
}

/** One slow archive must not hold up the answer of the others: it gets a little longer than the first. */
function untilLate(searches) {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const late = Promise.race([wait(LONGEST_MS), Promise.any(searches).then(() => wait(AFTER_FIRST_MS), () => {})]);
  return searches.map((search) =>
    Promise.race([
      search,
      late.then(() => {
        throw new Error('It took too long.');
      }),
    ])
  );
}

/** Papers that hold the question's words, best first in each archive, taken from the archives in turn. */
export async function searchLiterature(query, now = Date.now()) {
  const words = queryWords(query);
  if (!words.length) return { papers: [], complete: true };
  const searches = [
    searchEuropePmc(words.join(' AND '), { days: Math.floor(now / DAY_MS) + 365 * 60, max: PER_ARCHIVE }, now)
      .then(readEurope)
      .then((list) => list.map((p, i) => ({ ...p, rank: i }))),
    searchPreprints(words, now).then((list) => list.map((p, i) => ({ ...p, rank: i + 0.3 }))),
    searchCrossref(words).then((list) => list.map((p, i) => ({ ...p, rank: i + 0.6 }))),
  ];
  const { papers, complete } = await gather(untilLate(searches));
  return { papers: papers.sort((a, b) => a.rank - b.rank).map(({ rank: _rank, ...paper }) => paper), complete };
}

/** The whole text of an open-access article in PubMed Central, as its archive's XML. */
export async function fetchArticleXml(pmcid) {
  return getTwice(`https://www.ebi.ac.uk/europepmc/webservices/rest/${pmcid}/fullTextXML`, 800);
}
