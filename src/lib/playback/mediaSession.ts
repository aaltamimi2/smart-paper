import type { PaperDocument } from '../../types/paper';
import type { PaperPlayer } from './PaperPlayer';

export const SKIP_MS = 15_000;

function isAppleMobile(): boolean {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

/** Connects the player to the lock screen, headphone buttons and car controls. */
export function bindMediaSession(
  player: PaperPlayer,
  audio: HTMLAudioElement,
  paper: PaperDocument
): () => void {
  if (!('mediaSession' in navigator)) return () => {};
  const session = navigator.mediaSession;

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

  let shownIndex = -1;
  let lastPosition = 0;
  let lastPlaying: boolean | null = null;
  const sync = () => {
    const snap = player.getSnapshot();
    if (snap.segmentIndex !== shownIndex) {
      shownIndex = snap.segmentIndex;
      session.metadata = new MediaMetadata({
        title: paper.title,
        artist: paper.segments[shownIndex]?.chapterTitle || paper.authors,
        album: 'Smart Paper',
        artwork: [{ src: '/icon-512.png', sizes: '512x512', type: 'image/png' }],
      });
    }
    const now = performance.now();
    if (snap.isPlaying === lastPlaying && now - lastPosition < 1000) return;
    lastPosition = now;
    lastPlaying = snap.isPlaying;
    session.playbackState = snap.isPlaying ? 'playing' : 'paused';
    const { currentMs, totalMs } = player.getTimeline();
    try {
      session.setPositionState({
        duration: totalMs / 1000,
        position: Math.min(currentMs, totalMs) / 1000,
        playbackRate: player.rate,
      });
    } catch {
      // Older browsers have no position on the lock screen.
    }
  };

  register();
  sync();
  audio.addEventListener('playing', register);
  const unsubscribe = player.subscribe(sync);

  return () => {
    unsubscribe();
    audio.removeEventListener('playing', register);
    const actions: MediaSessionAction[] = [
      'play', 'pause', 'seekbackward', 'seekforward', 'seekto', 'previoustrack', 'nexttrack',
    ];
    actions.forEach((a) => handle(a, null));
    session.metadata = null;
    session.playbackState = 'none';
  };
}
