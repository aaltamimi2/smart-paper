import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Loader2,
  Maximize2,
  MessageCircle,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Undo2,
  X,
} from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { isWide, type Spot } from '../../lib/barPlace';
import { formatListenTime } from '../../lib/paperView';
import { SKIP_MS } from '../../lib/playback/mediaSession';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { usePlaybackPosition } from '../../lib/playback/usePaperPlayer';
import { Cover } from '../site/Cover';
import { QueueButton } from '../site/queue';
import { ChatPanel, type ChatPanelProps } from './ChatPanel';
import { Timeline } from './Timeline';
import { useCover, useDock } from './useDock';
import { useLine } from './useLine';
import { useKeyboardInset } from './useKeyboardInset';
import './playbar.css';

export interface PlayBarProps {
  player: PaperPlayer;
  paper: PaperDocument;
  playbackRate: number;
  onChangePlaybackRate: (rate: number) => void;
  onOpenSettings: () => void;
  chat: Pick<ChatPanelProps, 'notebook' | 'onAsk' | 'onShow' | 'onOpenExchange'>;
  call?: BarExtra;
  voiceNote?: BarExtra;
  /** Set while the page shows another part than the voice is reading */
  wayBack?: WayBack | null;
}

/** The way back to the voice from another part of the page */
export interface WayBack {
  away: 'above' | 'below';
  returnToVoice: () => void;
}

/** Something else to do while listening: a button beside the chat's, and a strip that stays in the bar while it goes on */
interface BarExtra {
  button: ReactNode;
  live?: ReactNode;
}

const SPEEDS = [0.85, 1, 1.25, 1.5, 1.75, 2];
const LOCK_TIP_KEY = 'smart_paper_lock_tip_dismissed';

