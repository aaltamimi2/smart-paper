import type { PaperDocument } from '../types/paper';

/*
 * When a paper was published. arXiv, Crossref and Europe PMC say so. A PDF is looked up by the DOI that is printed
 * in it, and the title has to match, since a paper names the DOIs of others too. Nothing is guessed from a file.
 */

/** YYYY, YYYY-MM or YYYY-MM-DD, or undefined when it isn't known. An arXiv number tells the month by itself. */
export function publishedOf({ publishedOn, sourceType, sourceRef }: Pick<PaperDocument, 'publishedOn' | 'sourceType' | 'sourceRef'>): string | undefined {
  if (publishedOn || sourceType !== 'arxiv') return publishedOn || undefined;
  const [, year, month] = sourceRef.match(/^(?:[a-z-]+(?:\.[a-z]{2})?\/)?(\d{2})(0[1-9]|1[0-2])(?:\.\d{4,5}|\d{3})(?:v\d+)?$/i) ?? [];
  // arXiv began in 1991
  return year && `${Number(year) > 90 ? 19 : 20}${year}-${month}`;
}

/** "Dec 14, 2026", "Dec 2026" or "2026" */
export function formatPublished(on: string): string {
  const [year, month, day] = on.split('-').map(Number);
  if (!month) return String(year);
  return new Date(year, month - 1, day || 1).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: day ? 'numeric' : undefined });
}

const MOST_DOIS = 3;

/** The first DOIs in a text, in lower case */
export function doisIn(text: string): string[] {
  const found = [...text.matchAll(/\b10\.\d{4,9}\/[^\s"<>]+/g)].map(([doi]) => {
    const clean = doi.replace(/[.,;:'’”]+$/, '');
    return (clean.includes('(') ? clean : clean.replace(/[)\]}].*$/, '')).toLowerCase();
  });
  return [...new Set(found)].slice(0, MOST_DOIS);
}

/** DOIs that may be the paper's own, from the text that is kept of it. Those in its reference list are of others. */
export function doisOf({ segments, unread = [] }: Pick<PaperDocument, 'segments' | 'unread'>): string[] {
  return doisIn([...segments.map((s) => s.displayText), ...unread.filter((u) => u.kind !== 'reference').map((u) => u.text)].join('\n'));
}

const wordsOf = (title: string) =>
  new Set(title.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []);

/** Whether two titles are of one paper, though one may lack its subtitle or have a formula written differently */
export function isSameTitle(a: string, b: string): boolean {
  const [short, long] = [wordsOf(a), wordsOf(b)].sort((x, y) => x.size - y.size);
  const shared = [...short].filter((w) => long.has(w)).length;
  return short.size < 4 ? shared === short.size && short.size === long.size && shared > 0 : shared >= short.size * 0.8;
}

const LOOK_UP_MS = 15_000;

async function ask(path: string, idToken: string): Promise<{ title?: string; publishedOn?: string }> {
  const resp = await fetch(path, { headers: { Authorization: `Bearer ${idToken}` }, signal: AbortSignal.timeout(LOOK_UP_MS) });
  if (resp.status === 404) return {};
  if (!resp.ok) throw new Error(`The publication date could not be looked up (${resp.status}).`);
  return resp.json();
}

/** Asks when a paper was published. Answers with an empty text when nobody knows, and rejects when nobody answers. */
export async function findPublished(
  { title, sourceType, sourceRef }: Pick<PaperDocument, 'title' | 'sourceType' | 'sourceRef'>,
  dois: string[],
  idToken: string
): Promise<string> {
  if (sourceType === 'arxiv') return (await ask(`/api/arxiv-listing?id=${encodeURIComponent(sourceRef)}`, idToken)).publishedOn ?? '';
  if (/^PMC\d+$/i.test(sourceRef)) return (await ask(`/api/published?ref=${sourceRef}`, idToken)).publishedOn ?? '';
  for (const doi of dois) {
    const found = await ask(`/api/published?ref=${encodeURIComponent(doi)}`, idToken);
    if (found.publishedOn && isSameTitle(found.title ?? '', title)) return found.publishedOn;
  }
  return '';
}
