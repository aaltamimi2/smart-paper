import type { PaperAssetRecord, PaperDocument, PaperSegment } from '../types/paper';

/** Papers from before only the shown pages were kept have none after this one */
const MAX_STORED_PAGES = 60;

const isPage = (assetKey: string) => assetKey.startsWith('page_');
const pageOf = (assetKey: string) => parseInt(assetKey.slice('page_'.length), 10);

/** The pages that something shows: the first on the cover of a paper without figures, and the one where the text begins in the film's title. */
export function shownPages(segments: PaperSegment[]): Set<number> {
  const start = segments[0]?.pageNumber;
  return new Set(start <= MAX_STORED_PAGES ? [1, start] : [1]);
}

/**
 * Pictures are kept by browsers for good, so those of a paper that was read again have keys of their own:
 * "figure_3" in the first edition of its text is "figure_3_e2" in the second.
 */
export const keyInEdition = (assetKey: string, edition = 1): string => (edition > 1 ? `${assetKey}_e${edition}` : assetKey);

/** Every picture that a paper's text and video show. Older papers name the page of every passage, shown or not. */
export function pictureKeys(paper: Pick<PaperDocument, 'segments'>): string[] {
  const figures = paper.segments.flatMap((s) => (s.assetKey ? [s.assetKey] : []));
  const shown = shownPages(paper.segments);
  const pages = paper.segments.flatMap((s) => (s.pageAssetKey && shown.has(pageOf(s.pageAssetKey)) ? [s.pageAssetKey] : []));
  return [...new Set([...figures, ...pages])];
}

/** The pages among the pictures of a paper, which a new import may not need itself */
export const pagesNeeded = (paper: Pick<PaperDocument, 'segments'>): number[] => pictureKeys(paper).filter(isPage).map(pageOf);

type Cut = Pick<PaperDocument, 'segments' | 'pageCount'>;

/**
 * Of the pictures from a new import of the same paper, those that fit a copy imported earlier.
 * Pictures are numbered, so one counts only where both copies give its number to the same figure.
 */
export function picturesThatFit(paper: Cut & { id: string; edition?: number }, again: Cut, pictures: PaperAssetRecord[]): PaperAssetRecord[] {
  const shows = (copy: Cut, edition?: number) =>
    new Map(copy.segments.flatMap((s) => (s.assetKey ? [[keyInEdition(s.assetKey, edition), `${s.type} ${s.figureLabel ?? s.equationLabel ?? ''} ${s.pageNumber}`]] : [])));
  const before = shows(paper);
  const now = shows(again, paper.edition);
  return pictures
    .map((p) => ({ ...p, paperId: paper.id, assetKey: keyInEdition(p.assetKey, paper.edition) }))
    .filter((p) =>
      isPage(p.assetKey) ? paper.pageCount === again.pageCount : before.has(p.assetKey) && before.get(p.assetKey) === now.get(p.assetKey)
    );
}

/** Figures before pages, which only the video shows. */
export const figuresFirst = (a: PaperAssetRecord, b: PaperAssetRecord) => Number(isPage(a.assetKey)) - Number(isPage(b.assetKey));
