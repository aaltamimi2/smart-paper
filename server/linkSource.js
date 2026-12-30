// Fetches what a pasted link leads to, which the browser can't do itself (CORS): a PDF, a Word file, a text, or a web
// page with an article. A page about a paper gives the paper's PDF, and where a publisher refuses, a free copy of the
// same paper is looked for.
import { json } from '../cloudflare/http.js';
import { doisIn } from '../src/lib/published.ts';
import { getTwice } from './archives.js';
import { orRefusal, SourceError } from './openPaper.js';
import { CROSSREF, findCopies, inTime, lookUp } from './scholar.js';

/** Until an answer begins. Its body may take longer. */
const ANSWER_MS = 25_000;
const COPY_MS = 20_000;
const MAX_REDIRECTS = 8;
const MB = 1024 * 1024;
const MOST = { file: 100 * MB, page: 12 * MB, image: 12 * MB };
/** What is read before the kind of a file is told */
const HEAD_BYTES = 1024;
const AGENT = 'Mozilla/5.0 (compatible; SmartPaper/1.0; +https://github.com/aaltamimi2/smart-paper)';
const WORD = /officedocument\.wordprocessingml|application\/msword/i;

const BY_HAND = 'Open the link, save the page as a PDF, and add that file here.';

/* ----------------------------------------------------------- addresses */

/** Names that only mean something inside a network */
const INSIDE = /(?:^|\.)(?:localhost|local|localdomain|internal|intranet|lan|home|corp|home\.arpa|onion)$/i;

/** The address in a link, or an error that says why it is not fetched. Only public web sites are. */
export function publicAddress(text, base) {
  const url = URL.canParse(text, base) ? new URL(text, base) : null;
  if (!url || !/^https?:$/.test(url.protocol)) throw new SourceError(400, 'This is not a link to a web page or a file.');
  const { hostname, port, username, password } = url;
  // An address in numbers could be of a machine in some network. Browsers write them all as four numbers, or in brackets.
  const isNumbers = /^[\d.]+$/.test(hostname) || hostname.startsWith('[');
  if (isNumbers || !hostname.includes('.') || INSIDE.test(hostname.replace(/\.$/, '')) || username || password || port) {
    throw new SourceError(400, 'Only links to public web sites can be added.');
  }
  url.hash = '';
  return url;
}

/** Pages that show a file lead to the file itself */
export function fileBehind(url) {
  const { hostname, pathname, searchParams } = url;
  if (hostname === 'github.com' && /^\/[^/]+\/[^/]+\/blob\//.test(pathname)) return new URL(pathname.replace('/blob/', '/raw/'), url);
  const drive = hostname === 'drive.google.com' && (pathname.match(/^\/file\/d\/([\w-]+)/)?.[1] ?? searchParams.get('id'));
  if (drive) return new URL(`https://drive.google.com/uc?export=download&id=${drive}`);
  if (/(?:^|\.)dropbox\.com$/.test(hostname)) {
    const direct = new URL(url);
    direct.searchParams.set('dl', '1');
    return direct;
  }
  return url;
}

/* ------------------------------------------------------------- fetching */

/** Follows a link by hand, so that no step leads to a place that isn't public. `passed` gets every address on the way. */
async function follow(start, accept, passed = []) {
  let url = start;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    passed.push(url);
    const late = new AbortController();
    const timer = setTimeout(() => late.abort(new DOMException('Too late', 'TimeoutError')), ANSWER_MS);
    const response = await fetch(url.href, { redirect: 'manual', signal: late.signal, headers: { 'User-Agent': AGENT, Accept: accept, 'Accept-Language': 'en, *;q=0.5' } }).finally(() => clearTimeout(timer));
    const next = response.status >= 300 && response.status < 400 && response.headers.get('location');
    if (!next) return { response, url };
    await response.body?.cancel();
    url = publicAddress(next, url);
  }
  throw new SourceError(502, `This link leads in circles. ${BY_HAND}`);
}

const tooLarge = (most) => new SourceError(413, `This file is larger than ${most / MB} MB.`);

