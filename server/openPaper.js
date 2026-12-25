// Downloads the PDF of an open-access paper from places that publish them for programs to use.

import { json } from '../cloudflare/http.js';

const TIMEOUT_MS = 30_000;
const MAX_BYTES = 35 * 1024 * 1024;
const PMC_BUCKET = 'https://pmc-oa-opendata.s3.amazonaws.com';

/** Why a paper can't be had, in words for the reader */
export class SourceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** The Response that `work` gives, or one that says why there is none */
export async function orRefusal(work, whenLate, whenFailed) {
  try {
    return await work();
  } catch (err) {
    if (err instanceof SourceError) return json({ error: err.message }, err.status);
    if (err?.name === 'TimeoutError') return json({ error: whenLate }, 504);
    console.error(whenFailed, err);
    return json({ error: whenFailed }, 502);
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
  const response = await fetch(`${PMC_BUCKET}/?list-type=2&prefix=${pmcid}.`, { signal, redirect: 'error' });
  if (!response.ok) throw new SourceError(502, `PubMed Central answered with an error (${response.status}).`);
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
  if (!source) throw new SourceError(400, 'Invalid paper reference (example: PMC10009416).');
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const url = await source.locate(ref, signal);
  if (!url) throw new SourceError(404, 'This paper has no PDF that can be downloaded.');

  const response = await fetch(url, { signal, redirect: 'error' });
  if (!response.ok) throw new SourceError(502, `The paper could not be downloaded (${response.status}).`);
  if (Number(response.headers.get('content-length')) > MAX_BYTES) {
    await response.body?.cancel();
    throw new SourceError(413, 'PDF exceeds 35 MB limit.');
  }
  const pdf = Buffer.from(await response.arrayBuffer());
  if (pdf.byteLength > MAX_BYTES) throw new SourceError(413, 'PDF exceeds 35 MB limit.');
  if (!pdf.subarray(0, 1024).includes('%PDF-')) throw new SourceError(502, 'The download was not a PDF.');
  return pdf;
}

export const openPaperRoutes = {
  /** { ref: 'PMC10009416' } answers with the PDF */
  'POST /api/fetch-open-paper': ({ body }) =>
    orRefusal(
      async () => new Response(await downloadPdf(String(body?.ref || '').trim()), { headers: { 'Content-Type': 'application/pdf' } }),
      'The download took too long.',
      'Could not download this paper.'
    ),
};
