// Finds out when a paper was published, by its DOI or its number at PubMed Central.
import { json } from '../cloudflare/http.js';
import { ask, plainText } from './archives.js';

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

const askFor = async (url) => (await ask(url, TIMEOUT_MS))?.json();

async function lookUp(ref) {
  if (/^10\./.test(ref)) return readCrossrefWork((await askFor(`https://api.crossref.org/works/${encodeURIComponent(ref)}`))?.message);
  const params = new URLSearchParams({ query: `PMCID:${ref.toUpperCase()}`, format: 'json', resultType: 'lite' });
  const found = (await askFor(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?${params}`))?.resultList?.result?.[0];
  return { title: plainText(found?.title), publishedOn: found?.firstPublicationDate ?? '' };
}

export const publishedRoutes = {
  /** ?ref=10.1016/j.bpj.2022.04.006 answers { title, publishedOn }, both empty when nothing is known */
  'GET /api/published': async ({ params }) => {
    const ref = (params.get('ref') ?? '').trim();
    if (!REF.test(ref)) return json({ error: 'Send a DOI or a PubMed Central number.' }, 400);
    try {
      return json(await lookUp(ref));
    } catch (err) {
      console.warn('A publication date could not be looked up:', err?.message);
      return json({ error: 'Could not find out when this paper was published.' }, 502);
    }
  },
};
