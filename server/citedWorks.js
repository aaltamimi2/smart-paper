// Finds the works in a reference list: by the DOI or arXiv number in the entry, by the list that arXiv or the
// publisher keeps of the paper, or by asking Crossref for the entry as it is printed.
import { withoutVersion } from '../src/lib/paperView.ts';
import { doisIn, doisOf } from '../src/lib/published.ts';
import { fetchArxivHtml } from './arxivSource.js';
import { getTwice, pauses, plainText } from './archives.js';
import { readCrossref } from './literature.js';
import { addAbstracts, askEurope, CROSSREF, CROSSREF_FIELDS, CROSSREF_GAP_MS, findCopies, findWork, groupsOf, inTime, lookUp, mergeWorks, searchWork, toWork } from './scholar.js';

const LIST_MS = 15_000;
/** For the records of a list that has numbers alone */
const RECORDS_MS = 25_000;
const DETAILS_MS = 20_000;
/** Characters of an entry that Crossref is asked for */
const LONGEST_ENTRY = 400;

const ARXIV_ID = /(?:arxiv(?:\.org\/(?:abs|pdf|html)\/|[\s.:]*)|abs\/)\s*((?:\d{4}\.\d{4,5}|[a-z]+(?:-[a-z]+)*(?:\.[a-z]{2})?\/\d{7}))(?:v\d+)?/i;

