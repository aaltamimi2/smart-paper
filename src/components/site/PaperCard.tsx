import { memo, useRef } from 'react';
import { Pause, Play } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { countKinds, formatListenTime, plural } from '../../lib/paperView';
import { go } from '../../lib/route';
import { shelfOf } from '../../lib/shelves';
import { Authors } from './Authors';
import { Cover } from './Cover';
import { usePaperPlayback, type PaperPlayback } from './nowPlaying';
import { PaperTrack } from './PaperTrack';
import { QueueToggle } from './queue';
import { useNearScreen } from './useNearScreen';
import { FIRST_ROWS, useRows } from './useRows';

/** What is left to hear, or the whole length */
export const listenTime = ({ state, leftMs, totalMs }: PaperPlayback) =>
  state === 'started' ? `${formatListenTime(leftMs)} left` : formatListenTime(totalMs);

/** On a play button. A finished paper is heard from its beginning again. */
export const timeLabel = (paper: PaperDocument, playback: PaperPlayback) =>
  shelfOf(paper) === 'read' && !playback.isPlaying ? formatListenTime(playback.totalMs) : listenTime(playback);

export function listenLabel(paper: PaperDocument, playback: PaperPlayback): string {
  if (playback.isPlaying) return `Pause ${paper.title}`;
  return `${playback.state === 'started' ? 'Resume' : 'Listen to'} ${paper.title}`;
}

export function PlayIcon({ playing, size }: { playing: boolean; size: number }) {
  return playing ? <Pause size={size} fill="currentColor" /> : <Play size={size} fill="currentColor" />;
}

export function RoundPlay({ paper, playback, label }: { paper: PaperDocument; playback: PaperPlayback; label?: string }) {
  return (
    <button
      type="button"
      className="round-btn round-play"
      onClick={() => playback.onListen(paper)}
      aria-label={label ?? (playback.isPlaying ? 'Pause' : 'Play')}
    >
      <PlayIcon playing={playback.isPlaying} size={20} />
    </button>
  );
}

export function TitleLink({ paper }: { paper: PaperDocument }) {
  return (
    <button type="button" className="cover-link" onClick={() => go({ screen: 'paper', paperId: paper.id })}>
      <span>{paper.title}</span>
    </button>
  );
}

/** The bars of the track and an equation on the cover are most of a card, so they wait until it is close. */
const PaperCard = memo(function PaperCard({ paper, line, isFirst }: { paper: PaperDocument; line?: string; isFirst: boolean }) {
  const card = useRef<HTMLElement | null>(null);
  const isNear = useNearScreen(card, isFirst);
  const playback = usePaperPlayback(paper);
  const counts = countKinds(paper);
  return (
    <article ref={card} className="card paper-tile">
      <Cover paper={paper} isNear={isNear} />
      <div className="tile-text">
        <h3>
          <TitleLink paper={paper} />
        </h3>
        <Authors authors={paper.authors} />
        {line && <p className="quiet one-line">{line}</p>}
        <PaperTrack paper={paper} fraction={playback.fraction} bars={isNear ? 56 : 0} />
        <div className="tile-foot">
          <button
            type="button"
            className="listen-pill"
            onClick={() => playback.onListen(paper)}
            aria-label={listenLabel(paper, playback)}
          >
            <PlayIcon playing={playback.isPlaying} size={16} />
            {timeLabel(paper, playback)}
          </button>
          <span className="quiet tile-counts">
            {counts.equations > 0 && <span>{plural(counts.equations, 'equation')}</span>}
            {counts.figures > 0 ? (
              <span>{plural(counts.figures, 'figure')}</span>
            ) : (
              counts.tables > 0 && <span>{plural(counts.tables, 'table')}</span>
            )}
          </span>
          <QueueToggle paper={paper} />
        </div>
      </div>
    </article>
  );
});

interface PaperGridProps {
  papers: PaperDocument[];
  empty?: string;
  /** One more line about a paper, under its authors */
  lineOf?: (paper: PaperDocument) => string;
}

export function PaperGrid({ papers, empty, lineOf }: PaperGridProps) {
  const grid = useRef<HTMLDivElement | null>(null);
  const count = useRows(grid, papers.length);
  if (papers.length === 0) return <p className="empty-line quiet">{empty}</p>;
  return (
    <div ref={grid} className="paper-grid">
      {papers.slice(0, count).map((paper, i) => (
        <PaperCard key={paper.id} paper={paper} line={lineOf?.(paper)} isFirst={i < FIRST_ROWS} />
      ))}
    </div>
  );
}

/** One paper, large, with its figure and its whole track. */
export function FeaturedPaper({ paper, eyebrow }: { paper: PaperDocument; eyebrow: string }) {
  const playback = usePaperPlayback(paper);
  return (
    <article className="card featured">
      <Cover paper={paper} />
      <div className="featured-text">
        <p className="quiet">{eyebrow}</p>
        <h2>
          <TitleLink paper={paper} />
        </h2>
        <Authors authors={paper.authors} />
        <PaperTrack paper={paper} fraction={playback.fraction} bars={84} isLarge />
        <div className="featured-foot">
          <button
            type="button"
            className="play-disc"
            onClick={() => playback.onListen(paper)}
            aria-label={listenLabel(paper, playback)}
          >
            <PlayIcon playing={playback.isPlaying} size={26} />
          </button>
          <span className="featured-where">
            <strong className="one-line">
              {playback.state === 'started' ? playback.chapterTitle : 'From the beginning'}
            </strong>
            <span className="quiet">{timeLabel(paper, playback)}</span>
          </span>
        </div>
      </div>
    </article>
  );
}

/** A paper in one row, for the rail at the top of the home page. */
export function RailCard({ paper }: { paper: PaperDocument }) {
  const playback = usePaperPlayback(paper);
  return (
    <article className="card rail-card">
      <Cover paper={paper} />
      <div className="rail-text">
        <h3>
          <TitleLink paper={paper} />
        </h3>
        <PaperTrack paper={paper} fraction={playback.fraction} bars={40} />
        <span className="quiet one-line">{timeLabel(paper, playback)}</span>
      </div>
      <RoundPlay paper={paper} playback={playback} label={listenLabel(paper, playback)} />
    </article>
  );
}
