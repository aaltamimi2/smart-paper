import { useMemo, useRef, useState } from 'react';
import type { PaperDocument } from '../../types/paper';
import { formatTimeMs } from '../../lib/speechTime';
import { formatListenTime } from '../../lib/paperView';
import { SKIP_MS } from '../../lib/playback/mediaSession';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { usePlaybackPosition } from '../../lib/playback/usePaperPlayer';
import { headingLevel } from '../../lib/reader/document';

/** A press this near to a figure's mark, in pixels, goes to the figure */
const MARK_REACH = 7;
/** On a phone, more marks than this run together, and then the line is clearer without them */
const MOST_MARKS = 16;

interface TimelineProps {
  player: PaperPlayer;
  paper: PaperDocument;
  section: string;
  /** With the speed, the end says how long listening takes, instead of the length that is left */
  rate?: number;
  isBuffering?: boolean;
}

/** The paper from start to end, with its main sections and its figures marked. Drag or tap it to move. */
export function Timeline({ player, paper, section, rate, isBuffering }: TimelineProps) {
  const { segmentIndex, elapsedMs } = usePlaybackPosition(player);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragMs, setDragMs] = useState<number | null>(null);
  const [hoverMs, setHoverMs] = useState<number | null>(null);
  const figures = useMemo(() => {
    const all = paper.segments.flatMap((s, index) => (s.type === 'figure' || s.type === 'table' ? [{ index, label: s.figureLabel }] : []));
    return all.length > MOST_MARKS ? [] : all;
  }, [paper]);
  const sections = useMemo(() => {
    const main = paper.chapters.slice(1).filter((ch) => headingLevel(paper.segments[ch.startSegmentIndex]) === 1);
    return main.length > MOST_MARKS ? [] : main;
  }, [paper]);

  // Rebuilt every render on purpose: lengths change as audio replaces estimates.
  const starts: number[] = [];
  let totalMs = 0;
  for (let i = 0; i < paper.segments.length; i++) {
    starts.push(totalMs);
    totalMs += player.durationOf(i);
  }
  const shownMs = dragMs ?? Math.min(totalMs, (starts[segmentIndex] ?? 0) + elapsedMs);
  const leftMs = Math.max(0, totalMs - shownMs);
  const percent = (ms: number) => (totalMs > 0 ? (ms / totalMs) * 100 : 0);

  const pointedMs = dragMs ?? hoverMs;
  const pointed = pointedMs === null ? -1 : starts.findIndex((_, i) => pointedMs < (starts[i + 1] ?? Infinity));
  const pointedFigure = pointedMs === null ? undefined : figures.find((f) => starts[f.index] === pointedMs);
  const pointedAt = paper.segments[pointed];

  /** The time under the pointer, or a figure's when it is on its mark */
  const msAt = (clientX: number) => {
    const box = trackRef.current!.getBoundingClientRect();
    const ms = Math.max(0, Math.min(1, (clientX - box.left) / box.width)) * totalMs;
    const reach = (MARK_REACH / box.width) * totalMs;
    const near = figures
      .map((f) => starts[f.index])
      .filter((start) => Math.abs(start - ms) < reach)
      .sort((a, b) => Math.abs(a - ms) - Math.abs(b - ms));
    return near[0] ?? ms;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const by = { ArrowLeft: -SKIP_MS, ArrowRight: SKIP_MS }[e.key];
    if (!by) return;
    e.preventDefault();
    player.skipBy(by);
  };

  return (
    <div className="timeline">
      <span className="time-readout">{formatTimeMs(shownMs)}</span>
      <div
        ref={trackRef}
        className={`timeline-track ${dragMs !== null ? 'dragging' : ''}`}
        role="slider"
        tabIndex={0}
        aria-label="Position in paper"
        aria-valuemin={0}
        aria-valuemax={Math.round(totalMs / 1000)}
        aria-valuenow={Math.round(shownMs / 1000)}
        aria-valuetext={`${formatTimeMs(shownMs)}, ${(dragMs === null ? null : pointedAt?.chapterTitle) ?? section}`}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragMs(msAt(e.clientX));
        }}
        onPointerMove={(e) => {
          if (dragMs !== null) setDragMs(msAt(e.clientX));
          else if (e.pointerType === 'mouse') setHoverMs(msAt(e.clientX));
        }}
        onPointerLeave={() => setHoverMs(null)}
        onPointerUp={(e) => {
          if (dragMs === null) return;
          player.seekToTimeline(msAt(e.clientX));
          setDragMs(null);
        }}
        onPointerCancel={() => setDragMs(null)}
      >
        <div className="timeline-rail">
          <div className="timeline-fill" style={{ width: `${percent(shownMs)}%` }} />
          {sections.map((ch) => (
            <span key={ch.id} className="timeline-tick" style={{ left: `${percent(starts[ch.startSegmentIndex] ?? 0)}%` }} />
          ))}
        </div>
        {figures.map((f) => (
          <i key={f.index} className="timeline-figure" style={{ left: `${percent(starts[f.index])}%` }} />
        ))}
        <div className="timeline-thumb" style={{ left: `${percent(shownMs)}%` }} />
        {pointedMs !== null && pointedAt && (
          <div className="timeline-label" style={{ '--at': percent(pointedMs) / 100 } as React.CSSProperties}>
            {pointedFigure && <b>{pointedFigure.label || 'Figure'}</b>}
            <span className="one-line">{pointedAt.chapterTitle}</span>
            <time>{formatTimeMs(pointedMs)}</time>
          </div>
        )}
      </div>
      <span className="time-readout">{isBuffering ? 'Preparing…' : rate ? `${formatListenTime(leftMs / rate)} left` : `−${formatTimeMs(leftMs)}`}</span>
    </div>
  );
}
