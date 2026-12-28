// Finds the literature on a question: searches by ideas and their synonyms, follows references and citations, looks
// for copies that can be opened, and reads those. Europe PMC, arXiv and Crossref answer, all without a key.
import { isSameWork } from '../src/lib/research/sameWork.ts';
import { fetchArxivHtml } from './arxivSource.js';
import { getTwice, pauses, readArxivFeed, searchEuropePmc } from './archives.js';
import { fetchArticleXml, readCrossref, readEurope } from './literature.js';
import { locatePmcPdf } from './openPaper.js';

const ALL_DAYS = 200 * 365;
const EUROPE = 'https://www.ebi.ac.uk/europepmc/webservices/rest';
export const CROSSREF = 'https://api.crossref.org/works';
export const CROSSREF_FIELDS = 'DOI,title,author,issued,abstract,container-title,publisher,is-referenced-by-count';
/** An archive that takes longer than this is left out */
const LONGEST_MS = 25_000;
/** What one search takes from each archive */
const PER_SEARCH = 15;
const PER_ARXIV = 40;
const PER_CROSSREF = 10;

/** Crossref takes one request a second */
export const CROSSREF_GAP_MS = 1100;

/** Rejects when a promise takes longer than `ms` */
export function inTime(promise, ms) {
  let timer;
  const late = new Promise((_, refuse) => {
    timer = setTimeout(refuse, ms, new Error('It took too long.'));
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Gives what came back within the time, and the names of the archives that mostly failed or were too slow. */
async function within(searches, ms = LONGEST_MS) {
  const settled = await Promise.allSettled(searches.map(({ run }) => inTime(run, ms)));
  const papers = settled.flatMap((s, i) => {
    if (s.status === 'fulfilled') return s.value;
    console.warn(`${searches[i].name} failed in a literature search:`, s.reason?.message);
    return [];
  });
  const missed = [...new Set(searches.map((s) => s.name))].filter((name) => {
    const own = settled.filter((_s, i) => searches[i].name === name);
    return own.filter((s) => s.status === 'rejected').length > own.length / 2;
  });
  return { papers, missed };
}

/* ------------------------------------------------------------ records */

const ARXIV_DOI = /^10\.48550\/arxiv\.(.+)$/i;

/** One kind of record for all archives: `arxiv` can be opened, `pmcid` at least read by people, and
 * `epmc` is its place in Europe PMC */
export function toWork({ ref, fullText, pmcid, doi, epmc, title, authors, year, venue, abstract, citations }) {
  const fromDoi = doi?.match(ARXIV_DOI)?.[1];
  const arxiv = fromDoi ?? (fullText && !fullText.startsWith('PMC') ? fullText : undefined);
  return Object.fromEntries(
    Object.entries({
      title,
      authors,
      year,
      venue,
      abstract,
      citations,
      doi: fromDoi ? undefined : (doi ?? (/^10\./.test(ref) ? ref : undefined)),
      arxiv,
      pmcid,
      epmc,
    }).filter(([, value]) => value !== undefined && value !== '')
  );
}

/** Papers of Europe PMC, without their abstracts */
export const askEurope = async (query, options, now = Date.now()) =>
  readEurope(await searchEuropePmc(query, { days: ALL_DAYS, result: 'lite', ...options }, now)).map(toWork);

const arxivWorks = (xml) =>
  readArxivFeed(xml).map((p) =>
    toWork({
      ...p,
      fullText: p.ref,
      year: Number(p.publishedOn.slice(0, 4)) || undefined,
    })
  );

/** Puts records of one paper together. The journal's version names it, and each brings what the others lack. */
export function mergeWorks(works) {
  const merged = [];
  const byId = new Map();
  const idsOf = (w) => [w.doi && `doi:${w.doi}`, w.arxiv && `arxiv:${w.arxiv}`, w.pmcid && `pmc:${w.pmcid}`, w.epmc && `epmc:${w.epmc}`].filter(Boolean);
  for (const work of works) {
    let known =
      idsOf(work)
        .map((id) => byId.get(id))
        .find(Boolean) ?? merged.find((m) => isSameWork(m, work));
    if (!known) merged.push((known = { ...work }));
    else {
      const isPublished = work.doi && !known.doi;
      const [first, second] = isPublished ? [work, known] : [known, work];
      const abstract = [known.abstract, work.abstract].sort((a, b) => (b?.length ?? 0) - (a?.length ?? 0))[0];
      const citations = Math.max(known.citations ?? 0, work.citations ?? 0);
      const links = [...new Set([...(known.links ?? []), ...(work.links ?? [])])];
      Object.assign(known, { ...second, ...first }, abstract && { abstract }, citations && { citations }, links.length && { links });
    }
    for (const id of idsOf(known)) byId.set(id, known);
  }
  return merged;
}

/* ---------------------------------------------------------- searching */

/** Characters that archives read as commands */
const cleanTerm = (term, most = 60) =>
  String(term ?? '')
    .replace(/[^\p{L}\p{N}\s.'’-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, most);
const cleanTitle = (title) => cleanTerm(title.replace(/\$[^$]*\$/g, ' '), 200);

/**
 * What a model wrote as searches, made safe to send. Each has `all`, a list of ideas, and each idea is a list of
 * synonyms: a paper must have one word of every idea.
 */
export function cleanSearches(value, most) {
  return (Array.isArray(value) ? value : [])
    .map((search) => ({
      about: cleanTerm(search?.about),
      all: (Array.isArray(search?.all) ? search.all : [])
        .map((idea) =>
          [
            ...new Set(
              [idea]
                .flat()
                .map((term) => cleanTerm(term))
                .filter((t) => t.length > 1)
            ),
          ].slice(0, 5)
        )
        .filter((idea) => idea.length)
        .slice(0, 4),
    }))
    .filter((search) => search.all.length)
    .slice(0, most);
}

const everyIdea = (all, one) => all.map((idea) => `(${idea.map(one).join(' OR ')})`).join(' AND ');

/** Searches all archives at once. `since` is a year. Gives `{ papers, missed }`, `missed` naming who didn't answer. */
export async function searchWorks(searches, { since, now = Date.now() } = {}) {
  const days = since ? Math.max(366, (new Date(now).getUTCFullYear() - since + 1) * 366) : ALL_DAYS;
  const europe = searches.flatMap(({ all }) => {
    const query = everyIdea(all, (t) => `TITLE_ABS:"${t}"`);
    // The newest, and what others built on most. The best matches come from the other two archives.
    return [undefined, 'CITED desc'].map((sort) => ({
      name: 'Europe PMC',
      run: askEurope(query, { days, max: PER_SEARCH, sort }, now),
    }));
  });
  const from = since ? ` AND submittedDate:[${since}01010000 TO 299912312359]` : '';
  const arxiv = {
    name: 'arXiv',
    run: queryArxiv({
      search_query: `(${searches.map(({ all }) => `(${everyIdea(all, (t) => `all:"${t}"`)})`).join(' OR ')})${from}`,
      sortBy: 'relevance',
      max_results: PER_ARXIV,
    }),
  };
  const crossref = searches.map(({ all }, i) => ({
    name: 'Crossref',
    run: pauses.wait(i * CROSSREF_GAP_MS).then(() => searchCrossref(all.map((idea) => idea[0]).join(' '), since)),
  }));
  const { papers, missed } = await within([...europe, arxiv, ...crossref]);
  return { papers: mergeWorks(papers), missed };
}

async function queryArxiv(params) {
  return arxivWorks(await (await getTwice(`https://export.arxiv.org/api/query?${new URLSearchParams(params)}`, 3000)).text());
}

async function searchCrossref(words, since) {
  const params = new URLSearchParams({
    'query.bibliographic': words,
    filter: `type:journal-article,type:posted-content,type:proceedings-article${since ? `,from-pub-date:${since}` : ''}`,
    rows: String(PER_CROSSREF),
    select: CROSSREF_FIELDS,
  });
  return readCrossref(await (await getTwice(`${CROSSREF}?${params}`, 1500)).json()).map(toWork);
}

const inEurope = (epmc) => `(EXT_ID:${epmc.split('/')[1]} AND SRC:${epmc.split('/')[0]})`;

/** What one request asks an archive for by number */
const PER_LOOK_UP = 40;
export const groupsOf = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** Crossref's records of papers by their DOI. It wants one question at a time, so a long list gives what came in time. */
async function askCrossref(dois) {
  const until = Date.now() + LONGEST_MS - 1000;
  const works = [];
  for (const [i, group] of groupsOf(dois, PER_LOOK_UP).entries()) {
    if (i) await pauses.wait(CROSSREF_GAP_MS);
    const params = new URLSearchParams({ filter: group.map((d) => `doi:${d}`).join(','), rows: String(group.length), select: CROSSREF_FIELDS });
    const response = await inTime(getTwice(`${CROSSREF}?${params}`, 1500), until - Date.now()).catch((err) => {
      if (!i) throw err;
    });
    if (!response) break;
    works.push(...readCrossref(await response.json()).map(toWork));
  }
  return works;
}

/** The records of papers known by their DOI, arXiv number or place in Europe PMC */
export async function lookUp({ dois = [], arxiv = [], epmc = [] }) {
  const europe = groupsOf([...dois.map((d) => `DOI:"${d}"`), ...epmc.map(inEurope)], PER_LOOK_UP).map((ids) => askEurope(ids.join(' OR '), { max: ids.length }));
  const rest = Promise.all(europe.map((run) => run.catch(() => []))).then((known) => {
    const have = new Set(known.flat().map((w) => w.doi));
    const missing = dois.filter((d) => !have.has(d) && !d.includes(','));
    return missing.length ? askCrossref(missing) : [];
  });
  const { papers, missed } = await within([
    ...europe.map((run) => ({ name: 'Europe PMC', run })),
    { name: 'Crossref', run: rest },
    ...(arxiv.length ? [{ name: 'arXiv', run: queryArxiv({ id_list: arxiv.join(','), max_results: arxiv.length }) }] : []),
  ]);
  return { papers: mergeWorks(papers), missed };
}

/** Its records with abstracts come slowly, so they are asked for a few at a time */
const PER_ABSTRACTS = 3;
const ABSTRACTS_MS = 20_000;

/** Adds the abstracts that are still missing, as far as an archive has them and sends them in time */
export async function addAbstracts(works) {
  const without = works.filter((w) => !w.abstract && w.epmc);
  const groups = Array.from({ length: Math.ceil(without.length / PER_ABSTRACTS) }, (_, i) => without.slice(i * PER_ABSTRACTS, (i + 1) * PER_ABSTRACTS));
  const { papers } = await within(
    groups.map((group) => ({
      name: 'Europe PMC',
      run: askEurope(group.map((w) => inEurope(w.epmc)).join(' OR '), {
        max: group.length,
        result: 'core',
      }),
    })),
    ABSTRACTS_MS
  );
  const abstracts = new Map(papers.map((w) => [w.epmc, w.abstract]));
  return works.map((w) => (w.abstract || !abstracts.get(w.epmc) ? w : { ...w, abstract: abstracts.get(w.epmc) }));
}

/** The archives' record of a paper that is known by its title, or null */
export const findWork = async (paper) => (await searchWork(paper)).work;

/** The same, and whether every archive answered. One that didn't may have it. */
export async function searchWork(paper) {
  const title = cleanTitle(paper.title);
  const known = paper.arxiv ? [toWork({ ...paper, ref: paper.arxiv, fullText: paper.arxiv })] : [];
  if (title.split(' ').length < 3) return { work: known[0] ?? null, isComplete: true };
  const { papers, missed } = await within([
    { name: 'Europe PMC', run: askEurope(`TITLE:"${title}"`, { max: 5 }) },
    { name: 'Crossref', run: searchCrossref(title) },
  ]);
  return { work: mergeWorks([...known, ...papers.filter((w) => isSameWork(w, paper))])[0] ?? null, isComplete: !missed.length };
}

/* ------------------------------------------- references and citations */

/** The arXiv numbers in the reference list of a paper's page at arXiv */
export function readArxivReferences(html) {
  const list = html.slice(Math.max(0, html.search(/<section[^>]*class="[^"]*ltx_bibliography/)));
  if (!list.includes('ltx_bibliography')) return [];
  const ids = [...list.matchAll(/(?:arxiv\.org\/(?:abs|pdf)\/|arxiv[:.\s]\s*)(\d{4}\.\d{4,5})/gi)].map((m) => m[1]);
  return [...new Set(ids)];
}

const MOST_CITING = 100;
/** Of a reference without a title */
const UNKNOWN_CLOSENESS = 0.4;
const NEIGHBOURS_MS = 15_000;

/** What one paper cites and what cites it, as ids. Those that nobody knows are left out. */
async function neighboursOf(seed) {
  const [source, id] = seed.epmc?.split('/') ?? [];
  const [listed, citing, cited] = await Promise.all(
    [
      seed.doi ? getTwice(`${CROSSREF}/${encodeURIComponent(seed.doi)}`, 1500).then((r) => r.json()) : null,
      source ? getTwice(`${EUROPE}/${source}/${id}/citations?format=json&pageSize=${MOST_CITING}`, 800).then((r) => r.json()) : null,
      seed.arxiv ? fetchArxivHtml(seed.arxiv).then((page) => readArxivReferences(page.toString('utf8'))) : null,
    ].map((asked) => inTime(asked, NEIGHBOURS_MS).catch(() => null))
  );
  return {
    // Publishers name some references by title too, and some by the DOI alone
    dois: new Map((listed?.message?.reference ?? []).flatMap((r) => (r.DOI ? [[String(r.DOI).toLowerCase(), r['article-title'] ?? '']] : []))),
    arxiv: cited ?? [],
    citing: (citing?.citationList?.citation ?? []).map((c) => ({
      epmc: `${c.source}/${c.id}`,
      title: String(c.title ?? ''),
      citations: Number(c.citedByCount) || 0,
      year: Number(c.pubYear) || 0,
    })),
  };
}

/**
 * Follows the best papers so far, one step back and one forward. Those come first that several of them are tied to, or
 * whose title is near the question, from 0 to 2 by `closeness`. Each paper has
 * `links`: the numbers of the seeds it is tied to.
 */
export async function followWorks(seeds, { most, closeness }) {
  const around = [];
  // Crossref takes one request a second
  await Promise.all(
    seeds.map(async (seed, i) => {
      await pauses.wait(i * CROSSREF_GAP_MS);
      around[i] = await neighboursOf(seed);
    })
  );
  const cited = new Map();
  const titles = new Map();
  const note = (key, seed) => cited.set(key, [...new Set([...(cited.get(key) ?? []), seed])]);
  around.forEach((a, i) => {
    a.dois.forEach((title, doi) => {
      note(`doi:${doi}`, i);
      if (title) titles.set(`doi:${doi}`, title);
    });
    a.arxiv.forEach((id) => note(`arxiv:${id}`, i));
  });
  const citing = new Map();
  around.forEach((a, i) =>
    a.citing.forEach((c) => {
      const known = citing.get(c.epmc);
      if (known) known.links.push(i);
      else citing.set(c.epmc, { ...c, links: [i] });
    })
  );
  const worthOf = (key, links) => (titles.has(key) ? closeness(titles.get(key)) : UNKNOWN_CLOSENESS) + (links.length - 1) / 2;
  // Long lists of references would push the citing papers out, and the other way round
  const back = [...cited]
    .map(([key, links]) => ({ key, worth: worthOf(key, links) }))
    .sort((a, b) => b.worth - a.worth)
    .slice(0, Math.ceil(most * 0.6));
  const forward = [...citing.values()]
    .map((c) => ({
      ...c,
      worth: closeness(c.title) + c.links.length - 1 + Math.log10(1 + c.citations) / 4,
    }))
    .sort((a, b) => b.worth - a.worth)
    .slice(0, most - back.length);
  const ids = (kind) => back.flatMap(({ key }) => (key.startsWith(`${kind}:`) ? key.slice(kind.length + 1) : []));
  const wanted = {
    dois: ids('doi'),
    arxiv: ids('arxiv'),
    epmc: forward.map((c) => c.epmc),
  };
  if (!wanted.dois.length && !wanted.arxiv.length && !wanted.epmc.length) return { papers: [], missed: [] };
  const { papers, missed } = await lookUp(wanted);
  const linksOf = (w) => [...new Set([...(cited.get(`doi:${w.doi}`) ?? []), ...(cited.get(`arxiv:${w.arxiv}`) ?? []), ...(citing.get(w.epmc)?.links ?? [])])];
  return { papers: papers.map((w) => ({ ...w, links: linksOf(w) })), missed };
}

/* ------------------------------------------------- copies to open */

/**
 * Finds for each paper what the app can open: the arXiv preprint, or the PDF at PubMed Central. `open` is its
 * reference then, and missing for a paper that only its publisher has.
 */
export async function findCopies(works) {
  const closed = works.filter((w) => !w.arxiv);
  const unknown = closed.filter((w) => w.doi && !w.pmcid).map((w) => w.doi);
  const titles = closed.map((w) => cleanTitle(w.title).replace(/['’.]/g, ' ')).filter((t) => t.split(' ').length >= 3);
  const [filed, preprints] = await Promise.all([
    unknown.length
      ? within([
          {
            name: 'Europe PMC',
            run: askEurope(unknown.map((d) => `DOI:"${d}"`).join(' OR '), {
              max: unknown.length,
            }),
          },
        ])
      : { papers: [] },
    titles.length
      ? within([
          {
            name: 'arXiv',
            run: queryArxiv({
              search_query: titles.map((t) => `ti:"${t}"`).join(' OR '),
              max_results: titles.length * 2,
            }),
          },
        ])
      : { papers: [] },
  ]);
  return Promise.all(
    works.map(async (work) => {
      const pmcid = work.pmcid ?? filed.papers.find((p) => p.doi && p.doi === work.doi)?.pmcid;
      const arxiv = work.arxiv ?? preprints.papers.find((p) => isSameWork(p, work))?.arxiv;
      const known = {
        ...work,
        ...(pmcid && { pmcid }),
        ...(arxiv && { arxiv }),
      };
      if (arxiv) return { ...known, open: arxiv };
      // Not every article there has a PDF
      const pdf = pmcid && (await locatePmcPdf(pmcid).catch(() => null));
      return pdf ? { ...known, open: pmcid } : known;
    })
  );
}

/* ---------------------------------------------------------- reading */

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};
const text = (markup) =>
  markup
    .replace(/<(annotation|annotation-xml|script|style)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<math\b[^>]*\balttext="([^"]*)"[\s\S]*?<\/math>/gi, ' $$$1$$ ')
    .replace(/<\/?(?:sub|sup|i|b|em|strong|italic|bold|span|a|xref|cite)\b[^>]*>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(\w+));/gi, (all, dec, hex, name) =>
      name ? (ENTITIES[name.toLowerCase()] ?? all) : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))
    )
    .replace(/\s+/g, ' ')
    .trim();

/** The paragraphs of an article as arXiv (HTML) or PubMed Central (XML) publishes it, without its references.
 * They are kept: with a change here, the number in `foundTextKvKey` (cloudflare/store.js) goes up. */
export function paragraphsOf(markup) {
  const body = markup.replace(/<ref-list\b[\s\S]*?<\/ref-list>/gi, '').replace(/<section[^>]*class="[^"]*ltx_bibliography[\s\S]*?<\/section>/gi, '');
  return [...body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => text(m[1])).filter((p) => p.length > 80);
}

/** The paragraphs of a paper that can be opened. Empty when its text can't be had. */
export async function readWork(ref) {
  try {
    const page = ref.startsWith('PMC') ? await (await fetchArticleXml(ref)).text() : (await fetchArxivHtml(ref)).toString('utf8');
    return paragraphsOf(page);
  } catch {
    return [];
  }
}
