import type { PaperDocument } from '../types/paper';

/** The passage the reader is at and when they were there, by paper */
export type ReadingPositions = Record<string, { index: number; at: number }>;

/** Papers with the reader's position in each, the most recently read or added first. */
export function withPositions(papers: PaperDocument[], positions: ReadingPositions): PaperDocument[] {
  return papers
    .map((paper) => {
      const saved = positions[paper.id];
      // A paper that was last read in an older version of the app carries its own position
      if (!saved || saved.at < paper.updatedAt) return paper;
      const last = Math.max(0, paper.segments.length - 1);
      return { ...paper, progressSegmentIndex: Math.min(saved.index, last), updatedAt: saved.at };
    })
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
}
