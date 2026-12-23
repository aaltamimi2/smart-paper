// Fetches arXiv's own HTML version of a paper, which the browser can't do itself (CORS).

const ARXIV_ID = /^(?:\d{4}\.\d{4,5}|[a-z]+(?:-[a-z]+)*(?:\.[A-Z]{2})?\/\d{7})(?:v\d{1,3})?$/;
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_REDIRECTS = 4;
const CACHE_BYTES = 40 * 1024 * 1024;

class SourceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Least recently used pages leave first. A Map keeps the order in which keys were added. */
const cache = new Map();
let cachedBytes = 0;

function remember(id, body) {
  if (body.byteLength > CACHE_BYTES / 2 || cache.has(id)) return;
  cache.set(id, body);
  cachedBytes += body.byteLength;
  for (const [oldest, old] of cache) {
    if (cachedBytes <= CACHE_BYTES) break;
    cache.delete(oldest);
    cachedBytes -= old.byteLength;
  }
}

function recall(id) {
  const body = cache.get(id);
  if (body) {
    cache.delete(id);
    cache.set(id, body);
  }
  return body;
}

const isArxivPage = (url) =>
  url.protocol === 'https:' &&
  (url.hostname === 'arxiv.org' || url.hostname === 'www.arxiv.org') &&
  !url.port &&
  url.pathname.startsWith('/html/');

async function readCapped(response) {
  if (Number(response.headers.get('content-length')) > MAX_BYTES) {
    await response.body?.cancel();
    throw new SourceError(413, 'The HTML version of this paper is too large.');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    // Leaving the loop closes the connection
    if (size > MAX_BYTES) throw new SourceError(413, 'The HTML version of this paper is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function fetchArxivHtml(id) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = new URL(`https://arxiv.org/html/${id}`);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const response = await fetch(url, {
      redirect: 'manual',
      signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; PaperReader/1.0)', Accept: 'text/html' },
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const target = response.headers.get('location');
      const next = target && URL.canParse(target, url) ? new URL(target, url) : null;
      if (!next || !isArxivPage(next)) throw new SourceError(404, 'arXiv has no HTML version of this paper.');
      url = next;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404 || response.status === 410) throw new SourceError(404, 'arXiv has no HTML version of this paper.');
      throw new SourceError(502, `arXiv answered with an error (${response.status}).`);
    }
    const body = await readCapped(response);
    // arXiv can answer 200 with a page that only says there is no HTML
    if (!body.includes('ltx_document')) throw new SourceError(404, 'arXiv has no HTML version of this paper.');
    return body;
  }
  throw new SourceError(502, 'arXiv redirected too many times.');
}

/** GET /api/arxiv-html?id=1706.03762v7 returns the page's source as plain text, never as a page */
export function registerArxivSourceRoute(app, requireAuth) {
  app.get('/api/arxiv-html', requireAuth, async (req, res) => {
    const id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    if (!ARXIV_ID.test(id)) {
      return res.status(400).json({ error: 'Invalid arXiv ID (example: 1706.03762v7).' });
    }
    try {
      let body = recall(id);
      if (!body) {
        body = await fetchArxivHtml(id);
        remember(id, body);
      }
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('Cache-Control', 'private, max-age=86400');
      return res.send(body);
    } catch (err) {
      if (err instanceof SourceError) return res.status(err.status).json({ error: err.message });
      if (err?.name === 'TimeoutError') return res.status(504).json({ error: 'arXiv took too long to answer.' });
      console.error('arXiv HTML fetch failed:', err);
      return res.status(502).json({ error: 'Could not reach arXiv.' });
    }
  });
}
