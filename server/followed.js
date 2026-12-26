// What is new in the journals and by the authors that a reader follows. Europe PMC answers in a second and has most
// abstracts. Crossref takes several, but has every journal, and papers on the day they come out.
import { json } from '../cloudflare/http.js';
import { abstractText, DAY_MS, day, getTwice, pauses, plainText, readArxivFeed, searchEuropePmc } from './archives.js';
import { CROSSREF_RETRY_MS, INCOMPLETE_FRESH_MS, markOpen, NOTICE, readArticles, TRY_AGAIN_MS, withEarlier } from './feed.js';
import { arxivAuthors, cleanName, crossrefAuthors, europeAuthors, findPeople, isBy, readOrcid } from './people.js';
import { findCopies } from './scholar.js';

/** Older answers are still shown at once, while newer articles are fetched */
const FRESH_MS = 4 * 3600_000;
const JOURNAL_DAYS = 30;
/** Nobody writes a paper a week, so theirs stay for longer */
const AUTHOR_DAYS = 365;
/** JACS has twenty a day */
const PER_JOURNAL = 80;
const PER_AUTHOR = 40;
/** Hardly any journal takes longer than this at Europe PMC, and the page waits for the first look */
const FIRST_LOOK_MS = 5000;

/** What one request asks for. The page asks for more in several. */
const MOST_JOURNALS = 12;
const MOST_AUTHORS = 8;

/** Crossref takes one request a second */
const CROSSREF_GAP_MS = 1100;
const CROSSREF = 'https://api.crossref.org';
const CROSSREF_FIELDS = 'DOI,title,author,abstract,created,posted,published-online,container-title,publisher,is-referenced-by-count,ISSN,type';
const PER_CROSSREF = 8;
const CROSSREF_ROWS = 400;
/** Of a journal that Europe PMC lists well, Crossref only adds what came out in the last days */
const LISTED_WELL = 25;
const LAST_DAYS = 5;