/** Playback and chat for the open paper, in one bar that can be dragged anywhere on the screen. */
export function PlayBar({ player, paper, playbackRate, onChangePlaybackRate, onOpenSettings, chat, call, voiceNote, wayBack }: PlayBarProps) {
  const areaRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const { place, isDragging, landing, setSmall, nudge, onPointerDown } = useDock(areaRef, barRef);
  useKeyboardInset(areaRef);
  useShortcuts(player);

  const { segmentIndex, isPlaying, isBuffering, source, notice, leftAt } = usePlaybackPosition(player);
  const [chatOpen, setChatOpen] = useState(false);
  const { isLine, unfold, fold } = useLine(barRef, isPlaying && !chatOpen);
  useCover(areaRef, barRef, place, isDragging, isLine);
  const [hasNews, setHasNews] = useState(false);
  const chatButton = useRef<HTMLButtonElement | null>(null);
  const openChat = (open: boolean) => {
    setChatOpen(open);
    setHasNews(false);
    if (!open) chatButton.current?.focus({ preventScroll: true });
  };

  // On a phone the bar is a line or, for a while, everything. The pill is for larger screens.
  const isPhone = isLine || Boolean(fold);
  const isSmall = isLine || (place.small && !isPhone);
  const shapeAt = (at: Spot) => (isLine ? 'line' : isSmall ? 'pill' : isWide(at) ? 'wide' : 'card');
  const shape = isDragging && !isSmall ? 'card' : shapeAt(place);
  const resize = isLine ? unfold : (fold ?? (() => setSmall(!isSmall)));
  const { currentMs, totalMs } = player.getTimeline();
  const section = paper.segments[segmentIndex]?.chapterTitle || paper.title;
  const left = `${formatListenTime((totalMs - currentMs) / playbackRate)} left`;
  const voice = isBuffering
    ? 'Preparing…'
    : source === 'browser'
      ? 'Device voice'
      : paper.isSample
        ? 'Sample voice'
        : 'Studio voice';

  const live = call?.live ?? voiceNote?.live;

  const onGripKey = (e: React.KeyboardEvent) => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!by) return;
    e.preventDefault();
    nudge(by[0], by[1]);
  };

  return (
    <div ref={areaRef} className="pb-area">
      {landing && <div className="pb-landing" data-shape={shapeAt(landing)} style={spotStyle(landing, barRef.current)} />}
      <div
        ref={barRef}
        className="transport-bar"
        role="group"
        aria-label="Playback"
        data-shape={shape}
        data-opens={place.y < 0.5 ? 'down' : 'up'}
        data-chat={chatOpen || undefined}
        style={spotStyle(place)}
        onPointerDown={onPointerDown}
      >
        <button
          type="button"
          className="pb-grip"
          aria-label={`Move the play bar with the arrow keys, or make it ${isSmall ? 'larger' : 'smaller'}`}
          title={`Drag to move. Tap to make it ${isSmall ? 'larger' : 'smaller'}.`}
          onClick={resize}
          onKeyDown={onGripKey}
        />

        <ChatPanel
          key={paper.id}
          {...chat}
          paper={paper}
          player={player}
          isOpen={chatOpen}
          onOpenSettings={onOpenSettings}
          onNews={() => setHasNews(true)}
          onClose={() => openChat(false)}
        />

        <div className="pb-deck">
          <Notices {...{ player, notice, isJump: Boolean(leftAt), isLine, source, isPlaying, onOpenSettings }} />
          {live && <div className="pb-live">{live}</div>}

          <div className="pb-now">
            <Cover paper={paper} />
            <div className="pb-now-text">
              <span className="pb-section one-line" title={section}>{section}</span>
              <span className="pb-left one-line">
                {left}
                <span className="transport-voice">{voice}</span>
              </span>
            </div>
          </div>

          {isLine && (
            <>
              <button type="button" className="pb-unfold" onClick={unfold} aria-label={`${left}. Show all controls`}>
                <span className="one-line">{isBuffering ? voice : left}</span>
              </button>
              <Return player={player} hasJumped={Boolean(leftAt)} wayBack={wayBack} />
            </>
          )}

          <Timeline player={player} paper={paper} section={section} />

          <button
            type="button"
            className="pb-tool transport-speed"
            onClick={() => onChangePlaybackRate(SPEEDS[(SPEEDS.indexOf(playbackRate) + 1) % SPEEDS.length])}
            aria-label={`Speed ${playbackRate} times. Tap to change.`}
            title="Speed"
          >
            {playbackRate}×
          </button>

          <div className="transport-main">
            <button
              type="button"
              className="pb-tool pb-passage"
              onClick={() => player.seekTo(segmentIndex - 1)}
              disabled={segmentIndex === 0}
              aria-label="Previous passage"
              title="Previous passage (←)"
            >
              <SkipBack size={19} fill="currentColor" strokeWidth={1.8} />
            </button>
            <button type="button" className="pb-tool skip-btn" onClick={() => player.skipBy(-SKIP_MS)} aria-label="Back 15 seconds" title="Back 15 seconds">
              <RotateCcw size={29} strokeWidth={1.6} />
              <span aria-hidden="true">15</span>
            </button>
            <button type="button" id="play-pause-btn" className="play-btn" onClick={player.toggle} aria-label={isPlaying ? 'Pause' : 'Play'} title={`${isPlaying ? 'Pause' : 'Play'} (space)`}>
              <svg className="pb-ring" viewBox="0 0 48 48" aria-hidden="true">
                <circle cx="24" cy="24" r="22" pathLength={1} />
                <circle cx="24" cy="24" r="22" pathLength={1} strokeDasharray={`${totalMs ? currentMs / totalMs : 0} 1`} />
              </svg>
              {isBuffering ? (
                <Loader2 size={24} className="spin" />
              ) : isPlaying ? (
                <Pause size={24} fill="currentColor" strokeWidth={1} />
              ) : (
                <Play size={24} fill="currentColor" strokeWidth={1} className="pb-play-icon" />
              )}
            </button>
            <button type="button" className="pb-tool skip-btn" onClick={() => player.skipBy(SKIP_MS)} aria-label="Forward 15 seconds" title="Forward 15 seconds">
              <RotateCw size={29} strokeWidth={1.6} />
              <span aria-hidden="true">15</span>
            </button>
            <button
              type="button"
              className="pb-tool pb-passage"
              onClick={() => player.seekTo(segmentIndex + 1)}
              disabled={segmentIndex >= paper.segments.length - 1}
              aria-label="Next passage"
              title="Next passage (→)"
            >
              <SkipForward size={19} fill="currentColor" strokeWidth={1.8} />
            </button>
          </div>

          <div className="pb-tools">
            {voiceNote && <span className="pb-slot-note">{voiceNote.button}</span>}
            <button
              ref={chatButton}
              type="button"
              className="pb-tool pb-chat-button"
              aria-expanded={chatOpen}
              aria-label={hasNews ? 'Chat, new answer' : 'Chat about this paper'}
              title="Chat about this paper"
              onClick={() => openChat(!chatOpen)}
            >
              <MessageCircle size={21} />
              {hasNews && <i className="pb-news" />}
            </button>
            {call && <span className="pb-slot-call">{call.button}</span>}
            <QueueButton className="pb-tool" />
            <button type="button" className="pb-tool pb-size" onClick={resize} aria-label={isSmall ? 'Larger play bar' : 'Smaller play bar'} title={isSmall ? 'Larger' : 'Smaller'}>
              {isSmall ? <Maximize2 size={17} /> : <Minimize2 size={17} />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const spotStyle = ({ x, y }: Spot, like?: HTMLElement | null) =>
  ({ '--x': x, '--y': y, '--pb-width': like && `${like.offsetWidth}px`, height: like?.offsetHeight }) as React.CSSProperties;

/** The one way back in the line: first to the voice, then to where the voice was before a jump. */
function Return({ player, hasJumped, wayBack }: { player: PaperPlayer; hasJumped: boolean; wayBack?: WayBack | null }) {
  if (wayBack) {
    const Arrow = wayBack.away === 'below' ? ArrowDown : ArrowUp;
    return (
      <button type="button" className="pb-return" onClick={wayBack.returnToVoice} aria-label="Back to the voice">
        <Arrow size={15} />
        Voice
      </button>
    );
  }
  if (!hasJumped) return null;
  return (
    <button type="button" className="pb-return" onClick={player.goBack} aria-label="Back to where I was">
      <Undo2 size={15} />
      Go back
    </button>
  );
}

/** What the player has to say, one thing at a time. */
function Notices({
  player,
  notice,
  isJump,
  isLine,
  source,
  isPlaying,
  onOpenSettings,
}: {
  player: PaperPlayer;
  notice: string | null;
  isJump: boolean;
  isLine: boolean;
  source: string;
  isPlaying: boolean;
  onOpenSettings: () => void;
}) {
  const [tipDismissed, setTipDismissed] = useState(() => localStorage.getItem(LOCK_TIP_KEY) === '1');
  const isTouch = useMemo(() => window.matchMedia('(pointer: coarse)').matches, []);
  const close = (label: string, onClick: () => void) => (
    <button type="button" className="pb-tool" onClick={onClick} aria-label={label}>
      <X size={16} />
    </button>
  );
  if (notice) {
    return (
      <div className="transport-notice" role="status">
        <span>{notice}</span>
        {close('Dismiss message', player.dismissNotice)}
      </div>
    );
  }
  // The line has its own way back, and is too small for tips
  if (isLine) return null;
  if (isJump) {
    return (
      <div className="transport-notice" role="status">
        <span>You jumped away.</span>
        <button type="button" className="btn btn-sm" onClick={player.goBack}>
          Back to where I was
        </button>
        {close('Stay here', player.forgetJump)}
      </div>
    );
  }
  if (tipDismissed || !isTouch || source !== 'browser' || !isPlaying) return null;
  return (
    <div className="transport-notice" role="status">
      <span>The device voice stops when your phone locks. Studio voice keeps playing.</span>
      <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
        Add key
      </button>
      {close('Dismiss message', () => {
        setTipDismissed(true);
        localStorage.setItem(LOCK_TIP_KEY, '1');
      })}
    </div>
  );
}

/** Space plays and pauses, and the arrow keys move by passage, unless something is being typed. */
function useShortcuts(player: PaperPlayer) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable) return;
      if (target.closest('dialog')) return;
      const by = { ArrowLeft: -1, ArrowRight: 1 }[e.code];
      if (e.code === 'Space') player.toggle();
      else if (by) player.seekTo(player.getSnapshot().segmentIndex + by);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [player]);
}
