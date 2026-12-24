// The home page's articles: what is new and getting attention, and what is new on a topic.
// Everything is listed, also articles behind a paywall. Only the open ones can be added with one tap.
import {
  createTurns,
  DAY_MS,
  day,
  gather,
  gatherSoon,
  getTwice,
  plainText,
  popularPapers,
  searchArxiv,
  searchEuropePmc,
  shorten,
  withPmcFiles,
} from './archives.js';

/** Older answers than these are still shown at once, while newer articles are fetched */
const HOT_FRESH_MS = 2 * 3600_000;
const TOPIC_FRESH_MS = 6 * 3600_000;
/** After an archive was down, or when one never answers */
const INCOMPLETE_FRESH_MS = 5 * 60_000;
const KEPT_IN_MEMORY = 100;
/** With no kept answer, what the quick archives give in this time is shown first */
const FIRST_LOOK_MS = 2500;
/** Few articles match a narrow topic, so the reader hears after this long that nothing has come so far */
const TOPIC_FIRST_LOOK_MS = 5000;
const HOT_DAYS = 60;
const NEW_DAYS = 14;
const TOPIC_DAYS = 90;
const PER_TOPIC_SEARCH = 60;
/** With fewer articles than this that hold a topic's words side by side, ones that hold them apart count too */
const ENOUGH = 25;
const FIGURE_GAP_MS = 500;
const FIGURE_BYTES = 3 * 1024 * 1024;
const CACHE_FIGURES = 1000;

const FLAGSHIPS = ['0028-0836', '0036-8075']; // Nature, Science
/** JACS, ACS Central Science, ACS Nano, JCTC, JCIM, J. Phys. Chem. Lett., Nature Chemistry, Nature Materials, Angewandte, Chemical Science */
const CHEMISTRY = ['0002-7863', '2374-7943', '1936-0851', '1549-9618', '1549-9596', '1948-7185', '1755-4330', '1476-1122', '1433-7851', '2041-6520'];
/** Nature Communications, Science Advances, PNAS */
const BROAD = ['2041-1723', '2375-2548', '0027-8424'];
/** Chemical, soft-matter, computational and biological physics, and biomolecules */
const ARXIV_FIELDS = ['physics.chem-ph', 'cond-mat.soft', 'physics.comp-ph', 'physics.bio-ph', 'q-bio.BM'];
const CHEMRXIV_PREFIX = '10.26434';

const NOT_RESEARCH = new Set(['comment', 'editorial', 'news', 'letter', 'published erratum', 'retraction of publication', 'biography', 'interview']);
const NOTICE = /^(?:(?:author|publisher) )?(?:correction|erratum|corrigendum|retraction|expression of concern)\b/i;
const MIN_ABSTRACT = 200;

/* ------------------------------------------------------------- journals */

const SMALL_WORDS = new Set(['a', 'an', 'and', 'the', 'of', 'in', 'for', 'on', 'to']);