/** Covers, contents and the news pages of Nature, which have authors too */
const NO_ARTICLE = /^(?:issue information|issue editorial|editorial|(?:inside |outside |front |back )+(?:inside |outside |front |back )?cover|cover (?:picture|feature|profile|image)|(?:front|back)?\s*matter|masthead|contents|table of contents|graphical abstract|in this issue|obituary|book review|correspondence on|reply to the correspondence)\b/i;
/** Preprints name only their publisher, which for SSRN is Elsevier */
const PREPRINTS = [
  [/^10\.26434\//, 'ChemRxiv'],
  [/^10\.(?:1101|64898)\/(?:20\d\d|\d{6})/, 'bioRxiv'],
  [/^10\.2139\//, 'SSRN'],
  [/^10\.21203\//, 'Research Square'],
];
const NEWS = /^10\.1038\/d\d/;

const dateOf = (parts) => (parts?.length === 3 ? parts.map((n) => String(n).padStart(2, '0')).join('-') : '');

/** Crossref's entry of an article or a preprint, or nothing for covers and corrections */
export function readCrossrefArticle(item) {
  const title = plainText([item.title].flat()[0]);
  const authors = (item.author ?? []).map((a) => plainText(a.name ?? [a.given, a.family].filter(Boolean).join(' '))).filter(Boolean);
  const doi = String(item.DOI ?? '').toLowerCase();
  if (!title || !doi || !authors.length || NOTICE.test(title) || NO_ARTICLE.test(title) || NEWS.test(doi)) return null;
  const isPreprint = item.type === 'posted-content';
  return {
    // Every version of a preprint has its own DOI; without its version it is listed once
    ref: isPreprint ? doi.replace(/[-./]v\d+$/, '') : doi,
    source: 'doi',
    doi,
    title,
    authors: authors.join(', '),
    abstract: abstractText(plainText(item.abstract)),
    // The date of the printed issue can be months away
    publishedOn: dateOf(item.posted?.['date-parts']?.[0]) || dateOf(item['published-online']?.['date-parts']?.[0]) || dateOf(item.created?.['date-parts']?.[0]),
    venue: PREPRINTS.find(([prefix]) => prefix.test(doi))?.[1] ?? (plainText([item['container-title']].flat()[0]) || plainText(item.publisher)),
    citations: Number(item['is-referenced-by-count']) || 0,
  };
}

/** The same article from both archives once, with what either of them lacks. Europe PMC's words for it come first. */
export function mergeArticles(europe, crossref) {
  const byDoi = new Map(europe.map((a) => [a.doi ?? a.ref, a]));
  for (const article of crossref) {
    const known = byDoi.get(article.ref);
    byDoi.set(article.ref, known ? { ...article, ...known, abstract: known.abstract || article.abstract } : article);
  }
  return [...byDoi.values()].sort((a, b) => b.publishedOn.localeCompare(a.publishedOn));
}

async function askCrossref(filter, more) {
  const params = new URLSearchParams({ filter, rows: String(CROSSREF_ROWS), select: CROSSREF_FIELDS, ...more });
  const { message } = await (await getTwice(`${CROSSREF}/works?${params}`, CROSSREF_RETRY_MS)).json();
  return message?.items ?? [];
}

/** Starts one request after the other, a second apart. Gives the settled answers. */
const inTurns = (jobs) => Promise.allSettled(jobs.map(async (job, i) => (await pauses.wait(i * CROSSREF_GAP_MS), job())));

const groupsOf = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/* ------------------------------------------------------------- journals */

const askEurope = async (query, days, max, now) => searchEuropePmc(`${query} AND HAS_ABSTRACT:Y`, { days, max, sort: 'FIRST_PDATE_D desc' }, now);

const journalInEurope = async ({ issn }, now) => markOpen(readArticles(await askEurope(`ISSN:${issn}`, JOURNAL_DAYS, PER_JOURNAL, now)));

/**
 * What of a journal is worth listing: where it gives its abstracts away, an entry without one is a comment or a cover.
 * Some publishers give none at all, and there the titles have to do.
 */
export function chooseEntries(articles) {
  const withAbstract = articles.filter((a) => a.abstract);
  return withAbstract.length >= articles.length * 0.2 ? withAbstract : articles;
}

/** Fills `found`, by ISSN, with what Crossref lists. Answers the ISSNs that it didn't answer for. */
async function addFromCrossref(journals, found, now) {
  const isWell = ({ issn }) => (found.get(issn)?.length ?? 0) >= LISTED_WELL;
  // Side by side with busy journals, the quiet ones would fall off the end of the list
  const groups = [
    ...groupsOf(journals.filter((j) => !isWell(j)), PER_CROSSREF).map((list) => ({ list, days: JOURNAL_DAYS })),
    ...groupsOf(journals.filter(isWell), PER_CROSSREF).map((list) => ({ list, days: LAST_DAYS })),
  ];
  const settled = await inTurns(
    groups.map(({ list, days }) => () =>
      askCrossref([...list.map((j) => `issn:${j.issn}`), 'type:journal-article', `from-created-date:${day(now - days * DAY_MS)}`].join(','), { sort: 'created', order: 'desc' })
    )
  );
  const silent = new Set();
  settled.forEach((s, i) => {
    if (s.status === 'rejected') console.warn('Crossref did not list journals:', s.reason?.message);
    for (const { issn } of groups[i].list) {
      if (s.status === 'rejected') silent.add(issn);
      else {
        const listed = s.value.filter((item) => item.ISSN?.includes(issn)).flatMap((item) => readCrossrefArticle(item) ?? []);
        const europe = found.get(issn) ?? [];
        // One journal has one name on the page
        const venue = europe[0]?.venue;
        found.set(issn, mergeArticles(europe, chooseEntries(listed).map((a) => (venue ? { ...a, venue } : a))));
      }
    }
  });
  return silent;
}

/** Answers `{ papers, missed }` for each journal */
export async function collectJournals(journals, now = Date.now()) {
  const found = new Map();
  const isDown = new Set();
  await Promise.all(
    journals.map(async (journal) => {
      try {
        found.set(journal.issn, await journalInEurope(journal, now));
      } catch (err) {
        console.warn('Europe PMC did not list a journal:', err?.message);
        isDown.add(journal.issn);
      }
    })
  );
  const silent = await addFromCrossref(journals, found, now);
  return journals.map(({ issn }) => ({
    papers: (found.get(issn) ?? []).slice(0, PER_JOURNAL),
    missed: [...(isDown.has(issn) ? ['Europe PMC'] : []), ...(silent.has(issn) ? ['Crossref'] : [])],
  }));
}

/* -------------------------------------------------------------- authors */

/** Without middle names, which many papers leave out */
const shortName = ({ given, family }) => `${given.replace(/\./g, ' ').trim().split(/\s+/).find((w, _, all) => w.length > 1 || all.length === 1) ?? given} ${family}`;
const quoted = (field, words) => `${field}:"${words}"`;

/** Papers of others with the same name are left out afterwards. Here it only has to be a list that is not too long. */
async function authorInEurope(author, now) {
  const byName = quoted('AUTH', shortName(author));
  const name = author.alone ? byName : author.place ? `(${byName} AND ${quoted('AFF', cleanName(author.place))})` : author.orcid ? '' : byName;
  const query = [author.orcid && quoted('AUTHORID', author.orcid), name].filter(Boolean).join(' OR ');
  const data = await askEurope(`(${query})`, AUTHOR_DAYS, PER_AUTHOR, now);
  const result = (data?.resultList?.result ?? []).filter((r) => isBy(author, europeAuthors(r)));
  return markOpen(readArticles({ resultList: { result } }));
}

/** Of this many co-authors one has to be there, where others have the name too */
const COMPANY = 10;
const PER_ARXIV = 200;

/** One request for everybody, since arXiv wants few */
async function authorsInArxiv(authors, now) {
  const asked = authors.filter((a) => a.alone || a.with.length);
  if (!asked.length) return new Map();
  const clause = ({ alone, with: company, ...author }) => {
    const byName = quoted('au', shortName(author));
    return alone ? byName : `(${byName} AND (${company.slice(0, COMPANY).map((n) => quoted('au', n)).join(' OR ')}))`;
  };
  const since = day(now - AUTHOR_DAYS * DAY_MS).replaceAll('-', '');
  const params = new URLSearchParams({
    search_query: `(${asked.map(clause).join(' OR ')}) AND submittedDate:[${since}0000 TO 299912312359]`,
    sortBy: 'submittedDate',
    max_results: String(PER_ARXIV),
  });
  const papers = readArxivFeed(await (await getTwice(`https://export.arxiv.org/api/query?${params}`, 3000)).text());
  return new Map(asked.map((author) => [author, papers.filter((p) => isBy(author, arxivAuthors(p, author.family)))]));
}

const PER_NAME = 60;

/** Those with an ORCID iD in one request, and one for each of the others */
async function authorsInCrossref(authors, now) {
  const since = `from-created-date:${day(now - AUTHOR_DAYS * DAY_MS)}`;
  const known = groupsOf(authors.filter((a) => a.orcid), PER_CROSSREF);
  const others = authors.filter((a) => !a.orcid);
  const settled = await inTurns([
    ...known.map((list) => () => askCrossref([...list.map((a) => `orcid:${a.orcid}`), since].join(','), { sort: 'created', order: 'desc' })),
    ...others.map((a) => () => askCrossref(since, { 'query.author': a.name, rows: String(PER_NAME) })),
  ]);
  const found = new Map();
  [...known, ...others.map((a) => [a])].forEach((list, i) => {
    const { status, value, reason } = settled[i];
    if (status === 'rejected') console.warn('Crossref did not list papers of an author:', reason?.message);
    else for (const author of list) found.set(author, value.filter((item) => isBy(author, crossrefAuthors(item))).flatMap((item) => readCrossrefArticle(item) ?? []));
  });
  return found;
}

/** Answers `{ papers, missed }` for each author */
export async function collectAuthors(authors, now = Date.now()) {
  const orNull = (name) => (err) => {
    console.warn(`${name} did not list papers of authors:`, err?.message);
    return null;
  };
  const [europe, arxiv, crossref] = await Promise.all([
    Promise.all(authors.map((a) => authorInEurope(a, now).catch(orNull('Europe PMC')))),
    authorsInArxiv(authors, now).catch(orNull('arXiv')),
    authorsInCrossref(authors, now),
  ]);
  return authors.map((author, i) => ({
    papers: [...mergeArticles(europe[i] ?? [], crossref.get(author) ?? []), ...(arxiv?.get(author) ?? [])]
      .sort((a, b) => b.publishedOn.localeCompare(a.publishedOn))
      .slice(0, PER_AUTHOR),
    missed: [...(europe[i] ? [] : ['Europe PMC']), ...(arxiv ? [] : ['arXiv']), ...(crossref.has(author) ? [] : ['Crossref'])],
  }));
}

/* ------------------------------------------------------------- answering */

const ISSN = /^\d{4}-\d{3}[\dX]$/;

const readJournals = (list) => (list.every((issn) => typeof issn === 'string' && ISSN.test(issn)) ? list.map((issn) => ({ issn })) : null);

/** An author as the page sends one, with nothing in it that an archive reads as a command */
export function readAuthor(value) {
  const name = cleanName(value?.name);
  const family = cleanName(value?.family);
  const given = name.endsWith(family) ? name.slice(0, -family.length).trim() : '';
  if (!given || !family) return null;
  const place = cleanName(value.place, 90);
  const company = Array.isArray(value.with) ? value.with.slice(0, 20).map((n) => cleanName(n, 60)).filter(Boolean) : [];
  return { name, given, family, orcid: readOrcid(value.orcid), place, alone: value.alone === true, with: company };
}
const readAuthors = (list) => {
  const authors = list.map(readAuthor);
  return authors.every(Boolean) ? authors : null;
};

async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

const KINDS = {
  journal: { days: JOURNAL_DAYS, first: journalInEurope, collect: collectJournals, keyOf: ({ issn }) => `journal ${issn}` },
  // Two readers can know the same person by different papers
  author: { days: AUTHOR_DAYS, first: authorInEurope, collect: collectAuthors, keyOf: async (author) => `author ${await digest(author)}` },
};

/** Gives null when it takes longer than `ms` or fails */
const soon = (promise, ms) => {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, ms, null);
  });
  return Promise.race([promise.catch(() => null), late]).finally(() => clearTimeout(timer));
};

