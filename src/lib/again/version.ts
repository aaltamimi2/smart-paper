import type { PaperDocument, ReadBy } from '../../types/paper';

/**
 * The version of the code that turns a file into a paper, by what it reads. Every paper keeps the one it was read by.
 *
 * Raise a number together with a change that papers already in the library should get too: other words, equations,
 * captions or pictures, or another way to say them aloud. Those papers then offer "Read again" on their page. A
 * change for rare cases can leave it alone.
 */
export const READING_VERSION: Record<ReadBy['from'], number> = {
  /** arXiv's web page of a paper */
  html: 3,
  pdf: 4,
  word: 3,
  web: 1,
};

/** Whether the paper would come out better if it were read today. Papers from before versions were kept count as old. */
export const isReadingOld = ({ readBy, isSample }: Pick<PaperDocument, 'readBy' | 'isSample'>): boolean =>
  !isSample && (!readBy || readBy.version < READING_VERSION[readBy.from]);

export const editionOf = ({ edition }: { edition?: number }): number => edition ?? 1;
