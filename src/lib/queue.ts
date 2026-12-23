import type { PaperDocument } from '../types/paper';
import { paperProgress } from './paperView.ts';

/** The order papers play in after the current one, as paper IDs. */
export type Queue = string[];

export const MAX_QUEUE = 100;

export function enqueue(queue: Queue, paperId: string): Queue {
  return queue.includes(paperId) || queue.length >= MAX_QUEUE ? queue : [...queue, paperId];
}

export function dequeue(queue: Queue, paperId: string): Queue {
  return queue.includes(paperId) ? queue.filter((id) => id !== paperId) : queue;
}

export function reorder(queue: Queue, from: number, to: number): Queue {
  const target = Math.max(0, Math.min(to, queue.length - 1));
  if (from === target || from < 0 || from >= queue.length) return queue;
  const next = [...queue];
  next.splice(target, 0, ...next.splice(from, 1));
  return next;
}

/** The queued papers that are still in the library, in order. */
export function queuedPapers(queue: Queue, library: PaperDocument[]): PaperDocument[] {
  const byId = new Map(library.map((p) => [p.id, p]));
  return queue.flatMap((id) => byId.get(id) ?? []);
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
