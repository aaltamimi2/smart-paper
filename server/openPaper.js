// Downloads the PDF of an open-access paper from places that publish them for programs to use.

const TIMEOUT_MS = 30_000;
const MAX_BYTES = 35 * 1024 * 1024;
const PMC_BUCKET = 'https://pmc-oa-opendata.s3.amazonaws.com';
/** A redirect isn't followed, and as an answer that is not ok it is refused. Cloudflare doesn't know `redirect: 'error'`. */
const NO_REDIRECT = { redirect: 'manual' };

class OpenPaperError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** A paper's own pictures. Publishers also file inline symbols, equations and supplements beside them. */
const PICTURE = /\.(?:webp|jpe?g|png|gif)$/i;
const NOT_A_FIGURE = /_ESM\.|i?equ?\d|_si_|supp|thumb|logo/i;

/**
 * PubMed Central keeps each version of an article in its own folder, and not every one has a PDF.
 * Answers the addresses of the newest PDF and of the first figure beside it, each null when there is none.
 */
export async function readPmcFiles(pmcid, signal = AbortSignal.timeout(TIMEOUT_MS)) {
  const response = await fetch(`${PMC_BUCKET}/?list-type=2&prefix=${pmcid}.`, { signal, ...NO_REDIRECT });
  if (!response.ok) throw new OpenPaperError(502, `PubMed Central answered with an error (${response.status}).`);
  const listing = await response.text();
  const address = (key) => (key ? `${PMC_BUCKET}/${key}` : null);
  // The article itself is named after its folder; other PDFs are supplements
  const pdfs = [...listing.matchAll(new RegExp(`<Key>((${pmcid}\\.(\\d+)/)${pmcid}\\.\\3\\.pdf)</Key>`, 'g'))];
  const [, pdf, folder = ''] = pdfs.sort((a, b) => b[3] - a[3])[0] ?? [];
  const [figure] = [...listing.matchAll(/<Key>([\w./-]+)<\/Key>/g)]
    .map((m) => m[1])
    .filter((key) => key.startsWith(folder) && PICTURE.test(key) && !NOT_A_FIGURE.test(key.split('/')[1] ?? ''))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return { pdf: address(pdf), figure: address(figure) };
}

export const locatePmcPdf = async (pmcid, signal) => (await readPmcFiles(pmcid, signal)).pdf;

/** Where each kind of reference is downloaded from. `locate` gives the PDF's address, or null when there is none. */
const SOURCES = [{ pattern: /^PMC\d{1,10}$/, locate: locatePmcPdf }];

async function downloadPdf(ref) {
  const source = SOURCES.find((s) => s.pattern.test(ref));
  if (!source) throw new OpenPaperError(400, 'Invalid paper reference (example: PMC10009416).');
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const url = await source.locate(ref, signal);
  if (!url) throw new OpenPaperError(404, 'This paper has no PDF that can be downloaded.');

  const response = await fetch(url, { signal, ...NO_REDIRECT });
  if (!response.ok) throw new OpenPaperError(502, `The paper could not be downloaded (${response.status}).`);
  if (Number(response.headers.get('content-length')) > MAX_BYTES) {
    await response.body?.cancel();
    throw new OpenPaperError(413, 'PDF exceeds 35 MB limit.');
  }
  const pdf = Buffer.from(await response.arrayBuffer());
  if (pdf.byteLength > MAX_BYTES) throw new OpenPaperError(413, 'PDF exceeds 35 MB limit.');
  if (!pdf.subarray(0, 1024).includes('%PDF-')) throw new OpenPaperError(502, 'The download was not a PDF.');
  return pdf;
}

/** POST /api/fetch-open-paper { ref: 'PMC10009416' } answers with the PDF */
export function registerOpenPaperRoute(app, ...guards) {
  app.post('/api/fetch-open-paper', ...guards, async (req, res) => {
    try {
      const pdf = await downloadPdf(String(req.body?.ref || '').trim());
      res.setHeader('Content-Type', 'application/pdf');
      return res.send(pdf);
    } catch (err) {
      if (err instanceof OpenPaperError) return res.status(err.status).json({ error: err.message });
      if (err?.name === 'TimeoutError') return res.status(504).json({ error: 'The download took too long.' });
      console.error('Open-access download failed:', err);
      return res.status(502).json({ error: 'Could not download this paper.' });
    }
  });
}
