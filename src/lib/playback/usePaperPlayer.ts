import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PaperAudioRecord, PaperDocument, ReadingPosition } from '../../types/paper';
import { passageAt } from '../reader/document';
import { bindMediaSession } from './mediaSession';
import { PaperPlayer, type PlayerSnapshot, type Reading, type ShownPlayer } from './PaperPlayer';

interface UsePaperPlayerOptions {
  paper: PaperDocument | null;
  /** Where the reader left the paper */
  start: ReadingPosition;
  /** Audio stored with the paper, by passage id. Without its sound, a record gives the length. */
  audioMap: Record<string, PaperAudioRecord>;
  rate: number;
  /** Whether recorded audio is available, as opposed to only the device voice */
  recorded: boolean;
  /** Changing this discards audio made with the previous voice */
  voiceKey: string;
  loadAudio: (index: number, isAwaited: boolean) => Promise<PaperAudioRecord>;
  onSegmentChange: (index: number) => void;
  /** Returns true when another paper starts right after this one */
  onFinish: () => boolean;
  /** What tells this voice from others for the same paper, such as that of its film */
  name?: string;
  /** False while another voice has the lock screen and the headphone buttons */
  isCurrent: boolean;
  /** Something moves on the screen while the voice speaks, so the screen stays on */
  isWatched?: boolean;
  /** How far ahead of the voice audio is made */
  aheadMs?: number;
}

/** A paper that was read again has other passages, and so another player */
const textName = ({ id, edition }: PaperDocument) => `${id} ${edition ?? 1}`;

/**
 * Creates one player for the open paper. Call it above every view of the paper, so that switching
 * views does not interrupt the voice.
 */
export function usePaperPlayer(options: UsePaperPlayerOptions): PaperPlayer | null {
  const [made, setMade] = useState<{ name: string; player: PaperPlayer } | null>(null);
  const latest = useRef(options);
  latest.current = options;
  const { paper, audioMap, rate, recorded, voiceKey, isCurrent, isWatched = false } = options;
  const name = paper ? (options.name ?? textName(paper)) : undefined;
  const appliedVoice = useRef('');
  // Until the effect below has run, the player still belongs to the previous paper.
  const player = made && made.name === name ? made.player : null;

  // One element for every paper: a locked phone lets an element that is playing carry on with another
  // file, but does not let a new element start.
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const lockScreen = useRef<{ hold: () => void; letGo: () => void } | null>(null);
  useEffect(
    () => () => {
      audioRef.current?.remove();
      audioRef.current = null;
    },
    []
  );

  useEffect(() => {
    const opts = latest.current;
    if (!opts.paper) {
      audioRef.current?.pause();
      return;
    }
    const audio = (audioRef.current ??= createAudio());

    // Keeps iPhones playing through the lock screen and the silent switch.
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    // During a call the microphone needs a mode of its own, which this one would end.
    if (nav.audioSession && nav.audioSession.type !== 'play-and-record') nav.audioSession.type = 'playback';

    const next = new PaperPlayer(audio, {
      segments: opts.paper.segments,
      start: opts.start,
      rate: opts.rate,
      recorded: opts.recorded,
      loadAudio: (i, isAwaited) => latest.current.loadAudio(i, isAwaited),
      onSegmentChange: (i) => latest.current.onSegmentChange(i),
      passageAt: (page) => (latest.current.paper ? passageAt(latest.current.paper, page) : null),
      onFinish: () => latest.current.onFinish(),
      aheadMs: opts.aheadMs,
    });
    appliedVoice.current = `${opts.voiceKey}|${opts.recorded}`;
    const about = opts.paper;
    let letGo: (() => void) | null = null;
    const screen = {
      hold: () => (letGo ??= bindMediaSession(next, audio, about)),
      letGo: () => {
        letGo?.();
        letGo = null;
      },
    };
    lockScreen.current = screen;
    if (opts.isCurrent) screen.hold();
    setMade({ name: opts.name ?? textName(about), player: next });
    return () => {
      screen.letGo();
      lockScreen.current = null;
      next.destroy();
      setMade(null);
    };
  }, [name]);

  useEffect(() => {
    if (isCurrent) lockScreen.current?.hold();
    else lockScreen.current?.letGo();
  }, [isCurrent, player]);

  useEffect(() => {
    const voice = `${voiceKey}|${recorded}`;
    if (!player || appliedVoice.current === voice) return;
    appliedVoice.current = voice;
    player.resetAudio(recorded);
  }, [player, voiceKey, recorded]);

  useEffect(() => {
    player?.addRecords(Object.values(audioMap));
  }, [player, audioMap]);

  useEffect(() => {
    player?.setRate(rate);
  }, [player, rate]);

  useKeepScreenOn(player, isWatched);
  useOneVoice(player);
  return player;
}

