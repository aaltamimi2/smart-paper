import type { PaperDocument } from '../../types/paper';
import { isAppleMobile } from './appleMobile.ts';
import type { PaperPlayer } from './PaperPlayer';

export const SKIP_MS = 15_000;

/*
 * What the lock screen is told also goes to Bluetooth headphones and cars, and some of them stutter when they are told
 * something every second. The lock screen has a clock of its own, so it only hears of what that can't know.
 */

/** How far its clock may be off before it is told the place again */
const OFF_BY_MS = 2500;
/** A paper gets a little longer or shorter with every recording that arrives */
const LENGTH_OFF_BY_MS = 15_000;
/** Its clock runs on while the voice waits for a recording */
const WAITING_EVERY_MS = 10_000;
const LOOK_EVERY_MS = 1000;

/** Whose the lock screen is. The one that lets go of it must not take it from the one that came after. */
let holder: PaperPlayer | null = null;

/** Connects the player to the lock screen, headphone buttons and car controls. */
export function bindMediaSession(
  player: PaperPlayer,
  audio: HTMLAudioElement,
  paper: PaperDocument
): () => void {
  if (!('mediaSession' in navigator)) return () => {};
  const session = navigator.mediaSession;
  holder = player;

  const handle = (action: MediaSessionAction, fn: MediaSessionActionHandler | null) => {
    try {
      session.setActionHandler(action, fn);
    } catch {
      // This browser does not support the action.
    }
  };

  const step = (by: number) => player.seekTo(player.getSnapshot().segmentIndex + by);

  // iPhones ignore handlers that were set before the audio became "now playing", so this runs again
  // every time playback starts.
  const register = () => {
    handle('play', () => player.play());
    handle('pause', () => player.pause());
    handle('seekbackward', (d) => player.skipBy(-(d.seekOffset ?? SKIP_MS / 1000) * 1000));
    handle('seekforward', (d) => player.skipBy((d.seekOffset ?? SKIP_MS / 1000) * 1000));
    handle('seekto', (d) => {
      if (typeof d.seekTime === 'number') player.seekToTimeline(d.seekTime * 1000);
    });
    // iPhones show either track buttons or skip buttons, and skipping by time suits reading better.
    if (!isAppleMobile()) {
      handle('previoustrack', () => step(-1));
      handle('nexttrack', () => step(1));
    }
  };

  let shownArtist: string | null = null;
  let lookedAt = -Infinity;
  let told: { at: number; currentMs: number; totalMs: number; rate: number; isPlaying: boolean } | null = null;
  const sync = () => {
    const { segmentIndex, isPlaying, isBuffering } = player.getSnapshot();
    // Most passages are in the same section as the one before
    const artist = paper.segments[segmentIndex]?.chapterTitle || paper.authors;
    if (artist !== shownArtist) {
      shownArtist = artist;
      session.metadata = new MediaMetadata({
        title: paper.title,
        artist,
        album: 'Smart Paper',
        artwork: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
      });
    }
    const now = performance.now();
    const { rate } = player;
    const isAsTold = told?.isPlaying === isPlaying && told.rate === rate;
    if (isAsTold && isPlaying && now - lookedAt < LOOK_EVERY_MS) return;
    lookedAt = now;
    const { currentMs, totalMs } = player.getTimeline();
    if (told && isAsTold) {
      const since = now - told.at;
      const isOff = Math.abs(currentMs - told.currentMs - (isPlaying ? since * rate : 0)) > OFF_BY_MS && !(isBuffering && since < WAITING_EVERY_MS);
      if (!isOff && Math.abs(totalMs - told.totalMs) < LENGTH_OFF_BY_MS) return;
    }
    if (told?.isPlaying !== isPlaying) session.playbackState = isPlaying ? 'playing' : 'paused';
    told = { at: now, currentMs, totalMs, rate, isPlaying };
    try {
      session.setPositionState({
        duration: totalMs / 1000,
        position: Math.min(currentMs, totalMs) / 1000,
        playbackRate: rate,
      });
    } catch {
      // Older browsers have no position on the lock screen.
    }
  };

  /** With a new file a phone may forget what it was told, and that comes once in some minutes */
  const tellAgain = () => {
    register();
    shownArtist = told = null;
    sync();
  };

  register();
  sync();
  audio.addEventListener('playing', tellAgain);
  const unsubscribe = player.subscribe(sync);

  return () => {
    unsubscribe();
    audio.removeEventListener('playing', tellAgain);
    if (holder !== player) return;
    holder = null;
    const actions: MediaSessionAction[] = [
      'play', 'pause', 'seekbackward', 'seekforward', 'seekto', 'previoustrack', 'nexttrack',
    ];
    actions.forEach((a) => handle(a, null));
    session.metadata = null;
    session.playbackState = 'none';
  };
}
