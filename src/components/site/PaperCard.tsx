import { Play } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { countKinds, formatListenTime, paperProgress, plural, shortAuthors } from '../../lib/paperView';
import { Cover } from './Cover';
import { PaperTrack } from './PaperTrack';

interface PaperCardProps {
  paper: PaperDocument;
  onOpen: (paper: PaperDocument) => void;
  onListen: (paper: PaperDocument) => void;
}

function timeLabel(paper: PaperDocument): string {
  const progress = paperProgress(paper);
  if (progress.state === 'finished') return 'Finished';
  if (progress.state === 'started') return `${formatListenTime(progress.leftMs)} left`;
  return formatListenTime(progress.totalMs);
}

export function PaperCard({ paper, onOpen, onListen }: PaperCardProps) {
  const progress = paperProgress(paper);
  const counts = countKinds(paper);
  const visuals = counts.figures + counts.tables;
  return (
    <article className="card paper-tile">
      <Cover paper={paper} />
      <div className="tile-text">
        <h3>
          <button type="button" className="cover-link" onClick={() => onOpen(paper)}>
            {paper.title}
          </button>
        </h3>
        <p className="quiet one-line">{shortAuthors(paper.authors)}</p>
        <PaperTrack paper={paper} fraction={progress.fraction} bars={56} />
        <div className="tile-foot">
          <button
            type="button"
            className="listen-pill"
            onClick={() => onListen(paper)}
            aria-label={`${progress.state === 'started' ? 'Resume' : 'Listen to'} ${paper.title}`}
          >
            <Play size={16} fill="currentColor" />
            {timeLabel(paper)}
          </button>
          <span className="quiet">
            {[counts.equations && plural(counts.equations, 'equation'), visuals && plural(visuals, 'figure')]
              .filter(Boolean)
              .join(', ')}
          </span>
        </div>
      </div>
    </article>
  );
}

/** The paper being listened to, large, with its figure and its whole track. */
export function FeaturedPaper({
  paper,
  eyebrow,
  onOpen,
  onListen,
}: PaperCardProps & { eyebrow: string }) {
  const progress = paperProgress(paper);
  return (
    <article className="card featured">
      <Cover paper={paper} />
      <div className="featured-text">
        <p className="quiet">{eyebrow}</p>
        <h2>
          <button type="button" className="cover-link" onClick={() => onOpen(paper)}>
            {paper.title}
          </button>
        </h2>
        <p className="quiet one-line">{shortAuthors(paper.authors, 3)}</p>
        <PaperTrack paper={paper} fraction={progress.fraction} bars={84} size="large" />
        <div className="featured-foot">
          <button
            type="button"
            className="play-disc"
            onClick={() => onListen(paper)}
            aria-label={`${progress.state === 'started' ? 'Resume' : 'Listen to'} ${paper.title}`}
          >
            <Play size={26} fill="currentColor" />
          </button>
          <span className="featured-where">
            <strong className="one-line">
              {progress.state === 'started' ? progress.chapterTitle : 'Start from the beginning'}
            </strong>
            <span className="quiet">{timeLabel(paper)}</span>
          </span>
        </div>
      </div>
    </article>
  );
}