/** `{ papers, complete, missed, due }` for each one, from what is kept or fetched as `wait` says */
async function answerFor(kind, list, wait, store) {
  const { days, first, collect, keyOf } = KINDS[kind];
  const now = Date.now();
  const keys = await Promise.all(list.map(keyOf));
  const kept = await Promise.all(
    keys.map((key) =>
      store.read(key).catch((err) => {
        console.warn('Kept articles could not be read:', err?.message);
        return null;
      })
    )
  );
  const isDue = (k) => !k || now - k.at >= (k.complete ? FRESH_MS : wait ? TRY_AGAIN_MS : INCOMPLETE_FRESH_MS);
  const answers = kept.map((k) => k && { ...JSON.parse(k.body), due: isDue(k) });
  if (!wait) {
    return Promise.all(answers.map(async (a, i) => a ?? { papers: (await soon(first(list[i], now), FIRST_LOOK_MS)) ?? [], complete: false, missed: [], due: true }));
  }
  const due = list.flatMap((_, i) => (isDue(kept[i]) ? [i] : []));
  if (!due.length) return answers;
  const found = await collect(due.map((i) => list[i]), now);
  await Promise.all(
    due.map(async (i, n) => {
      const complete = !found[n].missed.length;
      let answer = { ...found[n], complete };
      if (!complete && answers[i]) answer = withEarlier(answer, answers[i], days);
      answers[i] = { ...answer, due: false };
      // One that nobody answered for is asked again next time
      if (complete || answer.papers.length) {
        await store.write(keys[i], { at: now, complete, body: JSON.stringify(answer) }).catch((err) => console.warn('New articles could not be kept:', err?.message));
      }
    })
  );
  return answers;
}

