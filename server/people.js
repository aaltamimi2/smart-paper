// Tells apart people who share a name: by their ORCID iD, their university or institute, and whom they write with.
import { getTwice, plainText, readArxivFeed, searchEuropePmc } from './archives.js';

const ORCID = /\b(\d{4}-\d{4}-\d{4}-\d{3}[\dX])\b/i;
const MOST_NAMES = 20;
const MOST_FOUND = 8;
const LOOKED_THROUGH = 100;
const ALL_DAYS = 100 * 365;

const wordsOf = (text) => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

export const readOrcid = (text) => String(text ?? '').match(ORCID)?.[1].toUpperCase();

/** "S. J." and "Siewert-Jan" are one given name, "Siewert" and "Simon" are not. */
function sameGiven(a, b) {
  const [one, other] = [wordsOf(a), wordsOf(b)];
  if (!one.length || !other.length) return false;
  return one.slice(0, other.length).every((word, i) => {
    const [short, long] = [word, other[i]].sort((x, y) => x.length - y.length);
    return short.length === 1 ? long.startsWith(short) : short === long;
  });
}

export const sameName = (a, b) => wordsOf(a.family).join(' ') === wordsOf(b.family).join(' ') && sameGiven(a.given, b.given);

/** The words of a place that tell it from others */
const EVERYWHERE = new Set('a and at the of for in de la di du der und university universite universitat universidad universita institute institut instituto institution college school faculty department dept division center centre laboratory laboratories research national state science sciences technology usa uk china'.split(' '));
/** Every town has an "Institute of Chemistry" */
const SUBJECTS = new Set('applied biochemical biochemistry biological biology biomedical cell chemical chemistry computational computer engineering inorganic life materials mathematics mechanical medical medicine molecular organic pharmaceutical pharmacy physical physics polymer polymers theoretical'.split(' '));
const tellingWords = (place) => wordsOf(place).filter((w) => !EVERYWHERE.has(w) && !/^\d/.test(w) && w.length > 1);
const isTelling = (words) => words.some((w) => !SUBJECTS.has(w));

export function samePlace(place, affiliation) {
  const telling = [...new Set(tellingWords(place))];
  const words = new Set(wordsOf(affiliation));
  return isTelling(telling) && telling.every((w) => words.has(w));
}

const KINDS = [/\buniv|\bETH\b|\bEPFL\b|\bMIT\b|\bCaltech\b|polytechni/i, /institut|academy|\bCNRS\b|\bCSIC\b|\bMax[- ]Planck\b/i, /college|hospital|laborator|\bInc\b|\bLtd\b|\bGmbH\b|\bLLC\b|\bCorp/i];

/** "Department of Chemistry, University of Musterstadt─Nord, Musterstadt, MU 53706" gives "University of Musterstadt-Nord" */
export function placeIn(affiliation) {
  const parts = plainText(affiliation)
    .replace(/[\u2010-\u2015\u2500]/g, '-')
    .split(/[,;]|\.\s/)
    .map((p) => p.replace(/\S+@\S+/g, '').replace(/\s*\d[\d\s-]*$/, '').replace(/^[^\p{L}]+/u, '').replace(/\s+-\s+/g, '-').trim());
  for (const kind of KINDS) {
    const part = parts.find((p) => kind.test(p) && p.length < 90 && isTelling(tellingWords(p)));
    if (part) return part;
  }
  return '';
}

/** One spelling of a co-author: the first given name and the family name */
const coauthorKey = ({ given, family }) => {
  const [first = ''] = wordsOf(given);
  return first.length > 1 ? `${first} ${wordsOf(family).join(' ')}` : '';
};

/** "Anna C. Van Muster" of an archive that keeps no family names apart, read with the family name that is looked for */
export function splitName(name, family) {
  const words = plainText(name).split(' ');
  const count = wordsOf(family).length || 1;
  const isFamily = (n) => wordsOf(words.slice(-n).join(' ')).join(' ') === wordsOf(family).join(' ');
  const size = [count, 1, 2, 3].find((n) => n < words.length && isFamily(n)) ?? 1;
  return { given: words.slice(0, -size).join(' '), family: words.slice(-size).join(' ') };
}

/** The people who wrote a paper, as `{ given, family, orcid, place }`, from each archive's record of it */
export const europeAuthors = (r) =>
  (r.authorList?.author ?? []).flatMap((a) =>
    a.lastName
      ? {
          given: plainText(a.firstName || a.initials),
          family: plainText(a.lastName),
          orcid: readOrcid(a.authorId?.value),
          place: plainText(a.authorAffiliationDetailsList?.authorAffiliation?.map((p) => p.affiliation).join('; ')),
        }
      : []
  );
export const crossrefAuthors = (item) =>
  (item.author ?? []).flatMap((a) =>
    a.family ? { given: plainText(a.given), family: plainText(a.family), orcid: readOrcid(a.ORCID), place: plainText((a.affiliation ?? []).map((p) => p.name).join('; ')) } : []
  );