/** The beginning of an answer, and ways to have all of it, up to a size */
async function open(response, most) {
  const refuse = async () => {
    await response.body?.cancel();
    throw tooLarge(most);
  };
  if (Number(response.headers.get('content-length')) > most) await refuse();
  const reader = response.body?.getReader();
  const chunks = [];
  let size = 0;
  const next = async () => {
    const { done, value } = (await reader?.read()) ?? { done: true };
    if (done) return null;
    size += value.byteLength;
    if (size > most) {
      await reader.cancel();
      throw tooLarge(most);
    }
    return value;
  };
  while (size < HEAD_BYTES) {
    const chunk = await next();
    if (!chunk) break;
    chunks.push(chunk);
  }
  const head = Buffer.concat(chunks);
  return {
    head,
    async all() {
      for (let chunk = await next(); chunk; chunk = await next()) chunks.push(chunk);
      return Buffer.concat(chunks);
    },
    /** For files that may be too large to hold here */
    stream: () =>
      new ReadableStream({
        start: (to) => to.enqueue(new Uint8Array(head)),
        async pull(to) {
          const chunk = await next();
          if (chunk) to.enqueue(chunk);
          else to.close();
        },
        cancel: (why) => reader?.cancel(why),
      }),
    close: () => reader?.cancel().catch(() => {}),
  };
}

const isPdf = (head) => head.subarray(0, HEAD_BYTES).includes('%PDF-');

/** The name of a file, from what the site calls it or from its address */
function nameOf(response, url) {
  const given = response.headers.get('content-disposition')?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i)?.[1];
  const last = given ?? url.pathname.split('/').filter(Boolean).pop() ?? url.hostname;
  try {
    return decodeURIComponent(last).slice(0, 200);
  } catch {
    return last.slice(0, 200);
  }
}

/** Another site's bytes, which must never be shown as a page of this one */
const hand = (kind, body, { url, name = '', type = '' }) =>
  new Response(body, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Link-Kind': kind,
      'X-Link-Url': url.href,
      'X-Link-Name': encodeURIComponent(name),
      'X-Link-Type': type.replace(/[^\x20-\x7e]/g, '').slice(0, 200),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    },
  });

/* -------------------------------------------------- papers behind pages */

