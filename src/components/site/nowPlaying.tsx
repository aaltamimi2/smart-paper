import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import type { PaperDocument } from '../../types/paper';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { paperProgress, type PaperProgress } from '../../lib/paperView';

interface NowPlaying {
  paperId: string | null;
  player: PaperPlayer | null;
  /** Plays or pauses a paper, or plays it from a given passage. Call it from a tap. */
  onListen: (paper: PaperDocument, segmentIndex?: number) => void;
}

export const NowPlayingContext = createContext<NowPlaying>({
  paperId: null,
  player: null,
  onListen: () => {},
});

const noSubscription = () => () => {};

export interface PaperPlayback extends PaperProgress {
  isPlaying: boolean;
  onListen: NowPlaying['onListen'];
}

/** Where a paper stands: live from the player when it is the open one, else as saved. */
export function usePaperPlayback(paper: PaperDocument): PaperPlayback {
  const now = useContext(NowPlayingContext);
  const player = now.paperId === paper.id ? now.player : null;
  const subscribe = player?.subscribe ?? noSubscription;
  const isPlaying = useSyncExternalStore(subscribe, () => player?.getSnapshot().isPlaying ?? false);
  const index = useSyncExternalStore(
    subscribe,
    () => player?.getSnapshot().segmentIndex ?? paper.progressSegmentIndex
  );
  // Rounded to a second, so a card redraws once a second and not on every spoken word.
  const readSeconds = useCallback(
    () => (player ? Math.floor(player.getTimeline().currentMs / 1000) : -1),
    [player]
  );
  const seconds = useSyncExternalStore(subscribe, readSeconds);

  const saved = paperProgress(paper, index);
  if (!player || seconds < 0) return { ...saved, isPlaying, onListen: now.onListen };
  const totalMs = player.getTimeline().totalMs;
  const leftMs = Math.max(0, totalMs - seconds * 1000);
  return {
    ...saved,
    totalMs,
    leftMs,
    fraction: totalMs ? 1 - leftMs / totalMs : 0,
    state: saved.state === 'new' && seconds > 0 ? 'started' : saved.state,
    isPlaying,
    onListen: now.onListen,
  };
}
