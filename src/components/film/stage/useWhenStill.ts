import { useEffect, type RefObject } from 'react';

/**
 * Calls back once the animations of an element are over. It goes by the animations that are there, and not by
 * `animationend`, which never comes where a device has animations turned off.
 */
export function useWhenStill(ref: RefObject<HTMLElement | null>, isWaiting: boolean, onStill: () => void) {
  useEffect(() => {
    if (!isWaiting) return;
    let isCurrent = true;
    void Promise.allSettled((ref.current?.getAnimations() ?? []).map((a) => a.finished)).then(() => isCurrent && onStill());
    return () => {
      isCurrent = false;
    };
    // What to do doesn't change while it waits
  }, [isWaiting]);
}
