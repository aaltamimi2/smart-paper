import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PaperAudioRecord, PaperDocument, ReadingPosition } from '../../types/paper';
import { passageAt } from '../reader/document';
import { bindMediaSession } from './mediaSession';
import { PaperPlayer, type PlayerSnapshot } from './PaperPlayer';

interface UsePaperPlayerOptions {
  paper: PaperDocument | null;
  /** Where the reader left the paper */
  start: ReadingPosition;
  /** Audio stored with the paper, by passage id. Without its sound, a record gives the length and word times. */
  audioMap: Record<string, PaperAudioRecord>;
  rate: number;
  /** Whether recorded audio is available, as opposed to only the device voice */
  recorded: boolean;
  /** Changing this discards audio made with the previous voice */
  voiceKey: string;
  loadAudio: (index: number) => Promise<PaperAudioRecord>;
  onSegmentChange: (index: number) => void;
  /** Returns true when another paper starts right after this one */
  onFinish: () => boolean;
}

/**
 * Creates one player for the open paper. Call it above every view of the paper, so that switching
 * views does not interrupt the voice.
 */
export function usePaperPlayer(options: UsePaperPlayerOptions): PaperPlayer | null {
  const [made, setMade] = useState<{ paperId: string; player: PaperPlayer } | null>(null);
  const latest = useRef(options);
  latest.current = options;
  const { paper, audioMap, rate, recorded, voiceKey } = options;
  const paperId = paper?.id;
  const appliedVoice = useRef('');
  // Until the effect below has run, the player still belongs to the previous paper.
  const player = made && made.paperId === paperId ? made.player : null;

  // One element for every paper: a locked phone lets an element that is playing carry on with another
  // file, but does not let a new element start.
  const audioRef = useRef<HTMLAudioElement | null>(null);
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
      loadAudio: (i) => latest.current.loadAudio(i),
      onSegmentChange: (i) => latest.current.onSegmentChange(i),
      passageAt: (page) => (latest.current.paper ? passageAt(latest.current.paper, page) : null),
      onFinish: () => latest.current.onFinish(),
    });
    appliedVoice.current = `${opts.voiceKey}|${opts.recorded}`;
    const unbind = bindMediaSession(next, audio, opts.paper);
    setMade({ paperId: opts.paper.id, player: next });
    return () => {
      unbind();
      next.destroy();
      setMade(null);
    };
  }, [paperId]);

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

  useKeepScreenOn(player);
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

/** Every detail of playback. Updates many times a second, so prefer useCurrentWord in large views. */
export function usePlaybackPosition(player: PaperPlayer): PlayerSnapshot {
  return useSyncExternalStore(player.subscribe, player.getSnapshot);
}

/** The passage and word being spoken. Updates only when one of them changes. */
export function useCurrentWord(player: PaperPlayer): { segmentIndex: number; wordIndex: number } {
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

/** The passage the reader is at: the one before their eyes when they scrolled away from the voice, or else the voice's. */
export function passageInView(player: PaperPlayer): number {
  const { inView, segmentIndex } = player.getSnapshot();
  return inView ?? segmentIndex;
}

export function usePassageInView(player: PaperPlayer): number {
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

/** The device voice falls silent when the phone locks, so stop the screen from locking by itself. */
function useKeepScreenOn(player: PaperPlayer | null): void {
  const needed = useSyncExternalStore(player?.subscribe ?? noSubscription, () => {
    const s = player?.getSnapshot();
    return Boolean(s?.isPlaying && s.source === 'browser');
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
