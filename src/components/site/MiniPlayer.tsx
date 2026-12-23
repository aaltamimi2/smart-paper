import { Pause, Play } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { formatListenTime, paperProgress } from '../../lib/paperView';
import { Cover } from './Cover';

interface MiniPlayerProps {
  paper: PaperDocument;
  index: number;
  isPlaying: boolean;
  onToggle: () => void;
  onOpen: () => void;
}

/** The open paper, kept within reach while browsing the rest of the site. */
export function MiniPlayer({ paper, index, isPlaying, onToggle, onOpen }: MiniPlayerProps) {
  const progress = paperProgress(paper, index);
  return (
    <section className="mini-player" aria-label="Now listening">
      <Cover paper={paper} />
      <button type="button" className="mini-text cover-link" onClick={onOpen}>
        <strong className="one-line">{paper.title}</strong>
        <span className="quiet one-line">
          {formatListenTime(progress.leftMs)} left in {progress.chapterTitle || 'this paper'}
        </span>
      </button>
      <button
        type="button"
        className="round-btn round-accent"
        onClick={onToggle}
        aria-label={isPlaying ? 'Pause' : 'Play'}
      >
        {isPlaying ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
      </button>
      <span className="mini-progress" style={{ width: `${progress.fraction * 100}%` }} />
    </section>
  );
}
