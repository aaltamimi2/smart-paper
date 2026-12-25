import { useCallback, useEffect, useRef } from 'react';
import type { PaperDocument, ReadingPosition } from '../types/paper';
import { editionOf } from './again/version';
import { loadPosition, onSpotSaved, seeNewText, updatePaperProgress } from './paperStore';
import type { PaperPlayer } from './playback/PaperPlayer';
import { deviceCopy, keepOnDevice, onOtherTab, readPosition, SpotKeeper } from './position';

/** The library was asked for a newer place this recently, so it isn't asked again */
const ASKED_JUST_NOW_MS = 2000;

/**
 * Keeps the reader's place in the open paper, on this device and in the library, and moves the paper
 * when they have read on somewhere else.
 */
export function useKeptSpot(
  player: PaperPlayer | null,
  paper: PaperDocument | null,
  isSignedIn: boolean
): {
  /** Call with papers fresh from the library */
  arrived: (saved: PaperDocument[]) => void;
  /** Writes the place now, and answers what it is */
  write: () => ReadingPosition | null;
} {
  const paperId = paper?.id;
  const edition = paper ? editionOf(paper) : 1;
  const inLibrary = useRef(false);
  inLibrary.current = isSignedIn && !paper?.isSample;
  const offer = useRef<(value: unknown) => void>(() => {});
  const write = useRef<() => ReadingPosition | null>(() => null);

  useEffect(() => {
    if (!player || !paperId) return;
    const keeper = new SpotKeeper({
      opened: player.openedAt,
      isUnsent: deviceCopy(paperId)?.unsent,
      toDevice: (position) => keepOnDevice(paperId, position, inLibrary.current),
      toLibrary: (position) => {
        if (inLibrary.current) void updatePaperProgress(paperId, position);
      },
      onElsewhere: player.offerPlace,
    });
    let isMoving = false;
    let wasPlaying = player.getSnapshot().isPlaying;
    let askedAt = -Infinity;
    // A window can stay open for days while the paper is read on another device
    const ask = () => {
      if (!inLibrary.current || document.hidden || performance.now() - askedAt < ASKED_JUST_NOW_MS) return;
      askedAt = performance.now();
      // Without an answer now, the next save brings it
      loadPosition(paperId).then((newest) => offer.current(newest), () => {});
    };
    const follow = () => {
      if (isMoving) return;
      const { segmentIndex, wordIndex, isPlaying, page, leftAt } = player.getSnapshot();
      if (isPlaying && !wasPlaying) ask();
      wasPlaying = isPlaying;
      keeper.follow(segmentIndex, wordIndex, isPlaying);
      keeper.lookAt(page);
      keeper.leave(leftAt);
    };
    const unsubscribe = player.subscribe(follow);

    offer.current = (value) => {
      const theirs = readPosition(value);
      if (!theirs) return;
      // The paper was read again on another device, and what is open here is still the old text
      if (editionOf(theirs) !== edition) {
        if (inLibrary.current) seeNewText(paperId, theirs);
        return;
      }
      if (!keeper.offer(theirs)) return;
      isMoving = true;
      player.goTo(keeper.current);
      isMoving = false;
      follow();
    };
    write.current = () => {
      keeper.write();
      return keeper.current;
    };
    const forgetSaved = onSpotSaved(paperId, (at, answer) => {
      const moved = readPosition(answer.position);
      // It was written in the old text, just before this one was opened
      if (moved && editionOf(moved) === edition) return offer.current(answer.kept === false ? answer.before : moved);
      if (answer.kept !== false) keeper.wasSaved(at, answer.at);
      offer.current(answer.before);
    });
    const forgetTabs = onOtherTab(paperId, (value) => offer.current(value));

    // Phones often end a page without another word once it is out of sight
    const leave = () => (document.hidden ? keeper.write() : ask());
    const writeNow = () => keeper.write();
    document.addEventListener('visibilitychange', leave);
    window.addEventListener('pagehide', writeNow);
    window.addEventListener('focus', ask);
    ask();
    return () => {
      keeper.write();
      offer.current = () => {};
      write.current = () => null;
      unsubscribe();
      forgetTabs();
      forgetSaved();
      document.removeEventListener('visibilitychange', leave);
      window.removeEventListener('pagehide', writeNow);
      window.removeEventListener('focus', ask);
    };
  }, [edition, paperId, player]);

  const arrived = useCallback(
    (saved: PaperDocument[]) => offer.current(saved.find((p) => p.id === paperId)?.position),
    [paperId]
  );
  return { arrived, write: useCallback(() => write.current(), []) };
}
