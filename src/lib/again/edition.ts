import type { PaperAssetRecord, PaperDocument, PaperSegment } from '../../types/paper';
import { keyInEdition } from '../pictureKeys.ts';
import { findMoves } from './match.ts';
import type { Moves } from './moves.ts';
import { editionOf } from './version.ts';

/** The words that two readings of one paper have in common at least, as a share of the shorter one */
const SAME_PAPER = 0.35;

/** Known by its name, because this file is only fetched when a paper is read again */
export class OtherPaperError extends Error {
  name = 'OtherPaperError';
}

export interface NextEdition {
  paper: PaperDocument;
  pictures: PaperAssetRecord[];
  moves: Moves;
}

/** Makes a new reading of a paper the next edition of the one in the library. Nothing is saved yet. */
export function nextEdition(paper: PaperDocument, read: PaperDocument, pictures: PaperAssetRecord[]): NextEdition {
  const from = editionOf(paper);
  const edition = from + 1;
  const { title, authors, venue, abstract, pageCount, chapters, symbolRegistry, pronunciationGlossary, unread, estimatedDurationMs, readBy } = read;
  const moves = findMoves(paper, read, from);
  const count = (sizes: Record<string, number>) => Object.values(sizes).reduce((sum, n) => sum + n, 0);
  const shared = moves.shown.reduce((sum, run) => sum + run[4], 0);
  if (shared < SAME_PAPER * Math.min(count(moves.sizes.old), count(moves.sizes.new))) {
    throw new OtherPaperError('That file holds another paper. Choose the file of this one.');
  }
  return {
    paper: {
      ...paper,
      title,
      authors,
      venue,
      publishedOn: paper.publishedOn || read.publishedOn,
      abstract,
      pageCount,
      chapters,
      symbolRegistry,
      pronunciationGlossary,
      segments: withKnownIds(paper.segments, read.segments, moves.passages, edition).map((s) => inEdition(s, edition)),
      unread,
      estimatedDurationMs,
      readBy,
      edition,
    },
    pictures: pictures.map((p) => ({ ...p, paperId: paper.id, assetKey: keyInEdition(p.assetKey, edition) })),
    moves,
  };
}

/**
 * A recording belongs to the id of its passage. One that says the same as before keeps its id, and so its recording.
 * One that says something else gets an id that was never used, so that no old recording can be played for it.
 */
function withKnownIds(old: PaperSegment[], now: PaperSegment[], passages: Moves['passages'], edition: number): PaperSegment[] {
  const free = new Map<string, string[]>();
  for (const s of old) free.set(s.spokenText, [...(free.get(s.spokenText) ?? []), s.id]);
  const ids = new Map<number, string>();
  const take = (index: number, id: string) => {
    ids.set(index, id);
    free.set(now[index].spokenText, free.get(now[index].spokenText)!.filter((other) => other !== id));
  };
  passages.forEach((to, i) => {
    if (to !== null && !ids.has(to) && now[to].spokenText === old[i].spokenText) take(to, old[i].id);
  });
  now.forEach((s, i) => {
    const [id] = ids.has(i) ? [] : (free.get(s.spokenText) ?? []);
    if (id) take(i, id);
  });
  return now.map((s, i) => ({ ...s, id: ids.get(i) ?? `seg_${i}_e${edition}` }));
}

const inEdition = (segment: PaperSegment, edition: number): PaperSegment => ({
  ...segment,
  ...(segment.assetKey ? { assetKey: keyInEdition(segment.assetKey, edition) } : {}),
  ...(segment.pageAssetKey ? { pageAssetKey: keyInEdition(segment.pageAssetKey, edition) } : {}),
  ...(segment.referencedFigureKey ? { referencedFigureKey: keyInEdition(segment.referencedFigureKey, edition) } : {}),
});