function createAudio(): HTMLAudioElement {
  const audio = document.createElement('audio');
  audio.preload = 'auto';
  audio.setAttribute('playsinline', '');
  audio.hidden = true;
  document.body.appendChild(audio);
  return audio;
}

const noSubscription = () => () => {};

/** In this time the line through a paper of ordinary length moves less than a pixel. The clocks show whole seconds. */
const POSITION_STEP_MS = 250;

/** Whether nothing of a snapshot changed but a little of the time that has passed in the passage */
function isAlmost(was: PlayerSnapshot, now: PlayerSnapshot): boolean {
  if (!now.isPlaying || now.isBuffering) return false;
  if (Math.floor(was.elapsedMs / POSITION_STEP_MS) !== Math.floor(now.elapsedMs / POSITION_STEP_MS)) return false;
  return (Object.keys(now) as (keyof PlayerSnapshot)[]).every((key) => key === 'elapsedMs' || key === 'wordIndex' || was[key] === now[key]);
}

/**
 * Every detail of playback, for what shows how far it is. While the voice speaks the time comes in steps, since
 * drawing the play bar again for each frame costs more than all else that happens while a paper is read. For the
 * word being spoken there is useCurrentWord.
 */
export function usePlaybackPosition(player: ShownPlayer): PlayerSnapshot {
  const last = useRef<PlayerSnapshot | null>(null);
  const read = useCallback(() => {
    const now = player.getSnapshot();
    if (!last.current || !isAlmost(last.current, now)) last.current = now;
    return last.current;
  }, [player]);
  return useSyncExternalStore(player.subscribe, read);
}

export const useIsPlaying = (player: ShownPlayer): boolean => useSyncExternalStore(player.subscribe, () => player.getSnapshot().isPlaying);

/** The passage and word being spoken. Updates only when one of them changes. */
export function useCurrentWord(player: ShownPlayer): { segmentIndex: number; wordIndex: number } {
  const last = useRef({ segmentIndex: -1, wordIndex: -1 });
  const read = useCallback(() => {
    const { segmentIndex, wordIndex } = player.getSnapshot();
    if (last.current.segmentIndex !== segmentIndex || last.current.wordIndex !== wordIndex) {
      last.current = { segmentIndex, wordIndex };
    }
    return last.current;
  }, [player]);
  return useSyncExternalStore(player.subscribe, read);
}

/** The passage being spoken. Views that hold the whole paper follow this one, so they aren't drawn again at every word. */
export function useCurrentPassage(player: ShownPlayer): number {
  return useSyncExternalStore(player.subscribe, () => player.getSnapshot().segmentIndex);
}

/** The word being spoken of one passage, or -1 while the voice is at another. Updates only while it is at this one. */
export function useWordIn(player: ShownPlayer, index: number): number {
  return useSyncExternalStore(player.subscribe, () => {
    const { segmentIndex, wordIndex } = player.getSnapshot();
    return segmentIndex === index ? wordIndex : -1;
  });
}

/** The passage the reader is at: the one before their eyes when they scrolled away from the voice, or else the voice's. */
export function passageInView(player: Reading): number {
  const { inView, segmentIndex } = player.getSnapshot();
  return inView ?? segmentIndex;
}

export function usePassageInView(player: Reading): number {
  return useSyncExternalStore(player.subscribe, () => passageInView(player));
}

/** Pressing play here stops the voice in every other tab. */
function useOneVoice(player: PaperPlayer | null): void {
  useEffect(() => {
    if (!player || !('BroadcastChannel' in window)) return;
    const tabs = new BroadcastChannel('smart_paper_playing');
    tabs.onmessage = () => player.pause();
    let wasPlaying = false;
    const unsubscribe = player.subscribe(() => {
      const { isPlaying } = player.getSnapshot();
      if (isPlaying && !wasPlaying) tabs.postMessage('playing');
      wasPlaying = isPlaying;
    });
    return () => {
      unsubscribe();
      tabs.close();
    };
  }, [player]);
}

/** The device voice falls silent when the phone locks, so stop the screen from locking by itself. So does someone who watches. */
function useKeepScreenOn(player: PaperPlayer | null, isWatched: boolean): void {
  const needed = useSyncExternalStore(player?.subscribe ?? noSubscription, () => {
    const s = player?.getSnapshot();
    return Boolean(s?.isPlaying && (isWatched || s.source === 'browser'));
  });
  useEffect(() => {
    if (!needed || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const request = async () => {
      if (document.hidden) return;
      try {
        const next = await navigator.wakeLock.request('screen');
        if (done) void next.release();
        else lock = next;
      } catch {
        // Refused, for example in low-power mode.
      }
    };
    void request();
    document.addEventListener('visibilitychange', request);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', request);
      void lock?.release();
    };
  }, [needed]);
}