const wordsOf = (text) => new Set(text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

/** The work that a text names by a number: `doi:…`, `arxiv:…` or `pmid:…` */
export function workIdIn(text) {
  const arxiv = text.match(ARXIV_ID)?.[1].toLowerCase() ?? text.match(/10\.48550\/arxiv\.(\S+?)[.,;]?(?:\s|$)/i)?.[1];
  if (arxiv) return `arxiv:${withoutVersion(arxiv)}`;
  // A PDF breaks long lines after a slash or a hyphen
  const [doi] = doisIn(text.replace(/\b(10\.\d{4,9}\/)\s+(?=\S)/g, '$1'));
  const pmid = !doi && text.match(/\b(?:pubmed|pmid)[\s:]*(\d{5,8})\b/i)?.[1];
  return doi ? `doi:${doi}` : pmid ? `pmid:${pmid}` : undefined;
}

/** Whether a record is of the work that an entry names. Many entries have no title, only an author, a year and a page. */
export function fitsEntry(entry, { title = '', author = '', year, volume, page }) {
  const has = (word) => Boolean(word) && [...wordsOf(String(word))].every((w) => entry.has(w));
  const words = [...wordsOf(title)].filter((w) => w.length > 1);
  if (words.length >= 3 && words.filter((w) => entry.has(w)).length >= words.length * 0.85) return has(author) || has(year);
  return has(author) && has(year) && (page ? has(String(page).split(/[-–]/)[0]) : has(volume));
}

const ENTRY = /<li\b[^>]*\bltx_bibitem\b[^>]*>([\s\S]*?)<\/li>/gi;

/** The works in the reference list of a paper's page at arXiv, by the place of the entry that they are in */
export function matchArxivList(html, entries) {
  const listed = [...html.matchAll(ENTRY)].map(([, item]) => ({
    id: workIdIn([...item.matchAll(/href="([^"]+)"/g)].map((m) => decodeURIComponent(m[1])).join(' ')) ?? workIdIn(plainText(item)),
    words: wordsOf(plainText(item)),
  }));
  const isOf = (at, entry) => {
    const { words } = listed[at] ?? { words: new Set() };
    const shared = [...entry].filter((w) => words.has(w)).length;
    return shared >= Math.max(3, entry.size * 0.6);
  };
  return entries.map((entry, i) => {
    const at = isOf(i, entry) ? i : listed.findIndex((_, k) => isOf(k, entry));
    return listed[at]?.id;
  });
}

/** Publishers give one author, as "Marrink", "S. J. Marrink" or "Marrink, S. J." */
const surnameOf = (name = '') => (name.split(',')[0].match(/[\p{L}'’-]{3,}/gu) ?? [name]).at(-1);

/** The same for the list that a publisher gave to Crossref */
export function matchPublisherList(list, entries) {
  const known = list.flatMap((r) =>
    r.DOI ? [{ id: `doi:${String(r.DOI).toLowerCase()}`, title: r['article-title'] ?? r['volume-title'], author: surnameOf(r.author), year: r.year?.slice(0, 4), volume: r.volume, page: r['first-page'], text: r.unstructured }] : []
  );
  return entries.map(
    (entry) =>
      known.find((k) => {
        if (!k.text || k.author) return fitsEntry(entry, k);
        const words = [...wordsOf(k.text)];
        return words.length > 5 && words.filter((w) => entry.has(w)).length >= words.length * 0.8;
      })?.id
  );
}

/** The same by the archives' records of the works, for a list that has their numbers alone */
export function matchRecords(works, entries) {
  const known = works
    .map((work) => ({ id: idOf(work), words: [...wordsOf(work.title)].filter((w) => w.length > 1), author: [...wordsOf(surnameOf(work.authors))], year: String(work.year ?? '') }))
    .filter(({ id, words }) => id && words.length >= 3)
    // The title of one work can be the beginning of another's
    .sort((a, b) => b.words.length - a.words.length);
  return entries.map(
    (entry) =>
      known.find(({ words, author, year }) => {
        if (!entry.has(year) && !(author.length && author.every((w) => entry.has(w)))) return false;
        let misses = words.length * 0.15;
        return words.every((w) => entry.has(w) || --misses >= 0);
      })?.id
  );
}

/**
 * The works that a paper's entries name, as far as arXiv or its publisher tells: `ids` with gaps, and the records that
 * came along as `works`. `isComplete` is false when the list couldn't be read, and may be there after all.
 */
export async function identify(paper, texts) {
  const entries = texts.map(wordsOf);
  const own = texts.map(workIdIn);
  let works = new Map();
  if (own.every(Boolean)) return { ids: own, works, isComplete: true };
  const readList = async () => {
    if (paper.sourceType === 'arxiv') return { ids: matchArxivList((await fetchArxivHtml(withoutVersion(paper.sourceRef))).toString('utf8'), entries) };
    let [doi] = doisOf(paper);
    if (!doi) {
      const { work, isComplete } = await searchWork({ title: paper.title, authors: paper.authors });
      if (!work && !isComplete) return null;
      doi = work?.doi;
    }
    if (!doi) return { ids: [] };
    const { message } = await (await getTwice(`${CROSSREF}/${encodeURIComponent(doi)}`, 1500)).json();
    const list = message?.reference ?? [];
    // Many publishers leave the words out where they give the DOI
    const bare = list.filter((r) => r.DOI && !r.unstructured && !r['article-title'] && !r['volume-title'] && !r.author);
    return { ids: matchPublisherList(list, entries), bare: bare.map((r) => String(r.DOI).toLowerCase()) };
  };
  const listed = await inTime(readList(), LIST_MS).catch(() => null);
  let isComplete = listed !== null;
  let records = [];
  if (listed?.bare?.length) {
    const found = await inTime(lookUpIds(listed.bare.map((doi) => `doi:${doi}`)), RECORDS_MS).catch(() => null);
    isComplete = Boolean(found?.isComplete);
    works = found?.works ?? works;
    records = matchRecords([...new Set(works.values())], entries);
  }
  return { ids: own.map((id, i) => id ?? listed?.ids[i] ?? records[i]), works, isComplete };
}

export const idOf = ({ doi, arxiv }) => (doi ? `doi:${doi}` : arxiv && `arxiv:${arxiv}`);

/**
 * The records of works by their ids, as a Map. `isComplete` is false when an archive didn't answer, and a work that is
 * missing may be there after all.
 */
export async function lookUpIds(ids) {
  const of = (kind) => [...new Set(ids)].flatMap((id) => (id.startsWith(`${kind}:`) ? [id.slice(kind.length + 1)] : []));
  const { papers, missed } = await lookUp({ dois: of('doi'), arxiv: of('arxiv'), epmc: of('pmid').map((id) => `MED/${id}`) });
  const works = new Map();
  for (const work of papers) {
    if (work.doi) works.set(`doi:${work.doi}`, work);
    if (work.arxiv) works.set(`arxiv:${withoutVersion(work.arxiv)}`, work);
    if (work.epmc?.startsWith('MED/')) works.set(`pmid:${work.epmc.slice(4)}`, work);
  }
  return { works, isComplete: !missed.length };
}

/** Papers whose reference lists one request brings. Each list can have hundreds of entries. */
const PER_LISTS = 20;
const LISTS_MS = 75_000;

/**
 * Which of these works cite which others of them, as pairs of DOIs, as far as their publishers gave their lists to
 * Crossref. Old papers often have none there.
 */
export async function citationsAmong(dois) {
  // A comma would end the DOI in the question
  const wanted = new Set(dois.map((d) => d.toLowerCase()).filter((d) => !d.includes(',')));
  const until = Date.now() + LISTS_MS;
  const pairs = new Map();
  let hasAnswered = false;
  for (const [i, group] of groupsOf([...wanted], PER_LISTS).entries()) {
    if (i) await pauses.wait(CROSSREF_GAP_MS);
    if (Date.now() >= until) break;
    const params = new URLSearchParams({ filter: group.map((d) => `doi:${d}`).join(','), rows: String(group.length), select: 'DOI,reference' });
    const read = getTwice(`${CROSSREF}?${params}`, 1500).then((response) => response.json());
    const answer = await inTime(read, until - Date.now()).catch(() => null);
    if (!answer) continue;
    hasAnswered = true;
    for (const { DOI, reference } of answer.message?.items ?? []) {
      const from = String(DOI).toLowerCase();
      for (const { DOI: cited } of reference ?? []) {
        const to = String(cited ?? '').toLowerCase();
        if (wanted.has(from) && wanted.has(to) && from !== to) pairs.set(`${from} ${to}`, [from, to]);
      }
    }
  }
  if (!hasAnswered && wanted.size) throw new Error('Crossref did not answer.');
  return [...pairs.values()];
}

const KINDS = ['journal-article', 'posted-content', 'proceedings-article', 'book', 'monograph', 'edited-book', 'book-chapter', 'reference-book'];

/** Papers of one author in one year that are looked through for the entry's title */
const PER_AUTHOR = 100;

/** The work in Europe PMC that has its title in the entry, among those of its author and year */
async function searchByAuthor(text, entry) {
  const surname = text.match(/\p{Lu}[\p{L}'’-]*\p{Ll}[\p{L}'’-]*/u)?.[0];
  const year = text.match(/(?<!\d)(?:19|20)\d\d(?!\d)/)?.[0];
  if (!surname || !year) return null;
  const works = await askEurope(`AUTH:"${surname.replace(/["\\]/g, '')}" AND PUB_YEAR:${year}`, { max: PER_AUTHOR });
  return works.find((w) => fitsEntry(entry, { title: w.title, year })) ?? null;
}

/** The work that an entry names by its author, title or page, or null when the archives have nothing that fits */
export async function searchEntry(text) {
  const entry = wordsOf(text);
  // Crossref has more, but is slower and lets nobody ask often
  const known = await searchByAuthor(text, entry).catch(() => null);
  if (known) return known;
  const params = new URLSearchParams({
    'query.bibliographic': text.slice(0, LONGEST_ENTRY),
    filter: KINDS.map((k) => `type:${k}`).join(','),
    rows: '4',
    select: `${CROSSREF_FIELDS},volume,page,article-number`,
  });
  const { message } = await (await getTwice(`${CROSSREF}?${params}`, 1500)).json();
  const item = (message?.items ?? []).find((r) =>
    fitsEntry(entry, {
      title: [r.title].flat()[0],
      author: r.author?.[0]?.family ?? r.author?.[0]?.name,
      year: r.issued?.['date-parts']?.[0]?.[0],
      volume: r.volume,
      page: r.page ?? r['article-number'],
    })
  );
  const [record] = item ? readCrossref({ message: { items: [item] } }) : [];
  return record ? toWork(record) : null;
}

/** A work with its abstract, a copy that can be opened, and for a preprint what became of it, as far as they come in time */
export async function withDetails(work) {
  const isPreprint = work.arxiv && !work.doi;
  const parts = [addAbstracts([work]).then(([w]) => w), findCopies([work]).then(([w]) => w), isPreprint ? findWork(work) : null];
  const [first, ...more] = await Promise.all(parts.map((p) => inTime(Promise.resolve(p), DETAILS_MS).catch(() => null)));
  const found = [first ?? work, ...more].filter(Boolean);
  const open = found.find((w) => w.open)?.open;
  return { ...mergeWorks(found)[0], ...(open && { open }) };
}