const listOf = (value, most) => (value === undefined ? [] : Array.isArray(value) && value.length <= most ? value : null);

/** Journals by any word of their name, for those that the page doesn't list */
async function findJournals(words) {
  const params = new URLSearchParams({ query: words, rows: '20' });
  const { message } = await (await getTwice(`${CROSSREF}/journals?${params}`, 1500)).json();
  return (message?.items ?? []).flatMap((j) => {
    const issn = (j.ISSN ?? []).find((i) => ISSN.test(i));
    const name = plainText(j.title);
    // Some have not had an article for years
    return issn && name && (j.counts?.['current-dois'] ?? 1) > 0 ? [{ issn, name, publisher: plainText(j.publisher) }] : [];
  });
}

const failed = (what, err) => {
  console.error(`${what} failed:`, err);
  return json({ error: 'Could not reach the paper archives.' }, 502);
};

export const followedRoutes = {
  /**
   * { journals: ['1520-5126'], authors: [{ name, family, orcid, place, alone, with }], wait } answers the same two
   * lists, each entry `{ papers, complete, missed, due }`. Without `wait` it is what is kept or a first look, and where
   * `due` is true the same request with `wait` has newer articles.
   */
  'POST /api/feed/followed': async ({ store, body }) => {
    const journals = readJournals(listOf(body?.journals, MOST_JOURNALS) ?? [null]);
    const authors = readAuthors(listOf(body?.authors, MOST_AUTHORS) ?? [null]);
    if (!journals || !authors || journals.length + authors.length === 0) return json({ error: `Send up to ${MOST_JOURNALS} journals and ${MOST_AUTHORS} authors.` }, 400);
    const wait = body.wait === true;
    const work = Promise.all([answerFor('journal', journals, wait, store), answerFor('author', authors, wait, store)]);
    // Finished also when the reader leaves the page, so that the next visit has it
    if (wait) store.finish(work);
    try {
      const [byJournal, byAuthor] = await work;
      return json({ journals: byJournal, authors: byAuthor });
    } catch (err) {
      return failed('The feed of what is followed', err);
    }
  },

  /** { words } answers { journals: [{ issn, name, publisher }] } */
  'POST /api/feed/find-journals': async ({ body }) => {
    const words = cleanName(body?.words);
    if (words.length < 2) return json({ error: 'Send a part of the name.' }, 400);
    try {
      return json({ journals: await findJournals(words) });
    } catch (err) {
      return failed('A search for journals', err);
    }
  },

  /** { typed } answers { people: [{ person, papers, latest }], more, complete }, `person` being what followed asks for */
  'POST /api/feed/find-people': async ({ body }) => {
    try {
      const found = await findPeople(String(body?.typed ?? '').slice(0, 160));
      return found ? json(found) : json({ error: 'Send a name or an ORCID iD.' }, 400);
    } catch (err) {
      return failed('A search for people', err);
    }
  },

  /** { title, authors, doi } answers { open }, the arXiv or PubMed Central number of a free copy, or null */
  'POST /api/feed/copy': async ({ body }) => {
    const [title, authors, doi] = [body?.title, body?.authors, body?.doi].map((v) => (typeof v === 'string' ? v.slice(0, 2000) : ''));
    if (!title || !/^10\.\d{4,9}\/[^\s"<>]{1,200}$/.test(doi)) return json({ error: 'Send the title and the DOI.' }, 400);
    try {
      const [work] = await findCopies([{ title, authors, doi }]);
      return json({ open: work.open ?? null });
    } catch (err) {
      return failed('A search for a free copy', err);
    }
  },
};
