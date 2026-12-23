import { Pause, Play } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { formatListenTime } from '../../lib/paperView';
import { go } from '../../lib/route';
import { Cover } from './Cover';
import { usePaperPlayback } from './nowPlaying';
import { QueueButton } from './queue';

/** The open paper, kept within reach while browsing the rest of the site. */
export function MiniPlayer({ paper, overTabs }: { paper: PaperDocument; overTabs: boolean }) {
  const playback = usePaperPlayback(paper);
  return (
    <section className={`mini-player ${overTabs ? 'over-tabs' : ''}`} aria-label="Now listening">
      <Cover paper={paper} />
      <div className="mini-text">
        <button
          type="button"
          className="cover-link one-line"
          onClick={() => go({ screen: 'read', paperId: paper.id })}
        >
          {paper.title}
        </button>
        <span className="quiet one-line">
          {[playback.chapterTitle, `${formatListenTime(playback.leftMs)} left`].filter(Boolean).join(' · ')}
        </span>
      </div>
      <QueueButton />
      <button
        type="button"
        className="round-btn round-accent"
        onClick={() => playback.onListen(paper)}
        aria-label={playback.isPlaying ? 'Pause' : 'Play'}
      >
        {playback.isPlaying ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
      </button>
      <span className="mini-progress" style={{ transform: `scaleX(${playback.fraction})` }} />
    </section>
  );
}
