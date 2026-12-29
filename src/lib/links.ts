import type { PaperDocument } from '../types/paper';
import { readArxivId } from './paperView.ts';

/* Links to papers and articles anywhere on the web. Those to arXiv are read in paperView.ts. */

/** What a link says about who shared it, and not about the page */
const TRACKING = /^(?:utm_\w+|fbclid|gclid|dclid|msclkid|mc_[ce]id|igshid|ref_src|_hs(?:enc|mi)|mkt_tok|s_cid)$/i;
/** The library keeps no longer ones */
const LONGEST = 280;

const DOI = /^(?:doi:\s*)?(10\.\d{4,9}\/\S+)$/i;
/** Without "https://" there must be more than a name with a dot in it, which could be a search */
const BARE = /^(?:www\.[\w-]+(?:\.[\w-]+)+(?:[/?#]\S*)?|[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\/\S*)$/i;

/** The address in a pasted text that is one link or DOI, or null when it is a search, several links, or one to arXiv */
export function readLink(text: string): string | null {
  const pasted = text.trim().replace(/^<(.*)>$/, '$1');
  if (!pasted || /\s/.test(pasted) || readArxivId(pasted)) return null;
  const doi = pasted.match(DOI)?.[1];
  const address = doi ? `https://doi.org/${doi}` : /^https?:\/\//i.test(pasted) ? pasted : BARE.test(pasted) ? `https://${pasted}` : null;
  if (!address || !URL.canParse(address)) return null;
  const { protocol, hostname, href } = new URL(address);
  return /^https?:$/.test(protocol) && hostname.includes('.') ? href : null;
}

/** An address as the library keeps it: without the place on the page, and without what tracks the reader */
export function cleanLink(link: string): string {
  const url = new URL(link);
  url.hash = '';
  for (const name of [...url.searchParams.keys()]) if (TRACKING.test(name)) url.searchParams.delete(name);
  if (url.href.length > LONGEST) url.search = '';
  return url.href.slice(0, LONGEST);
}

/** "en.wikipedia.org" */
export const linkHost = (link: string): string => (URL.canParse(link) ? new URL(link).hostname.replace(/^www\./, '') : link);

/** The id of an article at PubMed Central, whose files the app gets from its archive */
export const pmcIdIn = (link: string): string | null =>
  /(?:^|\.)(?:ncbi\.nlm\.nih\.gov|europepmc\.org)$/.test(new URL(link).hostname) ? (link.match(/\bPMC\d{3,10}\b/i)?.[0].toUpperCase() ?? null) : null;

/** A web page, as opposed to a file */
export interface PageSource {
  kind: 'page' | 'text';
  /** Where it was in the end */
  url: string;
  name: string;
  /** Its media type, which can name the letters it is written in */
  type: string;
}

export type Fetched =
  | { kind: 'pdf' | 'word'; file: File }
  | { kind: 'page'; bytes: ArrayBuffer; page: PageSource }
  /** The site refused, but the same paper is free there: an arXiv number or a PMC id */
  | { kind: 'open'; ref: string };

const PDF = 'application/pdf';

/** Has the server fetch a link, and says what it leads to */
export async function fetchLink(link: string): Promise<Fetched> {
  const resp = await fetch('/api/fetch-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: link }) });
  if (!resp.ok) {
    const { error } = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(error || `This link could not be opened (${resp.status}).`);
  }
  const header = (name: string) => resp.headers.get(`X-Link-${name}`) ?? '';
  const kind = header('Kind');
  if (kind === 'open') return { kind, ref: ((await resp.json()) as { open: string }).open };
  const name = decodeURIComponent(header('Name'));
  const bytes = await resp.arrayBuffer().catch(() => {
    throw new Error('The download was cut off. Try again in a moment.');
  });
  if (kind === 'pdf') return { kind, file: new File([bytes], /\.pdf$/i.test(name) ? name : `${name || 'paper'}.pdf`, { type: PDF }) };
  if (kind === 'word') return { kind, file: new File([bytes], /\.docx?$/i.test(name) ? name : `${name || 'document'}.docx`) };
  return { kind: 'page', bytes, page: { kind: kind === 'text' ? 'text' : 'page', url: header('Url') || link, name, type: header('Type') } };
}

/** The paper of the library that was added from a link */
export const addedFrom = <P extends Pick<PaperDocument, 'sourceRef'>>(papers: P[], link: string): P | undefined => {
  const clean = cleanLink(link);
  return papers.find((p) => p.sourceRef === clean);
};
