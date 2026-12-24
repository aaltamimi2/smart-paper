import type { PaperDocument } from '../types/paper';
import { paperProgress } from './paperView.ts';

/**
 * The order papers play in after the current one, as paper IDs. A paper that is still being
 * downloaded holds its place with its public ID, written by `refEntry`.
 */
export type Queue = string[];

const REF = 'ref:';
export const refEntry = (ref: string) => REF + ref;
export const refOf = (entry: string) => (entry.startsWith(REF) ? entry.slice(REF.length) : null);

/** What is saved: papers still being downloaded mean nothing to another device. */
export const savedQueue = (queue: Queue): Queue => queue.filter((entry) => refOf(entry) === null);

/** Puts a paper where its download was waiting. */
export function arrived(queue: Queue, ref: string, paperId: string): Queue {
  const waiting = refEntry(ref);
  if (!queue.includes(waiting)) return queue;
  return queue.includes(paperId)
    ? dequeue(queue, waiting)
    : queue.map((entry) => (entry === waiting ? paperId : entry));
}

export const MAX_QUEUE = 100;

export function enqueue(queue: Queue, paperId: string): Queue {
  return queue.includes(paperId) || queue.length >= MAX_QUEUE ? queue : [...queue, paperId];
}

export function dequeue(queue: Queue, paperId: string): Queue {
  return queue.includes(paperId) ? queue.filter((id) => id !== paperId) : queue;
}

export interface UpNext {
  /** The reader's own picks, which play first */
  own: string[];
  /** Recommendations, which follow them */
  recommended: string[];
}

/**
 * Moves a row of the queue as it is shown: own picks, one dividing row, then recommendations.
 * A recommendation carried above the divider becomes an own pick. An own pick carried below it
 * makes picks of the recommendations it was put behind, so that everything plays in the order shown.
 */
export function rearrange({ own, recommended }: UpNext, from: number, to: number): UpNext {
  const rows: (string | null)[] = [...own, null, ...recommended];
  const target = Math.max(0, Math.min(to, rows.length - 1));
  if (from === target || !rows[from]) return { own, recommended };
  const wasOwn = from < own.length;
  rows.splice(target, 0, ...rows.splice(from, 1));
  const divider = rows.indexOf(null);
  const split = wasOwn ? Math.max(divider, target) : divider;
  const entries = (part: (string | null)[]) => part.filter((row) => row !== null);
  return { own: entries(rows.slice(0, split + 1)), recommended: entries(rows.slice(split + 1)) };
}

/** Where listening picks up. A paper that was heard to the end starts over. */
export function resumeIndex(paper: PaperDocument): number {
  const { index, state } = paperProgress(paper);
  return state === 'finished' ? 0 : index;
}

/** How long a paper will play for when its turn comes. */
export function listenMs(paper: PaperDocument): number {
  return paperProgress(paper, resumeIndex(paper)).leftMs;
}
