import type { PaperAssetRecord, PaperDocument } from '../types/paper';

/** Page pictures kept with a paper; figures are always kept. */
export const MAX_STORED_PAGES = 60;

const isPage = (assetKey: string) => assetKey.startsWith('page_');

/** Every picture that a paper's text and video show. */
export function pictureKeys(paper: Pick<PaperDocument, 'segments'>): string[] {
  const figures = paper.segments.flatMap((s) => (s.assetKey ? [s.assetKey] : []));
  const pages = paper.segments
    .flatMap((s) => (s.pageAssetKey ? [s.pageAssetKey] : []))
    .filter((k) => Number(k.slice('page_'.length)) <= MAX_STORED_PAGES);
  return [...new Set([...figures, ...pages])];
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

/** Figures before pages, which only the video shows. */
export const figuresFirst = (a: PaperAssetRecord, b: PaperAssetRecord) => Number(isPage(a.assetKey)) - Number(isPage(b.assetKey));