export const arxivAuthors = (paper, family) => paper.authors.split(', ').map((name) => splitName(name, family));

const isKnownCompany = (person, authors) => {
  const others = authors.filter((a) => !sameName(a, person)).map(coauthorKey);
  const shared = others.filter((key) => key && person.with?.includes(key)).length;
  // One shared name is a coincidence in a long list, and says much in a short one
  return shared >= 2 || (shared === 1 && others.length <= 3);
};

/**
 * Whether a person is among a paper's authors. The same name is not enough when others have it too: then the ORCID iD,
 * the place, or the company has to be theirs.
 */
export function isBy(person, authors) {
  const named = authors.filter((a) => sameName(a, person));
  if (!named.length) return false;
  if (person.orcid && named.some((a) => a.orcid)) return named.some((a) => a.orcid === person.orcid);
  if (person.alone) return true;
  return named.some((a) => samePlace(person.place, a.place)) || isKnownCompany(person, authors);
}

/* ------------------------------------------------------------ searching */

/** Characters that archives read as commands */
export const cleanName = (text, most = 80) => String(text ?? '').replace(/[^\p{L}\p{M}\p{N}\s.'’-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, most);

/** What was typed: an ORCID iD, or a name with a place behind a comma. `or` is for "Marrink, Siewert", which is a name alone. */
export function readWanted(typed) {
  const orcid = readOrcid(typed);
  if (orcid) return { orcid };
  const [name, ...rest] = String(typed ?? '').split(',').map((part) => cleanName(part));
  const place = rest.filter(Boolean).join(' ');
  if (wordsOf(name).join('').length < 2) return null;
  const isTurned = place && wordsOf(name).length <= 2 && wordsOf(place).length === 1;
  return { name, ...(place && { place }), ...(isTurned && { or: { name: `${place} ${name}` } }) };
}

/** Whether what was typed fits a name: "A Van Muster", "Van Muster" and "Anna Van Muster" all fit Anna C. Van Muster */
export function fitsName(typed, { given, family }) {
  const own = [...wordsOf(given), ...wordsOf(family)];
  const familyWords = wordsOf(family);
  const asked = wordsOf(typed);
  const fits = (word) => own.some((w) => w === word || (word.length === 1 && w.startsWith(word)) || (w.length === 1 && word.startsWith(w)));
  return asked.every(fits) && asked.some((w) => familyWords.includes(w));
}

const mostOf = (list) => {
  const counts = new Map();
  for (const item of list) if (item) counts.set(item, (counts.get(item) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]).map(([item]) => item);
};

/** Puts the papers of one name into heaps, each of one person */
export function groupPeople(entries) {
  const heaps = [];
  // Those with an ORCID iD come first, since the others are recognised by what is known of them
  const sure = (e) => (e.author.orcid ? 0 : e.author.place ? 1 : 2);
  for (const entry of [...entries].sort((a, b) => sure(a) - sure(b))) {
    const { author } = entry;
    const isOf = (heap) => {
      if (!sameName(heap.entries[0].author, author)) return false;
      if (author.orcid) return heap.orcid === author.orcid;
      return heap.entries.some((e) => samePlace(placeIn(e.author.place), author.place)) || isKnownCompany({ ...author, with: [...heap.company] }, entry.authors);
    };
    let heap = heaps.find(isOf);
    if (!heap) heaps.push((heap = { orcid: author.orcid, entries: [], company: new Set() }));
    heap.entries.push(entry);
    for (const a of entry.authors) if (!sameName(a, author) && coauthorKey(a)) heap.company.add(coauthorKey(a));
  }
  return heaps;
}

/** One spelling of a whole name, also where an archive took a part of the family name for a given one */
const nameKey = ({ given, family }) => [...new Set([...wordsOf(given), ...wordsOf(family)])].filter((w) => w.length > 1).sort().join(' ');

/** The largest heap of a name with at least this share of its papers is the only person known by it */
const NEARLY_ALL = 0.85;

/**
 * Papers that show neither an ORCID iD nor a place, from a name that is nearly always the same person, are theirs too.
 * Such a heap is `alone`: its name is enough to know them by.
 */
export function joinLeftovers(heaps) {
  const byName = new Map();
  for (const heap of heaps) {
    const key = nameKey(heap.entries[0].author);
    byName.set(key, [...(byName.get(key) ?? []), heap]);
  }
  return [...byName.values()].flatMap((list) => {
    const [main, ...others] = [...list].sort((a, b) => b.entries.length - a.entries.length);
    const isOther = (heap) => heap.orcid || heap.entries.some((e) => placeIn(e.author.place) && !samePlace(placeIn(e.author.place), main.entries.map((m) => m.author.place).join(' ')));
    const all = list.reduce((sum, heap) => sum + heap.entries.length, 0);
    if (others.some(isOther) || main.entries.length < all * NEARLY_ALL) return list;
    // The spelling with most papers stays the first
    return { ...main, entries: list.length > 1 ? [main, ...others].flatMap((heap) => heap.entries) : main.entries, alone: true };
  });
}

/** "Anna C Van Muster" with the full stop that people write */
const withStops = (name) => name.replace(/(?<=^|\s)(\p{Lu})(?=\s|$)/gu, '$1.');

/** What the reader picks from, and what is kept of the one they follow */
function describe({ orcid, entries, alone }) {
  const newest = [...entries].sort((a, b) => b.publishedOn.localeCompare(a.publishedOn));
  const family = mostOf(entries.map((e) => e.author.family))[0];
  const givens = mostOf(entries.map((e) => withStops(e.author.given)));
  const given = givens.find((name) => wordsOf(name)[0]?.length > 1) ?? givens[0];
  const company = mostOf(newest.flatMap((e) => e.authors.filter((a) => !sameName(a, { given, family })).map(coauthorKey)));
  const [latest] = newest;
  const place = mostOf(newest.slice(0, 20).map((e) => placeIn(e.author.place)))[0];
  return {
    person: { name: `${given} ${family}`, family, ...(orcid && { orcid }), ...(place && { place }), ...(alone && { alone }), with: company.slice(0, MOST_NAMES) },
    papers: entries.length,
    latest: { title: latest.title, venue: latest.venue, publishedOn: latest.publishedOn },
  };
}

async function europeEntries({ orcid, name, place }, now) {
  const query = orcid ? `AUTHORID:"${orcid}"` : `AUTH:"${name}"${place ? ` AND AFF:"${place}"` : ''}`;
  const data = await searchEuropePmc(query, { days: ALL_DAYS, max: LOOKED_THROUGH, sort: 'FIRST_PDATE_D desc' }, now);
  return (data?.resultList?.result ?? []).flatMap((r) => {
    const authors = europeAuthors(r);
    const author = authors.find((a) => (orcid ? a.orcid === orcid : fitsName(name, a) && (!place || samePlace(place, a.place))));
    const venue = plainText(r.journalInfo?.journal?.title ?? r.bookOrReportDetails?.publisher ?? '').replace(/\s*\(.*$/, '');
    return author ? { author, authors, title: plainText(r.title).replace(/\.$/, ''), venue, publishedOn: r.firstPublicationDate ?? '' } : [];
  });
}

/** The family name is the last word of what was typed, with the small words before it, as in "van der Berg" */
const familyIn = (name) => name.match(/(?:\s|^)((?:(?:van|von|de|der|den|del|della|di|da|dos|la|le|ter|ten|bin|al|el)\s+)*\S+)$/i)?.[1] ?? name;

async function arxivEntries(name) {
  const params = new URLSearchParams({ search_query: `au:"${name}"`, sortBy: 'submittedDate', max_results: String(LOOKED_THROUGH) });
  const found = readArxivFeed(await (await getTwice(`https://export.arxiv.org/api/query?${params}`, 3000)).text());
  return found.flatMap((paper) => {
    const authors = arxivAuthors(paper, familyIn(name));
    const author = authors.find((a) => fitsName(name, a));
    return author ? { author, authors, title: paper.title, venue: 'arXiv', publishedOn: paper.publishedOn } : [];
  });
}

/** People who fit what was typed, those with the most papers among the newest first */
export async function findPeople(typed, now = Date.now()) {
  const wanted = readWanted(typed);
  if (!wanted) return null;
  const searches = [europeEntries(wanted, now)];
  // arXiv knows no places, and none of its papers would show that they are from there
  if (wanted.name && !wanted.place) searches.push(arxivEntries(wanted.name));
  if (wanted.or) searches.push(europeEntries(wanted.or, now));
  const settled = await Promise.allSettled(searches);
  const answers = settled.flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []));
  for (const s of settled) if (s.status === 'rejected') console.warn('A search for people failed:', s.reason?.message);
  if (!answers.length) throw new Error('No archive answered.');
  const seen = new Set();
  const entries = answers.flat().filter((e) => {
    // A preprint and its journal version count once
    const key = `${wordsOf(e.title).join(' ')} ${coauthorKey(e.author)}`;
    return !seen.has(key) && seen.add(key);
  });
  // With a place or an ORCID iD nobody else was looked for, so the name may well have others
  const joined = joinLeftovers(groupPeople(entries));
  const heaps = wanted.place || wanted.orcid || answers.length < searches.length ? joined.map((heap) => ({ ...heap, alone: false })) : joined;
  const isInitials = ({ entries }) => entries.every((e) => !wordsOf(e.author.given).some((w) => w.length > 1));
  const named = heaps.filter((heap) => !isInitials(heap));
  const people = (named.length ? named : heaps).sort((a, b) => b.entries.length - a.entries.length).slice(0, MOST_FOUND).map(describe);
  return { people, more: heaps.length > MOST_FOUND, complete: answers.length === searches.length };
}
