// Finds out when a paper was published, by its DOI or its number at PubMed Central.
import { plainText } from './archives.js';

const REF = /^(?:PMC\d+|10\.\d{4,9}\/[^\s"<>]{1,200})$/i;
const TIMEOUT_MS = 12_000;

/** Crossref's dates are as exact as the journal gave them: [2022, 5] is all that some papers have. */
export function readCrossrefWork(work) {
  const parts = (work?.published ?? work?.issued)?.['date-parts']?.[0] ?? [];
  const [year, ...rest] = parts.filter(Boolean);
  return {
    title: plainText([work?.title].flat()[0]),
    publishedOn: year ? [String(year).padStart(4, '0'), ...rest.map((n) => String(n).padStart(2, '0'))].join('-') : '',
  };
}

async function ask(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'User-Agent': 'SmartPaperReader/1.0' },
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${new URL(url).hostname} answered ${response.status}`);
  return response.json();
}

async function lookUp(ref) {
  if (/^10\./.test(ref)) return readCrossrefWork((await ask(`https://api.crossref.org/works/${encodeURIComponent(ref)}`))?.message);
  const params = new URLSearchParams({ query: `PMCID:${ref.toUpperCase()}`, format: 'json', resultType: 'lite' });
  const found = (await ask(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`))?.resultList?.result?.[0];
  return { title: plainText(found?.title), publishedOn: found?.firstPublicationDate ?? '' };
}

/** GET /api/published?ref=10.1016/j.bpj.2022.04.006 returns { title, publishedOn }, both empty when nothing is known */
export function registerPublishedRoute(app, ...guards) {
  app.get('/api/published', ...guards, async (req, res) => {
    const ref = typeof req.query.ref === 'string' ? req.query.ref.trim() : '';
    if (!REF.test(ref)) return res.status(400).json({ error: 'Send a DOI or a PubMed Central number.' });
    try {
      return res.json(await lookUp(ref));
    } catch (err) {
      console.warn('A publication date could not be looked up:', err?.message);
      return res.status(502).json({ error: 'Could not find out when this paper was published.' });
    }
  });
}
