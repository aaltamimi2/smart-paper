import { useEffect, type RefObject } from 'react';

/** Keeps the bar above a phone's keyboard, which browsers lay over the page without moving what is fixed. */
export function useKeyboardInset(area: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const view = window.visualViewport;
    if (!view) return;
    const place = () => {
      const isPinched = view.scale > 1.01;
      const below = isPinched ? 0 : Math.max(0, window.innerHeight - view.height - view.offsetTop);
      area.current?.style.setProperty('--pb-keyboard', `${Math.round(below)}px`);
      area.current?.style.setProperty('--pb-shift', `${isPinched ? 0 : Math.round(view.offsetTop)}px`);
    };
    place();
    view.addEventListener('resize', place);
    view.addEventListener('scroll', place);
    return () => {
      view.removeEventListener('resize', place);
      view.removeEventListener('scroll', place);
    };
  }, [area]);
}