const attribute = (tag, name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'))?.slice(1).find((v) => v !== undefined);

/** The PDF that a page about a paper names for search engines, or null */
export function pdfNamedIn(html, url) {
  const tag = (html.match(/<meta\b[^>]*>/gi) ?? []).find((t) => /^(?:citation_pdf_url|eprints\.document_url)$/i.test(attribute(t, 'name') ?? ''));
  const address = tag && attribute(tag, 'content')?.replace(/&amp;/g, '&').trim();
  try {
    return address ? publicAddress(address, url) : null;
  } catch {
    return null;
  }
}

/** The DOI of the paper that an address is of, or null */
export async function doiIn({ href, hostname, pathname }) {
  let text = href;
  try {
    text = decodeURIComponent(href);
  } catch {
    // Then it is looked for as it stands
  }
  const [doi] = doisIn(text.replace(/[?#].*$/, ''));
  if (doi) return doi.replace(/(?:\/(?:full|pdf|epdf|abstract|meta|html|fulltext))+$|\.(?:full(?:\.pdf)?|pdf|html?)$/g, '');
  const nature = /(?:^|\.)nature\.com$/.test(hostname) && pathname.match(/^\/articles\/([\w.-]+?)(?:\.pdf)?$/)?.[1];
  if (nature) return `10.1038/${nature}`.toLowerCase();
  const elife = /(?:^|\.)elifesciences\.org$/.test(hostname) && pathname.match(/^\/articles\/(\d{4,6})/)?.[1];
  if (elife) return `10.7554/elife.${elife}`;
  // Elsevier's own number, which Crossref knows
  const pii = pathname.match(/\/pii\/([SB]?\d{7,16}[\dX]?)/i)?.[1];
  if (!pii) return null;
  const params = new URLSearchParams({ filter: `alternative-id:${pii}`, rows: '1', select: 'DOI' });
  const found = await (await getTwice(`${CROSSREF}?${params}`, 1000)).json();
  return found.message?.items?.[0]?.DOI?.toLowerCase() ?? null;
}

/** A free copy that the app can open of the paper that one of these addresses is of: an arXiv number or a PMC id */
async function openCopy(addresses) {
  for (const address of addresses) {
    const doi = await doiIn(address).catch(() => null);
    if (!doi) continue;
    const { papers } = await lookUp({ dois: [doi] });
    const [work] = papers.length ? await findCopies(papers.slice(0, 1)) : [];
    return work?.open ? { open: work.open, title: work.title } : null;
  }
  return null;
}

/* ----------------------------------------------------------- the answer */

const isRefused = ({ status, headers }) => [401, 402, 403, 405, 406, 418, 429, 451, 503].includes(status) || headers.get('cf-mitigated') === 'challenge';

async function fetchLink(link) {
  const start = publicAddress(link);
  const passed = [];
  const { response, url } = await follow(fileBehind(start), 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.8', passed);
  if (isRefused(response) || response.status >= 500) {
    await response.body?.cancel();
    const copy = await inTime(openCopy([start, ...passed]), COPY_MS).catch(() => null);
    if (copy) return json(copy, 200, { 'X-Link-Kind': 'open' });
    const who = url.hostname.replace(/^www\./, '');
    throw new SourceError(502, isRefused(response) ? `${who} does not let apps fetch this. ${BY_HAND}` : `${who} answered with an error (${response.status}). Try again in a moment.`);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new SourceError(404, `There is nothing at this link (${response.status}). Check the address.`);
  }

  const type = response.headers.get('content-type') ?? '';
  const isText = /^text\/(?:plain|markdown)/i.test(type);
  const isPage = /html|xml/i.test(type) && !WORD.test(type);
  const file = await open(response, isPage || isText ? MOST.page : MOST.file);
  const about = { url, name: nameOf(response, url), type };
  if (isPdf(file.head)) return hand('pdf', file.stream(), about);
  if (WORD.test(type) || (/\.docx?$/i.test(about.name) && file.head.subarray(0, 2).includes('PK'))) return hand('word', file.stream(), about);
  const looksLikePage = isPage || /^\s*(?:<!--.*?-->\s*)*<(?:!doctype html|html)\b/is.test(file.head.toString('latin1'));
  if (!looksLikePage && !isText) {
    await file.close();
    throw new SourceError(415, `This link leads to a file that is no PDF and no article (${type.split(';')[0] || 'unknown'}).`);
  }
  const bytes = await file.all();
  if (!looksLikePage) return hand('text', bytes, about);

  const pdf = pdfNamedIn(bytes.toString('latin1'), url);
  if (pdf) {
    const paper = await follow(pdf, 'application/pdf,*/*;q=0.5').catch(() => null);
    const found = paper?.response.ok ? await open(paper.response, MOST.file).catch(() => null) : null;
    if (found && isPdf(found.head)) return hand('pdf', found.stream(), { url: paper.url, name: nameOf(paper.response, paper.url), type: 'application/pdf' });
    await (found ? found.close() : paper?.response.body?.cancel());
  }
  return hand('page', bytes, about);
}

async function fetchPicture(link) {
  const { response, url } = await follow(publicAddress(link), 'image/avif,image/webp,image/png,image/jpeg,image/svg+xml,image/*;q=0.8');
  const type = response.headers.get('content-type') ?? '';
  if (!response.ok || !/^image\//i.test(type)) {
    await response.body?.cancel();
    throw new SourceError(404, 'This picture could not be fetched.');
  }
  return hand('image', await (await open(response, MOST.image)).all(), { url, type });
}

export const linkRoutes = {
  /**
   * { url } answers with the bytes of a file or page, and says in `X-Link-Kind` which it is: pdf, word, page or text.
   * With "open" it is JSON that names a free copy at arXiv or PubMed Central. { url, as: 'image' } is for the pictures
   * of a page.
   */
  'POST /api/fetch-link': ({ body }) => {
    const link = String(body?.url ?? '').trim().slice(0, 4000);
    return orRefusal(() => (body?.as === 'image' ? fetchPicture(link) : fetchLink(link)), 'This site took too long to answer. Try again in a moment.', `This link could not be opened. Check the address. If it is right, open it, save the page as a PDF, and add that file here.`);
  },
};
