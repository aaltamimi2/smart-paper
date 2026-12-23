import { createContext, useContext } from 'react';
import { Check, ListMusic, ListPlus } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { NowPlayingContext } from './nowPlaying';

/** A suggested paper on its way into the library and the queue. */
export interface AddingPaper {
  /** An arXiv or PubMed Central ID */
  ref: string;
  title: string;
  /** What is happening to it now */
  label: string;
  /** It could not be added, and waits to be tried again */
  failed?: boolean;
}

interface QueueValue {
  /** False for anyone who has no library of their own */
  enabled: boolean;
  papers: PaperDocument[];
  adding: AddingPaper[];
  has: (paperId: string) => boolean;
  toggle: (paper: PaperDocument) => void;
  /** Imports a paper by its arXiv or PubMed Central ID without interrupting what is playing, then queues it. */
  addByRef: (paper: { ref: string; title: string }) => void;
  move: (from: number, to: number) => void;
  clear: () => void;
  openSheet: () => void;
}

const nothing = () => {};

export const QueueContext = createContext<QueueValue>({
  enabled: false,
  papers: [],
  adding: [],
  has: () => false,
  toggle: nothing,
  addByRef: nothing,
  move: nothing,
  clear: nothing,
  openSheet: nothing,
});

export const useQueue = () => useContext(QueueContext);

/** Adds a paper to the queue, or takes it out again. */
export function QueueToggle({ paper }: { paper: PaperDocument }) {
  const queue = useQueue();
  const { paperId } = useContext(NowPlayingContext);
  if (!queue.enabled || paper.isSample || paperId === paper.id) return null;
  const queued = queue.has(paper.id);
  const Icon = queued ? Check : ListPlus;
  return (
    <button
      type="button"
      className="round-btn queue-toggle"
      aria-pressed={queued}
      aria-label={queued ? `Remove ${paper.title} from the queue` : `Add ${paper.title} to the queue`}
      onClick={() => queue.toggle(paper)}
    >
      <Icon size={20} />
    </button>
  );
}

/** Opens the queue and shows how many papers wait in it. */
export function QueueButton({ className = 'round-btn' }: { className?: string }) {
  const { enabled, papers, openSheet } = useQueue();
  if (!enabled) return null;
  return (
    <button
      type="button"
      className={`${className} queue-button`}
      onClick={openSheet}
      aria-haspopup="dialog"
      aria-label={papers.length ? `Queue, ${papers.length} waiting` : 'Queue'}
    >
      <ListMusic size={20} />
      {papers.length > 0 && <span className="queue-count">{papers.length}</span>}
    </button>
  );
}
