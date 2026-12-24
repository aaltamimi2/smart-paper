import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, Loader2, Pause, Play, RotateCcw, RotateCw, Undo2, X } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { SKIP_MS } from '../../lib/playback/mediaSession';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { usePlaybackPosition } from '../../lib/playback/usePaperPlayer';
import { Timeline } from '../playbar/Timeline';

/** Something else to do while watching, such as a call: a button, and a strip that stays while it goes on */
export interface TheaterExtra {
  button: ReactNode;
  live?: ReactNode;
}

interface TheaterControlsProps {
  player: PaperPlayer;
  paper: PaperDocument;
  /** Where the voice is when it is off the screen */
  away: 'above' | 'below' | null;
  onReturn: () => void;
  extras?: (TheaterExtra | undefined)[];
}

/** The controls of a phone in full screen: along the lower edge, as in a video app. */
export function TheaterControls({ player, paper, away, onReturn, extras = [] }: TheaterControlsProps) {
  const { segmentIndex, isPlaying, isBuffering, notice, leftAt } = usePlaybackPosition(player);
  const isStart = leftAt?.segmentIndex === 0 && leftAt.word === 0;
  const live = extras.find((extra) => extra?.live)?.live;
  return (
    <>
      {notice && (
        <p className="vd-notice" role="status">
          {notice}
          <button type="button" onClick={player.dismissNotice} aria-label="Dismiss message">
            <X size={16} />
          </button>
        </p>
      )}
      {leftAt && !away && (
        <button type="button" className="vd-back" onClick={player.goBack}>
          <Undo2 size={15} />
          {leftAt.elsewhere ? 'My spot on another device' : isStart ? 'Start from the beginning' : 'Back to where I was'}
        </button>
      )}
      <div className="vd-controls" role="group" aria-label="Playback">
        <button type="button" className="vd-control" onClick={() => player.skipBy(-SKIP_MS)} aria-label="Back 15 seconds">
          <RotateCcw size={27} strokeWidth={1.6} />
          <span aria-hidden="true">15</span>
        </button>
        <button type="button" className="vd-control is-play" onClick={player.toggle} aria-label={isPlaying ? 'Pause' : 'Play'}>
          {isBuffering ? <Loader2 size={26} className="spin" /> : isPlaying ? <Pause size={26} fill="currentColor" strokeWidth={1} /> : <Play size={26} fill="currentColor" strokeWidth={1} />}
        </button>
        <button type="button" className="vd-control" onClick={() => player.skipBy(SKIP_MS)} aria-label="Forward 15 seconds">
          <RotateCw size={27} strokeWidth={1.6} />
          <span aria-hidden="true">15</span>
        </button>
        <Timeline player={player} paper={paper} section={paper.segments[segmentIndex]?.chapterTitle || paper.title} />
        {extras.map((extra, i) => extra && <span key={i}>{extra.button}</span>)}
      </div>
      {live && <div className="vd-live">{live}</div>}
      {away && (
        <button type="button" className="vd-back is-away" onClick={onReturn}>
          {away === 'below' ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
          Back to the voice
        </button>
      )}
    </>
  );
}
