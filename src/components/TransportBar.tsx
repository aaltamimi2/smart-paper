import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Pause, Play, RotateCcw, RotateCw, SkipBack, SkipForward, X } from 'lucide-react';
import type { PaperDocument } from '../types/paper';
import { formatTimeMs } from '../lib/mathSpeech';
import { SKIP_MS } from '../lib/playback/mediaSession';
import type { PaperPlayer } from '../lib/playback/PaperPlayer';
import { usePlaybackPosition } from '../lib/playback/usePaperPlayer';
import { QueueButton } from './site/queue';

interface TransportBarProps {
  player: PaperPlayer;
  paper: PaperDocument;
  playbackRate: number;
  onChangePlaybackRate: (rate: number) => void;
  onOpenSettings: () => void;
}

const SPEEDS = [0.85, 1, 1.25, 1.5, 1.75, 2];
const LOCK_TIP_KEY = 'smart_paper_lock_tip_dismissed';

/** Playback controls for the open paper, fixed to the bottom of the screen under every view. */
export function TransportBar({
  player,
  paper,
  playbackRate,
  onChangePlaybackRate,
  onOpenSettings,
}: TransportBarProps) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const { segmentIndex, isPlaying, isBuffering, source, notice, leftAt } = usePlaybackPosition(player);
  const [tipDismissed, setTipDismissed] = useState(
    () => localStorage.getItem(LOCK_TIP_KEY) === '1'
  );
  const isTouch = useMemo(() => window.matchMedia('(pointer: coarse)').matches, []);
  const showLockTip = !notice && !leftAt && !tipDismissed && isTouch && source === 'browser' && isPlaying;

  // Views read this to keep their last lines clear of the bar.
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const root = document.documentElement;
    const measure = () => {
      const covered = window.innerHeight - bar.getBoundingClientRect().top;
      root.style.setProperty('--transport-height', `${Math.ceil(covered) + 8}px`);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      root.style.removeProperty('--transport-height');
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable) return;
      if (target.closest('dialog')) return;
      const step = { ArrowLeft: -1, ArrowRight: 1 }[e.code];
      if (e.code === 'Space') player.toggle();
      else if (step) player.seekTo(player.getSnapshot().segmentIndex + step);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [player]);

  const cycleSpeed = () =>
    onChangePlaybackRate(SPEEDS[(SPEEDS.indexOf(playbackRate) + 1) % SPEEDS.length]);

  const dismissTip = () => {
    setTipDismissed(true);
    localStorage.setItem(LOCK_TIP_KEY, '1');
  };

  return (
    <div ref={barRef} className="transport-bar" role="group" aria-label="Playback">
      {(notice || showLockTip) && (
        <div className="transport-notice" role="status">
          <span>
            {notice || 'The device voice stops when your phone locks. Studio voice keeps playing.'}
          </span>
          {showLockTip && (
            <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
              Add key
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={notice ? player.dismissNotice : dismissTip}
            aria-label="Dismiss message"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {leftAt && !notice && (
        <div className="transport-notice" role="status">
          <span>You jumped to another part of the paper.</span>
          <button type="button" className="btn btn-sm" onClick={player.goBack}>
            Back to where I was
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={player.forgetJump}
            aria-label="Stay here"
          >
            <X size={16} />
          </button>
        </div>
      )}

      <Timeline player={player} paper={paper} />

      <div className="transport-controls">
        <button
          type="button"
          className="btn btn-ghost transport-speed"
          onClick={cycleSpeed}
          aria-label={`Speed ${playbackRate} times. Tap to change.`}
        >
          {playbackRate}x
        </button>

        <div className="transport-main">
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => player.seekTo(segmentIndex - 1)}
            disabled={segmentIndex === 0}
            aria-label="Previous passage"
          >
            <SkipBack size={20} />
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon skip-btn"
            onClick={() => player.skipBy(-SKIP_MS)}
            aria-label="Back 15 seconds"
          >
            <RotateCcw size={30} strokeWidth={1.6} />
            <span aria-hidden="true">15</span>
          </button>
          <button
            type="button"
            id="play-pause-btn"
            className="play-btn"
            onClick={player.toggle}
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isBuffering ? (
              <Loader2 size={24} className="spin" />
            ) : isPlaying ? (
              <Pause size={24} fill="currentColor" />
            ) : (
              <Play size={24} fill="currentColor" style={{ marginLeft: 3 }} />
            )}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon skip-btn"
            onClick={() => player.skipBy(SKIP_MS)}
            aria-label="Forward 15 seconds"
          >
            <RotateCw size={30} strokeWidth={1.6} />
            <span aria-hidden="true">15</span>
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => player.seekTo(segmentIndex + 1)}
            disabled={segmentIndex >= paper.segments.length - 1}
            aria-label="Next passage"
          >
            <SkipForward size={20} />
          </button>
        </div>

        <div className="transport-end">
          <span className="transport-voice">
            {isBuffering
              ? 'Preparing…'
              : source === 'browser'
                ? 'Device voice'
                : paper.isSample
                  ? 'Sample voice'
                  : 'Studio voice'}
          </span>
          <QueueButton className="btn btn-ghost btn-icon" />
        </div>
      </div>
    </div>
  );
}

function Timeline({ player, paper }: { player: PaperPlayer; paper: PaperDocument }) {
  const { segmentIndex, elapsedMs } = usePlaybackPosition(player);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragMs, setDragMs] = useState<number | null>(null);

  // Rebuilt every render on purpose: lengths change as audio replaces estimates.
  const starts: number[] = [];
  let totalMs = 0;
  for (let i = 0; i < paper.segments.length; i++) {
    starts.push(totalMs);
    totalMs += player.durationOf(i);
  }
  const shownMs = dragMs ?? Math.min(totalMs, (starts[segmentIndex] ?? 0) + elapsedMs);
  const percent = (ms: number) => (totalMs > 0 ? (ms / totalMs) * 100 : 0);

  let shownIndex = segmentIndex;
  if (dragMs !== null) {
    shownIndex = starts.findIndex((_, i) => dragMs < (starts[i + 1] ?? Infinity));
  }
  const chapter = paper.segments[shownIndex]?.chapterTitle ?? '';

  const msAt = (clientX: number) => {
    const box = trackRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - box.left) / box.width)) * totalMs;
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = { ArrowLeft: -SKIP_MS, ArrowRight: SKIP_MS }[e.key];
    if (!step) return;
    e.preventDefault();
    player.skipBy(step);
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
        aria-valuetext={`${formatTimeMs(shownMs)}, ${chapter}`}
        onKeyDown={onKeyDown}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDragMs(msAt(e.clientX));
        }}
        onPointerMove={(e) => {
          if (dragMs !== null) setDragMs(msAt(e.clientX));
        }}
        onPointerUp={(e) => {
          if (dragMs === null) return;
          player.seekToTimeline(msAt(e.clientX));
          setDragMs(null);
        }}
        onPointerCancel={() => setDragMs(null)}
      >
        <div className="timeline-rail">
          <div className="timeline-fill" style={{ width: `${percent(shownMs)}%` }} />
          {paper.chapters.slice(1).map((ch) => (
            <span
              key={ch.id}
              className="timeline-tick"
              style={{ left: `${percent(starts[ch.startSegmentIndex] ?? 0)}%` }}
            />
          ))}
        </div>
        <div className="timeline-thumb" style={{ left: `${percent(shownMs)}%` }} />
        {dragMs !== null && <div className="timeline-label">{chapter}</div>}
      </div>
      <span className="time-readout">{formatTimeMs(totalMs)}</span>
    </div>
  );
}
