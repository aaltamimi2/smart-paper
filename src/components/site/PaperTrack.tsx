import { useMemo, useState } from 'react';
import type { PaperDocument } from '../../types/paper';
import { buildTrack, countKinds, durationBetween, formatListenTime, plural } from '../../lib/paperView';

interface PaperTrackProps {
  paper: PaperDocument;
  /** 0..1 of the listening time already heard */
  fraction: number;
  bars?: number;
  size?: 'small' | 'large';
  onSeek?: (segmentIndex: number) => void;
}

/** A paper drawn as audio: where its text, equations and figures fall in time. */
export function PaperTrack({ paper, fraction, bars = 72, size = 'small', onSeek }: PaperTrackProps) {
  const track = useMemo(() => buildTrack(paper, bars), [paper, bars]);
  const [hovered, setHovered] = useState<number | null>(null);
  const counts = countKinds(paper);
  const label = `${formatListenTime(durationBetween(paper, 0, paper.segments.length))} of audio with ${plural(
    counts.equations,
    'equation'
  )} and ${plural(counts.figures + counts.tables, 'figure')}, ${Math.round(fraction * 100)}% heard`;

  const barAt = (e: React.MouseEvent<HTMLDivElement>): number => {
    const box = e.currentTarget.getBoundingClientRect();
    const at = Math.floor(((e.clientX - box.left) / box.width) * track.length);
    return Math.min(track.length - 1, Math.max(0, at));
  };
  const hoveredSegment = hovered === null ? null : paper.segments[track[hovered]?.segmentIndex];

  return (
    <div className={`track track-${size} ${onSeek ? 'track-seek' : ''}`}>
      <div
        className="track-bars"
        role="img"
        aria-label={label}
        onClick={onSeek && ((e) => onSeek(track[barAt(e)].segmentIndex))}
        onMouseMove={onSeek && ((e) => setHovered(barAt(e)))}
        onMouseLeave={onSeek && (() => setHovered(null))}
      >
        {track.map((bar, i) => (
          <span
            key={i}
            className={`track-bar ${bar.kind} ${(i + 0.5) / track.length <= fraction ? 'heard' : ''}`}
            style={{ height: `${Math.round(bar.height * 100)}%` }}
          />
        ))}
      </div>
      {hoveredSegment && hovered !== null && (
        <span className="track-tip" style={{ left: `${((hovered + 0.5) / track.length) * 100}%` }}>
          {hoveredSegment.equationLabel || hoveredSegment.figureLabel || hoveredSegment.chapterTitle}
        </span>
      )}
    </div>
  );
}