/** "Journal of chemical theory and computation" as the journal prints it, and "Science (New York, N.Y.)" as Science */
export function venueName(name) {
  return plainText(name)
    .replace(/\s*\(.*$|\s+:\s.*$/, '')
    .replace(/\. ([A-Z])$/, ' $1')
    .split(' ')
    .map((w, i) => ((i > 0 && SMALL_WORDS.has(w)) || /[A-Z]/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ');
}

/** Research articles only: no news, comments or corrections */
export function readArticles(data) {
  return (data?.resultList?.result ?? []).flatMap((r) => {
    const title = plainText(r.title).replace(/\.$/, '');
    const abstract = plainText(r.abstractText);
    const types = [r.pubTypeList?.pubType ?? []].flat().map((t) => String(t).toLowerCase());
    if (!title || !r.doi || abstract.length < MIN_ABSTRACT || NOTICE.test(title) || types.some((t) => NOT_RESEARCH.has(t))) return [];
    return {
      ref: String(r.doi).toLowerCase(),
      source: 'doi',
      pmcid: /^PMC\d+$/.test(r.pmcid ?? '') ? r.pmcid : undefined,
      title,
      authors: plainText(r.authorString).replace(/\.$/, ''),
      abstract: shorten(abstract),
      publishedOn: r.firstPublicationDate ?? '',
      venue: venueName(r.journalInfo?.journal?.title ?? r.bookOrReportDetails?.publisher ?? 'Journal article'),
      citations: Number(r.citedByCount) || 0,
    };
  });
}

/** Those whose PDF is in PubMed Central's public files can be opened here, and have a figure to show. */
async function markOpen(articles) {
  return (await withPmcFiles(articles)).map(({ paper: { pmcid, ...article }, files }) =>
    files?.pdf ? { ...article, ref: pmcid, source: 'pmc', doi: article.ref, figure: files.figure ?? undefined } : article
  );
}

async function journals(query, options, now) {
  return markOpen(readArticles(await searchEuropePmc(`${query} AND HAS_ABSTRACT:Y`, options, now)));
}

const inJournals = (issns) => `(${issns.map((i) => `ISSN:${i}`).join(' OR ')})`;

/* ------------------------------------------------------------- ChemRxiv */

/** ChemRxiv itself refuses servers, but registers every preprint, with its abstract, at Crossref. */
export function readChemrxiv(data) {
  return (data?.message?.items ?? []).flatMap((item) => {
    const title = plainText([item.title].flat()[0]);
    const abstract = plainText(item.abstract).replace(/^abstract\s+/i, '');
    const [y, m = 1, d = 1] = (item.posted ?? item.published ?? item.created)?.['date-parts']?.[0] ?? [];
    if (!title || !item.DOI || !y) return [];
    return {
      // Every version has its own DOI; without its version, a paper is listed once
      ref: String(item.DOI).toLowerCase().replace(/[-./]v\d+$/, ''),
      source: 'doi',
      doi: String(item.DOI).toLowerCase(),
      title,
      authors: (item.author ?? []).map((a) => a.name ?? [a.given, a.family].filter(Boolean).join(' ')).map(plainText).join(', '),
      abstract: shorten(abstract),
      publishedOn: [y, m, d].map((n) => String(n).padStart(2, '0')).join('-'),
      venue: 'ChemRxiv',
      citations: Number(item['is-referenced-by-count']) || 0,
    };
  });
}

/** Crossref takes one request a second, and answers 429 to more */
const inCrossrefTurn = createTurns(1500);
const CROSSREF_RETRY_MS = 5000;

async function searchChemrxiv({ words, days, max, sort }, now) {
  const params = new URLSearchParams({
    filter: `prefix:${CHEMRXIV_PREFIX},from-posted-date:${day(now - days * DAY_MS)}`,
    rows: String(max),
    sort,
    order: 'desc',
    ...(words && { 'query.bibliographic': words }),
  });
  const response = await inCrossrefTurn(() => getTwice(`https://api.crossref.org/works?${params}`, CROSSREF_RETRY_MS));
  return readChemrxiv(await response.json());
}

/* --------------------------------------------------------------- topics */

/** Short forms that papers spell out, and that mean something else elsewhere: MD is also a doctor. */
const SHORT_FORMS = {
  aimd: 'ab initio molecular dynamics',
  cg: 'coarse-grained',
  cgmd: 'coarse-grained molecular dynamics',
  cnn: 'convolutional neural network',
  dft: 'density functional theory',
  dl: 'deep learning',
  dpd: 'dissipative particle dynamics',
  fep: 'free energy perturbation',
  gnn: 'graph neural network',
  llm: 'large language model',
  llms: 'large language model',
  mc: 'Monte Carlo',
  md: 'molecular dynamics',
  ml: 'machine learning',
  mlip: 'machine learning interatomic potential',
  mlips: 'machine learning interatomic potential',
  mof: 'metal-organic framework',
  mofs: 'metal-organic framework',
  nlp: 'natural language processing',
  nmr: 'nuclear magnetic resonance',
  rl: 'reinforcement learning',
};
const FILLER = new Set(['a', 'an', 'and', 'the', 'of', 'in', 'for', 'on', 'with', 'to', 'by']);
const TOPIC = /^[\p{L}\p{N}][\p{L}\p{N} .+/'’-]{0,58}[\p{L}\p{N}+]$/u;

export function readTopic(body) {
  const topic = typeof body?.topic === 'string' ? body.topic.replace(/\s+/g, ' ').trim() : '';
  return TOPIC.test(topic) ? topic : null;
}

/** What a topic is searched as: "MD simulations" gives ['molecular dynamics', 'simulations'] */
export function topicTerms(topic) {
  const words = topic.toLowerCase().split(' ').map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}+]+$/gu, ''));
  const telling = words.filter((w) => w && !FILLER.has(w));
  return (telling.length ? telling : words.filter(Boolean)).map((w) => (Object.hasOwn(SHORT_FORMS, w) ? SHORT_FORMS[w] : w));
}

/** Singular and plural count as one, and so do "coarse-grained" and "coarse grained" */
const singular = (word) => (word.length > 3 && /[^su]s$/.test(word) ? word.slice(0, -1) : word);
const flat = (text) => ` ${(text.toLowerCase().match(/[\p{L}\p{N}+]+/gu) ?? []).map(singular).join(' ')} `;

/** Articles that hold the topic's words side by side, or all of its words when those are few. */
export function onTopic(articles, terms) {
  const texts = articles.map((a) => flat(`${a.title} . ${a.abstract}`));
  const parts = terms.map(flat);
  const phrase = flat(terms.join(' '));
  const close = articles.filter((_a, i) => texts[i].includes(phrase));
  return close.length >= ENOUGH ? close : articles.filter((_a, i) => parts.every((p) => texts[i].includes(p)));
}

