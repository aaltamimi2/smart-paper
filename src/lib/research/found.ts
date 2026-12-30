import type { ExchangeSource, PaperDocument } from '../../types/paper';
import type { FoundPaper, FoundRole, Research, ResearchStage } from '../../types/research';
import { publisherOf } from '../feed/articles.ts';
import { doisOf } from '../published.ts';
import { beginsAs, findInLibrary, isSameWork } from './sameWork.ts';

export const STAGES: Record<ResearchStage, string> = {
  plan: 'Thinking of ways to search',
  search: 'Searching Europe PMC, arXiv and Crossref',
  follow: 'Following references and citations',
  weigh: 'Weighing the best papers',
  read: 'Reading those that are open',
  write: 'Writing it up',
};

export const ROLES: Record<FoundRole, string> = {
  foundation: 'Foundation',
  supports: 'Supports',
  against: 'Disagrees',
  method: 'Method',
  review: 'Review',
  related: 'Related',
};

/**
 * The paper's own page, and what the link to it is called. Many papers behind a paywall are free to read in PubMed
 * Central, where only people may download them. The reader gets their PDF there.
 */
export function linkOf({ doi, arxiv, pmcid, epmc, open, venue = '' }: FoundPaper): { url: string; label: string } {
  if (pmcid && !open) return { url: `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/`, label: 'Free at PubMed Central' };
  if (doi) return { url: `https://doi.org/${encodeURI(doi)}`, label: `Open at ${publisherOf({ source: 'doi', ref: doi, doi, venue } as Parameters<typeof publisherOf>[0])}` };
  if (arxiv) return { url: `https://arxiv.org/abs/${arxiv}`, label: 'Open at arXiv' };
  if (pmcid) return { url: `https://pmc.ncbi.nlm.nih.gov/articles/${pmcid}/`, label: 'Open at PubMed Central' };
  return { url: `https://europepmc.org/article/${epmc}`, label: 'Open at Europe PMC' };
}

/** The paper of the library that a found one is, however it got there */
export function ownedAs(papers: PaperDocument[], run: Pick<Research, 'added'>, found: FoundPaper): PaperDocument | undefined {
  return papers.find((p) => p.id === run.added[found.key]) ?? findInLibrary(papers, found);
}

/** The found papers as sources of the summary. Those of the library open there. */
export const foundSources = (papers: PaperDocument[], run: Pick<Research, 'added' | 'result'>): ExchangeSource[] =>
  (run.result?.papers ?? []).map((found) => {
    const own = ownedAs(papers, run, found);
    return { key: found.key, title: found.title, label: '', ...(own ? { kind: 'passage' as const, paperId: own.id } : { kind: 'outside' as const, url: linkOf(found).url }) };
  });

/** Which of the found papers a file turned out to be */
export function matchFound(paper: PaperDocument, found: FoundPaper[]): FoundPaper | undefined {
  const [doi] = doisOf(paper);
  return found.find((f) => isSameWork(f, paper)) ?? found.find((f) => f.doi && f.doi === doi) ?? found.find((f) => beginsAs(paper, f));
}
