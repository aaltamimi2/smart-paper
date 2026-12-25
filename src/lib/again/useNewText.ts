import { useEffect, useRef, type RefObject } from 'react';
import type { PaperDocument, ReadingPosition } from '../../types/paper';
import { hasUnfinishedInput } from '../homeScreen';
import type { PaperPlayer } from '../playback/PaperPlayer';
import { placeInNewText } from '../paperStore';
import { latestPosition } from '../position';
import { editionOf } from './version';

const LOOK_EVERY_MS = 2000;

interface Options {
  /** The open paper, and the library as it is now */
  paper: PaperDocument | null;
  papers: PaperDocument[];
  player: PaperPlayer | null;
  /** The paper that the reader has just had read again here. Its new text is opened even while the voice speaks. */
  readHere: RefObject<string | null>;
  /** Something else is going on that needs the open text */
  isBusy: () => boolean;
  /** Writes the reading spot and answers what it is */
  write: () => ReadingPosition | null;
  open: (paper: PaperDocument, start: ReadingPosition, play: boolean) => void;
}

/**
 * Opens the new text of the open paper once it was read again, here or on another device, at the same word.
 * On another device that waits for a pause, so that nobody is interrupted while listening or writing.
 */
export function useNewText(options: Options): void {
  const latest = useRef(options);
  latest.current = options;
  const { paper, papers, player } = options;
  const newer = paper ? papers.find((p) => p.id === paper.id && editionOf(p) > editionOf(paper)) : undefined;
  const edition = newer?.edition;

  useEffect(() => {
    if (!edition || !player) return;
    let stopped = false;
    let isOpening = false;
    const look = async () => {
      const { readHere, isBusy, write, open } = latest.current;
      const isHere = readHere.current === latest.current.paper?.id;
      const { isPlaying } = player.getSnapshot();
      if (stopped || isOpening || isBusy() || (!isHere && (isPlaying || hasUnfinishedInput()))) return;
      isOpening = true;
      if (isPlaying) player.pause();
      const spot = write();
      const paperId = latest.current.paper!.id;
      const moved = spot?.at ? await placeInNewText(paperId, spot) : null;
      const now = latest.current.papers.find((p) => p.id === paperId);
      if (stopped || !now) return;
      if (isHere) readHere.current = null;
      const start = moved && editionOf(moved) === editionOf(now) ? moved : latestPosition(now);
      open(now, start, isPlaying || player.getSnapshot().isPlaying);
    };
    void look();
    const timer = window.setInterval(() => void look(), LOOK_EVERY_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [edition, player]);
}