/** ChemRxiv's list at Crossref takes 4 to 7 seconds, and the other archives about one, so a first look goes without it. */
async function gatherFor(firstLook, chemrxiv, quickSearches, limitMs) {
  if (!firstLook) return gather([searchChemrxiv(...chemrxiv), ...quickSearches()]);
  return { papers: await gatherSoon(quickSearches(), FIRST_LOOK_MS, limitMs), complete: false };
}

async function collectTopic(topic, firstLook) {
  const now = Date.now();
  const terms = topicTerms(topic);
  const forms = (t) => [...new Set([t, singular(t), `${singular(t)}s`])];
  const options = { days: TOPIC_DAYS, max: PER_TOPIC_SEARCH };
  const inEurope = terms.map((t) => `(${forms(t).map((f) => `TITLE_ABS:"${f}"`).join(' OR ')})`).join(' AND ');
  const inArxiv = terms.map((t) => `(ti:"${t}" OR abs:"${t}")`).join(' AND ');
  const found = await gatherFor(firstLook, [{ ...options, words: terms.join(' '), sort: 'relevance' }, now], () => [
    journals(inEurope, { ...options, sort: 'FIRST_PDATE_D desc' }, now),
    searchArxiv(inArxiv, { ...options, sortBy: 'submittedDate' }, now),
  ], TOPIC_FIRST_LOOK_MS);
  return { ...found, papers: onTopic(found.papers, terms), searchedAs: terms.join(' ') };
}

function collectHot(firstLook) {
  const now = Date.now();
  const cited = (query, max) => journals(query, { days: HOT_DAYS, max, sort: 'CITED desc' }, now);
  const newest = (query, max) => journals(query, { days: NEW_DAYS, max, sort: 'FIRST_PDATE_D desc' }, now);
  return gatherFor(firstLook, [{ days: NEW_DAYS, max: 50, sort: 'published' }, now], () => [
    cited(inJournals(FLAGSHIPS), 25),
    newest(inJournals(FLAGSHIPS), 60),
    cited(inJournals(CHEMISTRY), 25),
    newest(inJournals(CHEMISTRY), 60),
    cited(inJournals(BROAD), 25),
    cited('PUBLISHER:"bioRxiv"', 20),
    popularPapers(HOT_DAYS, now),
    searchArxiv(ARXIV_FIELDS.map((f) => `cat:${f}`).join(' OR '), { days: NEW_DAYS, max: 60, sortBy: 'submittedDate' }, now),
  ]);
}

/* -------------------------------------------------------------- figures */

