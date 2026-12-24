import { useCallback, useEffect, useRef, useState } from 'react';
import { saveProgress, subscribeProgress } from './paperStore';
import type { ReadingPositions } from './positions';

const SAVE_EVERY_MS = 15_000;

/**
 * Where the reader is in each paper, the same on every device. It is kept apart from the papers
 * because changing anything in a paper sends its whole text again, and this changes at every passage.
 */
export function useReadingProgress(ownerId: string | null): [ReadingPositions, (paperId: string, index: number) => void] {
  const [positions, setPositions] = useState<ReadingPositions>({});
  const waiting = useRef<{ paperId: string; index: number; at: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const save = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const next = waiting.current;
    waiting.current = null;
    if (next && ownerId) void saveProgress(ownerId, next.paperId, next.index, next.at).catch(() => {});
  }, [ownerId]);

  const remember = useCallback(
    (paperId: string, index: number) => {
      if (!ownerId) return;
      if (waiting.current && waiting.current.paperId !== paperId) save();
      waiting.current = { paperId, index, at: Date.now() };
      timer.current ??= setTimeout(save, SAVE_EVERY_MS);
    },
    [ownerId, save]
  );

  useEffect(() => {
    if (!ownerId) return;
    const unsubscribe = subscribeProgress(ownerId, setPositions);
    const onHide = () => document.hidden && save();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', save);
    return () => {
      save();
      unsubscribe();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', save);
      setPositions({});
    };
  }, [ownerId, save]);

  return [positions, remember];
}
