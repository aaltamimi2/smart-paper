import { useLayoutEffect, type RefObject } from 'react';

/** Sent to the workspace when the bar becomes higher or lower */
export const BAR_RESIZED = 'smartpaper:bar';

/**
 * Tells the page how high the bar is (--transport-height), so that it ends there and the line being read never
 * lies behind the bar. Nothing where the bar is hidden, as in a phone's full screen.
 */
export function useBarHeight(bar: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const el = bar.current;
    const workspace = el?.closest<HTMLElement>('.watch-workspace');
    if (!el || !workspace) return;
    let last = -1;
    const measure = () => {
      if (el.offsetHeight === last) return;
      last = el.offsetHeight;
      workspace.style.setProperty('--transport-height', `${last}px`);
      // For what lies over the whole page, such as the strip about the paper that just ended
      document.documentElement.style.setProperty('--player-height', `${last}px`);
      workspace.dispatchEvent(new CustomEvent(BAR_RESIZED));
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => {
      resized.disconnect();
      document.documentElement.style.removeProperty('--player-height');
    };
  }, [bar]);
}
