import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { Loader2, MessageCircle, SkipBack, SkipForward, X } from 'lucide-react';
import type { LeftPlace, PaperDocument } from '../../types/paper';
import { SKIP_MS } from '../../lib/playback/mediaSession';
import type { PaperPlayer, Reading } from '../../lib/playback/PaperPlayer';
import { passageInView, usePlaybackPosition } from '../../lib/playback/usePaperPlayer';
import type { AskedTopic } from '../../lib/reader/asked';
import { Cover } from '../site/Cover';
import { QueueButton } from '../site/queue';
import { ChatPanel, type ChatPanelProps } from './ChatPanel';
import { PauseIcon, PlayIcon, SkipIcon } from './icons';
import { Timeline } from './Timeline';
import { SpeedButton } from './Speed';
import { useBarHeight } from './useBarHeight';
import { useKeyboardInset } from './useKeyboardInset';
import '../chat.css';
import './playbar.css';

export interface PlayBarProps {
  player: PaperPlayer;
  paper: PaperDocument;
  playbackRate: number;
  onChangePlaybackRate: (rate: number) => void;
  onOpenSettings: () => void;
  chat: Pick<ChatPanelProps, 'notebook' | 'sent' | 'setSent' | 'literature' | 'figureAt' | 'onAsk' | 'onShow' | 'onOpenExchange' | 'onOpenSource' | 'onKeep' | 'door'>;
  call?: BarExtra;
  voiceNote?: BarExtra;
  /** The explainer film, while it is on the screen: its voice, its beats as a paper, and where they are in the real one */
  film?: { player: PaperPlayer; text: PaperDocument; guide: Reading };
  /** There is nothing on the screen to play, as before a video is made */
  isIdle?: boolean;
  /** Where the page puts what it has to say, such as that a note was deleted. It goes before the player's own notices. */
  saidRef?: Ref<HTMLDivElement>;
}

/** Something else to do while listening: a button beside the chat's, and a strip that stays in the bar while it goes on */
interface BarExtra {
  button: ReactNode;
  live?: ReactNode;
}

const LOCK_TIP_KEY = 'smart_paper_lock_tip_dismissed';

/** Playback and chat for the open paper, in one low bar along the bottom of the screen. The page ends above it. */
export function PlayBar({ player: ownPlayer, paper, playbackRate, onChangePlaybackRate, onOpenSettings, chat, call, voiceNote, film, isIdle = false, saidRef }: PlayBarProps) {
  const player = film?.player ?? ownPlayer;
  const text = film?.text ?? paper;
  /** Questions are about the paper, also while the film plays */
  const reading = film?.guide ?? ownPlayer;
  const areaRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  useBarHeight(barRef);
  useKeyboardInset(areaRef);
  useShortcuts(player, !isIdle);

  const { segmentIndex, isPlaying, isBuffering, source, notice, leftAt } = usePlaybackPosition(player);
  const { door } = chat;
  const chatOpen = door.isOpen;
  /** What an answer that arrived meanwhile is about */
  const [news, setNews] = useState<AskedTopic | null>(null);
  const hasNews = Boolean(news);
  const chatButton = useRef<HTMLButtonElement | null>(null);
  const openChat = (open: boolean) => {
    if (!open) door.close();
    else if (door.isOnPage) door.openAt(news ?? { segmentIndex: passageInView(reading) });
    else door.open();
    if (!open) chatButton.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (chatOpen) setNews(null);
  }, [chatOpen]);
  // Opened in the Watch view, it goes on at the passage that the page shows
  const needsTopic = chatOpen && door.isOnPage && !door.topic;
  const { openAt } = door;
  useEffect(() => {
    if (needsTopic) openAt({ segmentIndex: passageInView(reading) });
  }, [needsTopic, openAt, reading]);

  const section = text.segments[segmentIndex]?.chapterTitle || paper.title;
  const voice = source === 'browser' ? 'Device voice' : paper.isSample ? 'Sample voice' : 'Studio voice';
  const live = call?.live ?? voiceNote?.live;

  return (
    <div ref={areaRef} className="pb-area">
      <div ref={barRef} className="transport-bar" role="group" aria-label="Playback" data-chat={(chatOpen && !door.isOnPage) || undefined}>
        <ChatPanel
          key={paper.id}
          {...chat}
          paper={paper}
          player={reading}
          onOpenSettings={onOpenSettings}
          onNews={setNews}
          onClose={() => openChat(false)}
        />

        <div className="pb-deck">
          <div ref={saidRef} className="pb-said" />
          <Notices {...{ player, notice, leftAt, source, isPlaying, onOpenSettings }} />
          {live && <div className="pb-live">{live}</div>}

          <div className="pb-now">
            <Cover paper={paper} />
            <div className="pb-now-text">
              <span className="pb-section one-line" title={section}>{section}</span>
              {!isIdle && <span className="transport-voice one-line">{isBuffering ? 'Preparing…' : voice}</span>}
            </div>
          </div>

          {!isIdle && (
            <>
              <Timeline player={player} paper={text} section={section} rate={playbackRate} isBuffering={isBuffering} />

              <div className="transport-main">
                <button
                  type="button"
                  className="pb-tool pb-passage"
                  onClick={() => player.seekTo(segmentIndex - 1)}
                  disabled={segmentIndex === 0}
                  aria-label="Previous passage"
                  title="Previous passage (←)"
                >
                  <SkipBack size={17} fill="currentColor" />
                </button>
                <button type="button" className="pb-tool skip-btn" onClick={() => player.skipBy(-SKIP_MS)} aria-label="Back 15 seconds" title="Back 15 seconds">
                  <SkipIcon to="back" seconds={SKIP_MS / 1000} />
                </button>
                <button type="button" id="play-pause-btn" className="pb-tool play-btn" onClick={player.toggle} aria-label={isPlaying ? 'Pause' : 'Play'} title={`${isPlaying ? 'Pause' : 'Play'} (space)`}>
                  {isBuffering ? <Loader2 className="spin" strokeWidth={2.6} /> : isPlaying ? <PauseIcon /> : <PlayIcon />}
                </button>
                <button type="button" className="pb-tool skip-btn" onClick={() => player.skipBy(SKIP_MS)} aria-label="Forward 15 seconds" title="Forward 15 seconds">
                  <SkipIcon to="forward" seconds={SKIP_MS / 1000} />
                </button>
                <button
                  type="button"
                  className="pb-tool pb-passage"
                  onClick={() => player.seekTo(segmentIndex + 1)}
                  disabled={segmentIndex >= text.segments.length - 1}
                  aria-label="Next passage"
                  title="Next passage (→)"
                >
                  <SkipForward size={17} fill="currentColor" />
                </button>
              </div>
            </>
          )}

          <div className="pb-tools">
            {!isIdle && <SpeedButton rate={playbackRate} onChange={onChangePlaybackRate} />}
            <QueueButton className="pb-tool" />
          </div>
          <div className="pb-tools pb-ask">
            {voiceNote?.button}
            <button
              ref={chatButton}
              type="button"
              className="pb-tool pb-chat-button"
              aria-expanded={chatOpen}
              aria-label={hasNews ? 'Chat, new answer' : 'Chat about this paper'}
              title="Chat about this paper"
              onClick={() => openChat(!chatOpen)}
            >
              <MessageCircle />
              {hasNews && <i className="pb-news" />}
            </button>
            {call?.button}
          </div>
        </div>
      </div>
    </div>
  );
}

