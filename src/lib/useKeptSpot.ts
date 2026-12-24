import { useCallback, useEffect, useRef } from 'react';
import type { PaperDocument } from '../types/paper';
import { updatePaperProgress } from './paperStore';
import type { PaperPlayer } from './playback/PaperPlayer';
import { keepOnDevice, onOtherTab, readPosition, SpotKeeper } from './position';

/**
 * Keeps the reader's place in the open paper, on this device and in the library, and moves the paper
 * when they have read on somewhere else. Returns what to call with papers fresh from the library.
 */
export function useKeptSpot(
  player: PaperPlayer | null,
  paper: PaperDocument | null,
  isSignedIn: boolean
): (saved: PaperDocument[]) => void {
  const paperId = paper?.id;
  const inLibrary = useRef(false);
  inLibrary.current = isSignedIn && !paper?.isSample;
  const offer = useRef<(value: unknown) => void>(() => {});

  useEffect(() => {
    if (!player || !paperId) return;
    const keeper = new SpotKeeper({
      opened: player.openedAt,
      toDevice: (position) => keepOnDevice(paperId, position),
      toLibrary: (position) => {
        // Without a signal the device's copy is sent the next time the library loads
        if (inLibrary.current) updatePaperProgress(paperId, position).catch(() => {});
      },
    });
    let isMoving = false;
    const follow = () => {
      if (isMoving) return;
      const { segmentIndex, wordIndex, isPlaying, page } = player.getSnapshot();
      keeper.follow(segmentIndex, wordIndex, isPlaying);
      keeper.lookAt(page);
    };
    const unsubscribe = player.subscribe(follow);

    offer.current = (value) => {
      const theirs = readPosition(value);
      if (!theirs || !keeper.offer(theirs)) return;
      isMoving = true;
      player.goTo(theirs);
      isMoving = false;
    };
    const forgetTabs = onOtherTab(paperId, (value) => offer.current(value));

    // Phones often end a page without another word once it is out of sight
    const leave = () => {
      if (document.hidden) keeper.write();
    };
    const write = () => keeper.write();
    document.addEventListener('visibilitychange', leave);
    window.addEventListener('pagehide', write);
    return () => {
      keeper.write();
      offer.current = () => {};
      unsubscribe();
      forgetTabs();
      document.removeEventListener('visibilitychange', leave);
      window.removeEventListener('pagehide', write);
    };
  }, [paperId, player]);

  return useCallback(
    (saved) => offer.current(saved.find((p) => p.id === paperId)?.position),
    [paperId]
  );
}
