import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';

/** A desktop window of that size has a mouse. */
const PHONE = '(pointer: coarse) and (max-width: 500px), (pointer: coarse) and (max-height: 500px)';
const SIDEWAYS = '(orientation: landscape)';
/** The browser's own bars take at least this much, in pixels */
const BARS = 24;
/** A swipe this long that leaves the bars standing means that they stay */
const FULL_SWIPE = 90;
/** Safari changes the size of the window more than once during a turn, all within this many milliseconds */
const SETTLED = 500;

/**
 * Gives the video the whole screen of a phone, when it is turned sideways or the button is pressed.
 *
 * iPhones let no page go full screen by itself, only a film file, and that shows Apple's controls and
 * nothing of ours. Safari does put its bars away when the page scrolls, so the first swipe goes to the
 * page behind the paper. After that, or if the bars don't go, swipes move the text again.
 */
export function useTheater(inside: RefObject<HTMLElement | null>, isVideo: boolean): Theater {
  const isPhone = useMedia(PHONE);
  const isSideways = useMedia(SIDEWAYS);
  /** What the button was pressed for, until the phone is turned or the video is left */
  const [chosen, setChosen] = useState<boolean | null>(null);
  useEffect(() => setChosen(null), [isSideways, isVideo]);
  const isTheater = isVideo && isPhone && (chosen ?? isSideways);
  const toggle = useCallback(() => setChosen(!isTheater), [isTheater]);

  // Everything takes its new place at once. Gliding there from where it was before the turn looks broken.
  const wasIn = useRef('');
  const isIn = `${isSideways} ${isTheater}`;
  useLayoutEffect(() => {
    const screen = inside.current?.closest<HTMLElement>('.watch-workspace');
    const isTurn = wasIn.current !== '' && wasIn.current !== isIn;
    wasIn.current = isIn;
    if (!isTurn || !isVideo || !isPhone || !screen) return;
    screen.classList.add('is-turning');
    const done = window.setTimeout(() => screen.classList.remove('is-turning'), SETTLED);
    return () => {
      window.clearTimeout(done);
      screen.classList.remove('is-turning');
    };
  }, [inside, isIn, isPhone, isVideo]);

  // Sideways without full screen, which takes a press of the button
  const hasLeft = isVideo && isPhone && isSideways && !isTheater;
  useLayoutEffect(() => {
    const screen = inside.current?.closest<HTMLElement>('.watch-workspace');
    screen?.classList.toggle('left-theater', hasLeft);
    return () => screen?.classList.remove('left-theater');
  }, [hasLeft, inside]);

  useLayoutEffect(() => {
    const screen = inside.current?.closest<HTMLElement>('.watch-workspace');
    if (!isTheater || !screen) return;
    const page = document.documentElement;
    const tallest = document.createElement('div');
    tallest.className = 'vd-tallest';
    document.body.append(tallest);
    page.classList.add('has-theater');
    screen.classList.add('is-theater');

    let givenUp = false;
    let settle = 0;
    const hasBars = () => tallest.offsetHeight - window.innerHeight > BARS;
    const update = () => screen.classList.toggle('wants-swipe', !givenUp && hasBars());
    const onScroll = () => {
      window.clearTimeout(settle);
      settle = window.setTimeout(() => {
        if (window.scrollY > FULL_SWIPE && hasBars()) givenUp = true;
        update();
      }, 500);
    };
    // The text must not take the swipe that is meant for the bars as the reader leaving the voice
    let startY = 0;
    const onTouchStart = (e: TouchEvent) => (startY = e.touches[0].clientY);
    const onTouchMove = (e: TouchEvent) => {
      if (!screen.classList.contains('wants-swipe')) return;
      e.stopPropagation();
      // Back up through the text: that is no swipe for the bars
      if (e.touches[0].clientY - startY > FULL_SWIPE / 2) {
        givenUp = true;
        update();
      }
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', onScroll, { passive: true });
    screen.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    screen.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
    return () => {
      window.clearTimeout(settle);
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', onScroll);
      screen.removeEventListener('touchstart', onTouchStart, true);
      screen.removeEventListener('touchmove', onTouchMove, true);
      screen.classList.remove('is-theater', 'wants-swipe');
      page.classList.remove('has-theater');
      tallest.remove();
      window.scrollTo(0, 0);
    };
  }, [inside, isTheater]);
  return { isPhone, isTheater, toggle };
}

interface Theater {
  isPhone: boolean;
  isTheater: boolean;
  toggle: () => void;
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
