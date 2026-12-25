// What every search of the open archives shares: polite requests, and one kind of record for all of them.
import { readPmcFiles } from './openPaper.js';

export const DAY_MS = 86_400_000;
const TIMEOUT_MS = 20_000;
/** arXiv asks programs to leave three seconds between requests */
const ARXIV_GAP_MS = 3000;
const POPULAR_PAGES = 3;
export const MAX_ABSTRACT = 1200;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** Tags inside a word or formula, which leave no space behind: Sr<sub>2</sub>Ru. Some archives escape them. */
const INLINE_TAG = /(?:<|&lt;)\/?(?:sub|sup|i|b|em|strong|jats:(?:sub|sup|italic|bold))(?:>|&gt;)/gi;

export function plainText(markup) {
  return String(markup ?? '')
    .replace(INLINE_TAG, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(?:#(\d{1,6})|#x([0-9a-f]{1,5})|(amp|lt|gt|quot|apos));/gi, (_all, dec, hex, name) =>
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

/** Cut between words, with a sign that there was more. */
export function shorten(text, length = MAX_ABSTRACT) {
  return text.length <= length ? text : `${text.slice(0, length).replace(/\s+\S*$/, '')}…`;
}

export const day = (ms) => new Date(ms).toISOString().slice(0, 10);

export async function get(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'User-Agent': 'SmartPaperReader/1.0' },
  });
  if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
  return response;
}

const IS_WORKERS =
  typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';

/** The pauses between requests. Tests replace `wait`, so that they don't sit through them. */
export const pauses = { wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

/** Runs tasks one at a time, with a pause after each, however many are waiting. */
export function createTurns(gapMs) {
  if (IS_WORKERS) return (task) => Promise.resolve().then(task);
  let last = Promise.resolve();
  return (task) => {
    const result = last.then(task);
    const pause = () => pauses.wait(gapMs);
    last = result.then(pause, pause);
    return result;
  };
}

/** A second try helps when an archive is busy for a moment; longer trouble must not hold up the page. */
export async function getTwice(url, pauseMs) {
  try {
    return await get(url);
  } catch {
    await pauses.wait(pauseMs);
    return get(url);
  }
}

/**
 * Answers by key, kept for a while. Each is `{ papers, complete }`. One with a failed search in it is
 * kept for `keepIncompleteMs` only, so that the search is tried again.
 */
export function createAnswers(keepMs, entries, keepIncompleteMs = 0) {
  const kept = new Map();
  if (IS_WORKERS) {
    return async (key, collect) => {
      const entry = kept.get(key);
      if (entry && Date.now() - entry.at < entry.keepMs) return entry.value;
      kept.delete(key);
      const found = await collect();
      const ttl = found.complete ? keepMs : keepIncompleteMs;
      if (ttl > 0) {
        kept.set(key, { at: Date.now(), keepMs: ttl, value: found });
        if (kept.size > entries) kept.delete(kept.keys().next().value);
      }
      return found;
    };
  }
  return async (key, collect) => {
    let entry = kept.get(key);
    if (!entry || Date.now() - entry.at >= entry.keepMs) {
      kept.delete(key);
      entry = { at: Date.now(), keepMs, found: collect() };
      kept.set(key, entry);
      if (kept.size > entries) kept.delete(kept.keys().next().value);
    }
    try {
      const found = await entry.found;
      if (!found.complete) entry.keepMs = keepIncompleteMs;
      return found;
    } catch (err) {
      entry.keepMs = 0;
      throw err;
    }
  };
}

/** Runs the searches side by side. One archive being down only leaves its papers out. */
export async function gather(searches) {
  const settled = await Promise.allSettled(searches);
  const failures = settled.filter((s) => s.status === 'rejected');
  for (const f of failures) console.warn('A search of the archives failed:', f.reason?.message);
  return {
    papers: mergeByRef(settled.flatMap((s) => (s.status === 'fulfilled' ? s.value : []))),
    complete: failures.length === 0,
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

/* ---------------------------------------------------------------- arXiv */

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
      abstract: shorten(plainTex(field('summary'))),
      publishedOn: field('published').slice(0, 10),
      venue: 'arXiv',
    };
  });
}

export const inArxivTurn = createTurns(ARXIV_GAP_MS);

export function searchArxiv(query, { days, max, sortBy }, now) {
  const since = day(now - days * DAY_MS).replaceAll('-', '');
  const until = day(now + DAY_MS).replaceAll('-', '');
  const params = new URLSearchParams({
    search_query: `(${query}) AND submittedDate:[${since}0000 TO ${until}0000]`,
    sortBy,
    max_results: String(max),
  });
  return inArxivTurn(async () => {
    const response = await get(`https://export.arxiv.org/api/query?${params}`);
    return readArxivFeed(await response.text());
  });
}

/* --------------------------------------------------------- Hugging Face */

export function readDailyPapers(list) {
  return (Array.isArray(list) ? list : []).flatMap(({ paper }) => {
    if (!/^\d{4}\.\d{4,5}$/.test(paper?.id ?? '') || !paper.title) return [];
    return {
      ref: paper.id,
      source: 'arxiv',
      title: plainTex(paper.title),
      authors: (paper.authors ?? []).map((a) => plainText(a?.name)).filter(Boolean).join(', '),
      abstract: shorten(plainTex(paper.summary)),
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

/* ----------------------------------------------------------- Europe PMC */

/** Its gateway answers 503 for seconds at a time */
const EUROPE_RETRY_MS = 800;
const inEuropeTurn = createTurns(0);

/** `result` "lite" leaves out the abstracts, which the archive can take many seconds to send. */
export async function searchEuropePmc(query, { days, max, sort, result = 'core' }, now) {
  const params = new URLSearchParams({
    query: `(${query}) AND FIRST_PDATE:[${day(now - days * DAY_MS)} TO ${day(now)}]`,
    format: 'json',
    resultType: result,
    pageSize: String(max),
    ...(sort && { sort }),
  });
  const response = await inEuropeTurn(() =>
    getTwice(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`, EUROPE_RETRY_MS)
  );
  return response.json();
}

/** Each paper beside its files in PubMed Central, for those that are there */
export async function withPmcFiles(papers) {
  return Promise.all(
    papers.map(async (paper) => ({ paper, files: paper.pmcid && (await readPmcFiles(paper.pmcid).catch(() => null)) }))
  );
}
