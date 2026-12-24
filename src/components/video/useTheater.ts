import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';

/** A desktop window of that size has a mouse. */
const PHONE = '(pointer: coarse) and (max-width: 500px), (pointer: coarse) and (max-height: 500px)';
const SIDEWAYS = '(orientation: landscape)';
/** Safari changes the size of the window more than once during a turn, all within this many milliseconds */
const SETTLED = 500;

/**
 * Gives the video the whole window of a phone, either way up.
 *
 * iPhones let no page go full screen by itself, only a film file, and that shows Apple's controls and
 * nothing of ours. Safari's own bars stay too. They are gone when the app is opened from the Home Screen.
 */
export function useTheater(inside: RefObject<HTMLElement | null>, isVideo: boolean): { isPhone: boolean; isTheater: boolean } {
  const isPhone = useMedia(PHONE);
  const isSideways = useMedia(SIDEWAYS);
  const isTheater = isVideo && isPhone;

  useLayoutEffect(() => {
    const screen = inside.current?.closest<HTMLElement>('.watch-workspace');
    if (!isTheater || !screen) return;
    document.documentElement.classList.add('has-theater');
    screen.classList.add('is-theater');
    return () => {
      screen.classList.remove('is-theater');
      document.documentElement.classList.remove('has-theater');
    };
  }, [inside, isTheater]);

  // Everything takes its new place at once. Gliding there from where it was before the turn looks broken.
  const wasSideways = useRef(isSideways);
  useLayoutEffect(() => {
    const screen = inside.current?.closest<HTMLElement>('.watch-workspace');
    const isTurn = wasSideways.current !== isSideways;
    wasSideways.current = isSideways;
    if (!isTurn || !isTheater || !screen) return;
    screen.classList.add('is-turning');
    const done = window.setTimeout(() => screen.classList.remove('is-turning'), SETTLED);
    return () => {
      window.clearTimeout(done);
      screen.classList.remove('is-turning');
    };
  }, [inside, isSideways, isTheater]);
  return { isPhone, isTheater };
}

/** React must draw the new layout in the same frame as the browser. A frame later, the old one flashes up in the new size. */
function useMedia(query: string): boolean {
  const [media] = useState(() => window.matchMedia(query));
  const subscribe = useCallback(
    (onChange: () => void) => {
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
    [media]
  );
  return useSyncExternalStore(subscribe, () => media.matches);
}