/** What the player has to say, one thing at a time. */
function Notices({
  player,
  notice,
  leftAt,
  source,
  isPlaying,
  onOpenSettings,
}: {
  player: PaperPlayer;
  notice: string | null;
  leftAt: LeftPlace | null;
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
  const message = notice && (
    <div className="transport-notice" role="status">
      <span>{notice}</span>
      {close('Dismiss message', player.dismissNotice)}
    </div>
  );
  if (leftAt) {
    const isStart = !leftAt.elsewhere && leftAt.segmentIndex === 0 && leftAt.word === 0;
    const [text, go] = leftAt.elsewhere
      ? ['You were somewhere else in this paper on another device.', 'Go there']
      : isStart
        ? ['Started here.', 'Start from the beginning']
        : ['You jumped away.', 'Back to where I was'];
    return (
      <div className="pb-notices">
        <div className="transport-notice" role="status">
          <span>{text}</span>
          <button type="button" className="btn btn-sm" onClick={player.goBack}>
            {go}
          </button>
          {close('Stay here', player.forgetJump)}
        </div>
        {message}
      </div>
    );
  }
  if (message) return message;
  if (tipDismissed || !isTouch || source !== 'browser' || !isPlaying) return null;
  return (
    <div className="transport-notice is-tip" role="status">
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

/** Space plays and pauses, and the arrow keys move by passage, unless something is being typed or the keyboard is on a button. */
function useShortcuts(player: PaperPlayer, isOn: boolean) {
  useEffect(() => {
    if (!isOn) return;
    // Asked when it gets the focus: after the first key, a button that was clicked matches too
    let reached: EventTarget | null = null;
    const onFocus = ({ target }: FocusEvent) => {
      reached = target instanceof Element && target.matches(':is(button, summary):focus-visible') ? target : null;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable) return;
      if (target.closest('dialog')) return;
      if (e.code === 'Space' && target === reached) return;
      const by = { ArrowLeft: -1, ArrowRight: 1 }[e.code];
      if (e.code === 'Space') {
        if (!e.repeat) player.toggle();
      } else if (by) player.seekTo(player.getSnapshot().segmentIndex + by);
      else return;
      e.preventDefault();
    };
    window.addEventListener('focusin', onFocus);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('focusin', onFocus);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [player, isOn]);
}