/** The first real figure in the HTML that arXiv makes of a paper, as an address, or null. */
export function firstFigure(html, page) {
  for (const [tag] of html.matchAll(/<img\s[^>]*\bltx_graphics\b[^>]*>/g)) {
    const attribute = (name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? '';
    const [width, height] = [Number(attribute('width')), Number(attribute('height'))];
    const src = plainText(attribute('src'));
    // Small pictures are logos and symbols, and very long ones are banners
    if (width < 180 || height < 90 || width / height > 5 || !URL.canParse(src, page)) continue;
    const url = new URL(src, page);
    if (url.origin === 'https://arxiv.org' && url.pathname.startsWith('/html/')) return url.href;
  }
  return null;
}

async function findArxivFigure(id) {
  const page = `https://arxiv.org/html/${id}`;
  const response = await fetch(page, { signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'SmartPaperReader/1.0' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`arxiv.org answered ${response.status}`);
  const decoder = new TextDecoder();
  let html = '';
  // The first figure is near the top, so most of the page is never downloaded
  for await (const chunk of response.body ?? []) {
    html += decoder.decode(chunk, { stream: true });
    const figure = firstFigure(html, page);
    if (figure || html.length > FIGURE_BYTES) return figure;
  }
  return null;
}

/* -------------------------------------------------------- kept answers */

/** Set on an answer that newer articles should follow; asking again with `wait` gives those */
export const DUE_HEADER = 'X-Feed-Due';

/**
 * Keeps answers in this process: `{ at, complete, body }` by key, the body as JSON. On Cloudflare each
 * request can reach another process, so the Worker brings a store that they share (`req.answerStore`).
 */
function createMemoryStore(entries) {
  const kept = new Map();
  return {
    read: async (key) => kept.get(key) ?? null,
    write: async (key, answer) => {
      kept.delete(key);
      kept.set(key, answer);
      if (kept.size > entries) kept.delete(kept.keys().next().value);
    },
  };
}

/** While an archive is down, its articles from last time stay, unless they have become too old. */
function withEarlier(found, earlier, days) {
  const refs = new Set(found.papers.map((p) => p.ref));
  const since = day(Date.now() - days * DAY_MS);
  return { ...found, papers: [...found.papers, ...earlier.papers.filter((p) => !refs.has(p.ref) && p.publishedOn >= since)] };
}

/* --------------------------------------------------------------- routes */

/**
 * POST /api/feed/hot            answers { papers, complete }
 * POST /api/feed/topic { topic } answers { papers, complete, searchedAs }
 * Both answer at once with what is kept, or with a first look. When the header X-Feed-Due is on it, the
 * same request with { wait: true } answers with the newest articles from every archive. A first look at a
 * topic can be empty.
 * POST /api/feed/figure { ref }  answers { figure } for an arXiv paper
 */
export function registerFeedRoutes(app, ...guards) {
  const isWorkers =
    typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';
  const memory = createMemoryStore(KEPT_IN_MEMORY);

  const collectAndKeep = async (store, key, { days, collect }, kept) => {
    let found = await collect(false);
    if (!found.papers.length && !found.complete) throw new Error('No archive answered.');
    if (!found.complete && kept) found = withEarlier(found, JSON.parse(kept.body), days);
    const body = JSON.stringify(found);
    try {
      await store.write(key, { at: Date.now(), complete: found.complete, body });
    } catch (err) {
      console.warn('New articles could not be kept:', err?.message);
    }
    return body;
  };

  /** One collection per key at a time. A Worker can't share a promise between requests, so there each has its own. */
  const running = new Map();
  const newest = (store, key, feed, kept) => {
    if (running.has(key)) return running.get(key);
    const work = collectAndKeep(store, key, feed, kept);
    if (isWorkers) {
      // Finished also when the reader leaves the page, so that the next visit has it
      store.finish?.(work);
    } else {
      running.set(key, work);
      const done = () => running.delete(key);
      work.then(done, done);
    }
    return work;
  };

  const send = async (req, res, key, feed) => {
    const store = req.answerStore ?? memory;
    const wait = req.body?.wait === true;
    const reply = (body, due) => {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      if (due) res.setHeader(DUE_HEADER, '1');
      return res.send(body);
    };
    try {
      const kept = await store.read(key).catch((err) => {
        console.warn('Kept articles could not be read:', err?.message);
        return null;
      });
      const due = !kept || Date.now() - kept.at >= (kept.complete ? feed.freshMs : INCOMPLETE_FRESH_MS);
      if (kept && !(due && wait)) return reply(kept.body, due);
      if (!wait) {
        const first = await feed.collect(true);
        if (first.papers.length || feed.canBeEmpty) return reply(JSON.stringify(first), true);
      }
      return reply(await newest(store, key, feed, kept), false);
    } catch (err) {
      console.error('The feed failed:', err);
      return res.status(502).json({ error: 'Could not reach the paper archives.' });
    }
  };

  const hot = { days: HOT_DAYS, freshMs: HOT_FRESH_MS, collect: collectHot };
  app.post('/api/feed/hot', ...guards, (req, res) => send(req, res, 'hot', hot));

  app.post('/api/feed/topic', ...guards, (req, res) => {
    const topic = readTopic(req.body);
    if (!topic) return res.status(400).json({ error: 'A topic is 2 to 60 letters, numbers and spaces.' });
    const collect = (firstLook) => collectTopic(topic, firstLook);
    return send(req, res, `topic ${topic.toLowerCase()}`, { days: TOPIC_DAYS, freshMs: TOPIC_FRESH_MS, canBeEmpty: true, collect });
  });

  const figures = new Map();
  const inFigureTurn = createTurns(FIGURE_GAP_MS);
  app.post('/api/feed/figure', ...guards, async (req, res) => {
    const ref = String(req.body?.ref ?? '');
    if (!/^\d{4}\.\d{4,5}$/.test(ref)) return res.status(400).json({ error: 'Send an arXiv ID.' });
    if (isWorkers) {
      if (figures.has(ref)) return res.json({ figure: figures.get(ref) });
      try {
        const figure = await findArxivFigure(ref);
        figures.set(ref, figure);
        if (figures.size > CACHE_FIGURES) figures.delete(figures.keys().next().value);
        return res.json({ figure });
      } catch (err) {
        console.warn('A figure could not be found:', err?.message);
        return res.json({ figure: null });
      }
    }
    if (!figures.has(ref)) {
      figures.set(ref, inFigureTurn(() => findArxivFigure(ref)));
      if (figures.size > CACHE_FIGURES) figures.delete(figures.keys().next().value);
    }
    try {
      return res.json({ figure: await figures.get(ref) });
    } catch (err) {
      figures.delete(ref);
      console.warn('A figure could not be found:', err?.message);
      return res.json({ figure: null });
    }
  });
}
