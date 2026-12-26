import { memo, type ReactNode } from 'react';
import type { PaperDocument } from '../../types/paper';
import { datesLine } from '../../lib/shelves';
import { Authors } from './Authors';
import { Cover } from './Cover';
import { usePaperPlayback } from './nowPlaying';
import { listenLabel, PlayIcon, timeLabel, TitleLink } from './PaperCard';
import { QueueToggle } from './queue';
import { Stars } from './Stars';

interface PaperRowProps {
  paper: PaperDocument;
  /** One more line under the dates */
  line?: string;
  /** Further buttons at its end */
  children?: ReactNode;
}

/** A paper in a list, the same on a shelf, in a project and in the reading challenge */
export const PaperRow = memo(function PaperRow({ paper, line, children }: PaperRowProps) {
  const playback = usePaperPlayback(paper);
  const dates = datesLine(paper);
  return (
    <li className="shelf-row">
      <Cover paper={paper} />
      <div className="shelf-row-text">
        <h3>
          <TitleLink paper={paper} />
        </h3>
        <Authors authors={paper.authors} />
        {paper.rating && <Stars value={paper.rating} />}
        {dates && <p className="quiet">{dates}</p>}
        {line && <p className="quiet">{line}</p>}
      </div>
      <button type="button" className="listen-pill" onClick={() => playback.onListen(paper)} aria-label={listenLabel(paper, playback)}>
        <PlayIcon playing={playback.isPlaying} size={16} />
        {timeLabel(paper, playback)}
      </button>
      <span className="shelf-row-end">
        <QueueToggle paper={paper} />
        {children}
      </span>
    </li>
  );
});
