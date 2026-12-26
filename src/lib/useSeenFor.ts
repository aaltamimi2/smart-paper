import { useEffect } from 'react';

const STEP_MS = 500;

/** Calls `onOver` after this long. Time counts only while someone can see the page. A new `about` starts anew. */
export function useSeenFor(ms: number, onOver: () => void, about: unknown): void {
  useEffect(() => {
    if (!about) return;
    let left = ms;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      left -= STEP_MS;
      if (left <= 0) onOver();
    }, STEP_MS);
    return () => window.clearInterval(timer);
  }, [about, ms, onOver]);
}
