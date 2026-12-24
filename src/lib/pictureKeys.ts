import type { PaperAssetRecord, PaperDocument } from '../types/paper';

/** Page pictures kept with a paper; figures are always kept. */
export const MAX_STORED_PAGES = 60;

export const pictureId = (paperId: string, assetKey: string) =>
  `${paperId}__${assetKey}`.replace(/[^a-zA-Z0-9_-]/g, '_');

export const isPage = (assetKey: string) => assetKey.startsWith('page_');

/** The pictures shown in the text, those from the reading position on first. */
export function figureKeys(paper: Pick<PaperDocument, 'segments' | 'progressSegmentIndex'>): string[] {
  const from = paper.progressSegmentIndex || 0;
  const inOrder = [...paper.segments.slice(from), ...paper.segments.slice(0, from)];
  return [...new Set(inOrder.flatMap((s) => (s.assetKey ? [s.assetKey] : [])))];
}

/** The page pictures, which only the video shows. */
export function pageKeys(paper: Pick<PaperDocument, 'segments'>): string[] {
  const keys = paper.segments.flatMap((s) => (s.pageAssetKey ? [s.pageAssetKey] : []));
  return [...new Set(keys)].filter((k) => Number(k.slice('page_'.length)) <= MAX_STORED_PAGES);
}

/** Every picture that may have been stored, also of pages without any text to read. */
export function allKeys(paper: Pick<PaperDocument, 'segments' | 'progressSegmentIndex' | 'pageCount'>): string[] {
  const pages = Array.from({ length: Math.min(MAX_STORED_PAGES, paper.pageCount) }, (_, i) => `page_${i + 1}`);
  return [...new Set([...figureKeys(paper), ...pages])];
}

type Cut = Pick<PaperDocument, 'segments' | 'pageCount'>;

/**
 * Of the pictures from a new import of the same paper, those that fit a copy imported earlier.
 * Pictures are numbered, so one counts only where both copies give its number to the same figure.
 */
export function picturesThatFit(paper: Cut & { id: string }, again: Cut, pictures: PaperAssetRecord[]): PaperAssetRecord[] {
  const shows = (copy: Cut) =>
    new Map(copy.segments.flatMap((s) => (s.assetKey ? [[s.assetKey, `${s.type} ${s.figureLabel ?? s.equationLabel ?? ''} ${s.pageNumber}`]] : [])));
  const before = shows(paper);
  const now = shows(again);
  return pictures
    .filter((p) =>
      isPage(p.assetKey) ? paper.pageCount === again.pageCount : before.has(p.assetKey) && before.get(p.assetKey) === now.get(p.assetKey)
    )
    .map((p) => ({ ...p, paperId: paper.id }));
}
