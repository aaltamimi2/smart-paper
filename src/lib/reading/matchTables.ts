import type { PaperSegment } from '../../types/paper';

const words = (s: PaperSegment) => (s.figureCaption ?? s.displayText).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '').slice(0, 80);

/** The tables of a paper as it was saved, each with the same table as it is read now, by its caption */
export function matchTables(saved: PaperSegment[], fresh: PaperSegment[]): { old: PaperSegment; now?: PaperSegment }[] {
  const candidates = fresh.filter((s) => s.type === 'table' || s.table);
  return saved.flatMap((old) => {
    const same = candidates.filter((s) => s.figureLabel === old.figureLabel && words(s) === words(old));
    const now = same.length === 1 ? same[0] : undefined;
    return old.type === 'table' || (old.type === 'figure' && now) ? [{ old, now }] : [];
  });
}

/** Whether both show the same part of the same page */
export const isSamePicture = (a: PaperSegment, b: PaperSegment): boolean =>
  a.pageNumber === b.pageNumber && Boolean(a.cropBox && b.cropBox?.every((v, i) => Math.abs(v - (a.cropBox as number[])[i]) < 0.001));
