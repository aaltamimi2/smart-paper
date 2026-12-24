import { createContext, useContext } from 'react';
import { Check, ListMusic, ListPlus } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import type { Article } from '../../lib/feed/articles';
import type { UpNextPick } from '../../lib/recommend/upNext';
import type { Recommendations } from '../../lib/recommend/useRecommendations';
import { NowPlayingContext } from './nowPlaying';

/** A paper found online, on its way into the library. */
export interface AddingPaper {
  /** An arXiv or PubMed Central ID */
  ref: string;
  title: string;
  /** What is happening to it now */
  label: string;
  /** It could not be added, and waits to be tried again */
  failed?: boolean;
}

/** One row of the queue. A recommended paper isn't in the library until its turn is near. */
export interface QueueItem {
  /** Stays the same while the order changes */
  key: string;
  paper?: PaperDocument;
  /** What is known of a paper that isn't in the library */
  pick?: UpNextPick;
  adding?: AddingPaper;
  /** `paper` is on this device alone, and joins the library when it is played */
  isHeld?: boolean;
}

interface QueueValue {
  /** False for anyone who has no library of their own */
  enabled: boolean;
  /** The reader's own picks that are ready to play */
  papers: PaperDocument[];
  /** The reader's own picks, which play first */
  own: QueueItem[];
  /** What plays after them */
  recommended: QueueItem[];
  recommendations: Pick<Recommendations, 'status' | 'retry'>;
  adding: AddingPaper[];
  /** The paper being downloaded that plays as soon as it is here */
  awaited: string | null;
  has: (paperId: string) => boolean;
  toggle: (paper: PaperDocument) => void;
  /** Imports a paper by its arXiv or PubMed Central ID without interrupting what is playing, then queues it. */
  addByRef: (paper: { ref: string; title: string }) => void;
  /** Opens an article that the app can read, after bringing it into the library. */
  open: (article: Article) => void;
  /** Plays a row now, after downloading it if needed. */
  play: (item: QueueItem) => void;
  /** Tries a failed download again. */
  retry: (item: QueueItem) => void;
  remove: (item: QueueItem) => void;
  /** Rows are counted as shown: own picks, the dividing row, then recommendations. */
  move: (key: string, to: number) => void;
  clear: () => void;
  openSheet: () => void;
}

const nothing = () => {};

export const QueueContext = createContext<QueueValue>({
  enabled: false,
  papers: [],
  own: [],
  recommended: [],
  recommendations: { status: 'loading', retry: nothing },
  adding: [],
  awaited: null,
  has: () => false,
  toggle: nothing,
  addByRef: nothing,
  open: nothing,
  play: nothing,
  retry: nothing,
  remove: nothing,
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
