// What every search of the open archives shares: polite requests, and one kind of record for all of them.
import { readPmcFiles } from './openPaper.js';

export const DAY_MS = 86_400_000;
const TIMEOUT_MS = 20_000;
const POPULAR_PAGES = 3;
/** Those of arXiv, which takes 1,920 characters, are never cut */
const MAX_ABSTRACT = 2000;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Tags inside a word or formula, which leave no space behind: Sr<sub>2</sub>Ru. Some archives escape them. */
const INLINE_TAG = /(?:<|&lt;)\/?(?:sub|sup|i|b|em|strong|jats:(?:sub|sup|italic|bold))(?:>|&gt;)/gi;

export function plainText(markup) {
  return String(markup ?? '')
    .replace(INLINE_TAG, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(amp|lt|gt|quot|apos|nbsp));/gi, (_all, dec, hex, name) =>
      name ? ENTITIES[name.toLowerCase()] : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))
    )
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Titles and abstracts from arXiv are written in TeX. Formulas stay as they are, since the page draws them,
 * and the marks for dashes, quotes and degrees around them become the characters they stand for.
 */
export function plainTex(markup) {
  return plainText(markup)
    .split(/(\$[^$]+\$)/)
    .map((part, i) => {
      if (i % 2) return /^\$\s*(\d*)\s*\^\s*\{?\s*\\circ\s*\}?\s*\$$/.test(part) ? part.replace(/[^\d]/g, '') + '°' : part;
      return part
        .replace(/\s*\^\s*\{?\s*\\?circ\b(?:\s*\})?/g, '°')
        .replace(/\\(?:emph|textbf|textit|textsc|texttt|text)\{([^{}]*)\}/g, '$1')
        .replace(/\{?\\(?:em|it|bf|sl|tt|sc|rm)(?![a-zA-Z])\s*([^{}]*)\}?/g, '$1')
        .replace(/\\([%&#_])/g, '$1')
        .replace(/``|''/g, (m) => (m === '``' ? '“' : '”'))
        .replace(/(?<=[^\s-])\s?---\s?(?=[^\s-])/g, '—')
        .replace(/(?<=[\p{L}\p{N})])--(?=[\p{L}\p{N}(])/gu, '–');
    })
    .join('');
}

/** Cut after a sentence, or between words where there is none, with a sign that there was more. */
export function shorten(text) {
  if (text.length <= MAX_ABSTRACT) return text;
  const start = text.slice(0, MAX_ABSTRACT);
  const sentences = start.match(/^.*[.!?](?=\s)/s)?.[0] ?? '';
  return sentences.length > MAX_ABSTRACT / 2 ? `${sentences} …` : `${start.replace(/\s+\S*$/, '')}…`;
}

/** An abstract without its own title, which some archives print in front of the first sentence */
export const abstractText = (text) => shorten(text.replace(/^(?:Abstract|ABSTRACT)(?:\s*[:.—–-]+\s*|\s+(?=[\p{Lu}\d“"($]))/u, ''));

/** The fields that Europe PMC gives in the same way for every search */
export const europeRecord = (r) => ({
  title: plainText(r.title).replace(/\.$/, ''),
  authors: plainText(r.authorString).replace(/\.$/, ''),
  abstract: abstractText(plainText(r.abstractText)),
  citations: Number(r.citedByCount) || 0,
});

export const day = (ms) => new Date(ms).toISOString().slice(0, 10);

/** The answer of a service, or null when it says that it has no such thing */
export async function ask(url, ms = TIMEOUT_MS) {
  const response = await fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'User-Agent': 'SmartPaperReader/1.0' } });
  if (response.ok) return response;
  await response.body?.cancel();
  if (response.status === 404) return null;
  throw new Error(`${new URL(url).hostname} answered ${response.status}`);
}

async function get(url) {
  const response = await ask(url);
  if (!response) throw new Error(`${new URL(url).hostname} answered 404`);
  return response;
}

/** The pause before a second try. Tests replace `wait`, so that they don't sit through it. */
export const pauses = { wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

/** A second try helps when an archive is busy for a moment; longer trouble must not hold up the page. */
export async function getTwice(url, pauseMs) {
  try {
    return await get(url);
  } catch {
    await pauses.wait(pauseMs);
    return get(url);
  }
}

/** Answers by key, each `{ papers, complete }`, kept for a while. One with a failed search in it isn't, so that it is tried again. */
export function createAnswers(keepMs, entries) {
  const kept = new Map();
  return async (key, collect) => {
    const entry = kept.get(key);
    if (entry && Date.now() - entry.at < keepMs) return entry.found;
    kept.delete(key);
    const found = await collect();
    if (found.complete) {
      kept.set(key, { at: Date.now(), found });
      if (kept.size > entries) kept.delete(kept.keys().next().value);
    }
    return found;
  };
}

/** Runs the searches side by side. One archive being down only leaves its papers out, and `names` tell which one it was. */
export async function gather(searches, names = []) {
  const settled = await Promise.allSettled(searches);
  const failures = settled.filter((s) => s.status === 'rejected');
  for (const f of failures) console.warn('A search of the archives failed:', f.reason?.message);
  return {
    papers: mergeByRef(settled.flatMap((s) => (s.status === 'fulfilled' ? s.value : []))),
    complete: failures.length === 0,
    missed: names.filter((_name, i) => settled[i].status === 'rejected'),
  };
}

/** The papers that have arrived after `ms`, or once the first ones arrive if that takes longer, but not after `limitMs`. */
export function gatherSoon(searches, ms, limitMs = Infinity) {
  return new Promise((resolve) => {
    const arrived = searches.map(() => []);
    let open = searches.length;
    let isLate = false;
    let isOver = false;
    const check = () => {
      if (open === 0 || isOver || (isLate && arrived.some((papers) => papers.length > 0))) {
        clearTimeout(timer);
        clearTimeout(limit);
        resolve(mergeByRef(arrived.flat()));
      }
    };
    const timer = setTimeout(() => {
      isLate = true;
      check();
    }, ms);
    const limit = Number.isFinite(limitMs)
      ? setTimeout(() => {
          isOver = true;
          check();
        }, limitMs)
      : undefined;
    searches.forEach((search, i) =>
      search
        .then(
          (papers) => {
            arrived[i] = papers;
          },
          (err) => console.warn('A search of the archives failed:', err?.message)
        )
        .then(() => {
          open -= 1;
          check();
        })
    );
  });
}

/** The same paper can come back from several searches; its vote count must survive */
function mergeByRef(papers) {
  const merged = new Map();
  for (const paper of papers) merged.set(paper.ref, { ...merged.get(paper.ref), ...paper });
  return [...merged.values()];
}

export function readArxivFeed(xml) {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap(([, entry]) => {
    const field = (name) => plainText(entry.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`))?.[1]);
    const ref = field('id').match(/arxiv\.org\/abs\/(.+?)(?:v\d+)?$/)?.[1];
    if (!ref || !field('title')) return [];
    return {
      ref,
      source: 'arxiv',
      title: plainTex(field('title')),
      authors: [...entry.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((m) => plainText(m[1])).join(', '),
      abstract: abstractText(plainTex(field('summary'))),
      publishedOn: field('published').slice(0, 10),
      venue: 'arXiv',
    };
  });
}

export async function searchArxiv(query, { days, max, sortBy }, now) {
  const since = day(now - days * DAY_MS).replaceAll('-', '');
  const until = day(now + DAY_MS).replaceAll('-', '');
  const params = new URLSearchParams({
    search_query: `(${query}) AND submittedDate:[${since}0000 TO ${until}0000]`,
    sortBy,
    max_results: String(max),
  });
  const response = await get(`https://export.arxiv.org/api/query?${params}`);
  return readArxivFeed(await response.text());
}

export function readDailyPapers(list) {
  return (Array.isArray(list) ? list : []).flatMap(({ paper }) => {
    if (!/^\d{4}\.\d{4,5}$/.test(paper?.id ?? '') || !paper.title) return [];
    return {
      ref: paper.id,
      source: 'arxiv',
      title: plainTex(paper.title),
      authors: (paper.authors ?? []).map((a) => plainText(a?.name)).filter(Boolean).join(', '),
      abstract: abstractText(plainTex(paper.summary)),
      publishedOn: String(paper.publishedAt ?? '').slice(0, 10),
      venue: 'arXiv',
      votes: Number(paper.upvotes) || 0,
    };
  });
}

/** Papers that Hugging Face readers are voting for now. Nearly all are about AI. */
export async function popularPapers(days, now) {
  const pages = await Promise.all(
    Array.from({ length: POPULAR_PAGES }, async (_, p) =>
      (await get(`https://huggingface.co/api/daily_papers?sort=trending&limit=100&p=${p}`)).json()
    )
  );
  const since = day(now - days * DAY_MS);
  // The list also brings back older papers that people have found again
  return pages.flatMap(readDailyPapers).filter((p) => p.publishedOn >= since);
}

/** Its gateway answers 503 for seconds at a time */
const EUROPE_RETRY_MS = 800;

/** `result` "lite" leaves out the abstracts, which the archive can take many seconds to send. */
export async function searchEuropePmc(query, { days, max, sort, result = 'core' }, now) {
  const params = new URLSearchParams({
    query: `(${query}) AND FIRST_PDATE:[${day(now - days * DAY_MS)} TO ${day(now)}]`,
    format: 'json',
    resultType: result,
    pageSize: String(max),
    ...(sort && { sort }),
  });
  const response = await getTwice(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`, EUROPE_RETRY_MS);
  return response.json();
}

/** Each paper beside its files in PubMed Central, for those that are there */
export async function withPmcFiles(papers) {
  return Promise.all(
    papers.map(async (paper) => ({ paper, files: paper.pmcid && (await readPmcFiles(paper.pmcid).catch(() => null)) }))
  );
}
