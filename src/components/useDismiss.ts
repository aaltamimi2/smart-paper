import { useEffect, useRef, type RefObject } from 'react';

const closing = new WeakSet<Event>();

/** Whether a press closed a menu, and so was meant for nothing else */
export const hasClosedMenu = (press: Event): boolean => closing.has(press);

/** Closes an open menu at a press outside of it, or with Escape. The ref goes around the menu and its button. */
export function useDismiss<T extends HTMLElement>(isOpen: boolean, close: () => void): RefObject<T | null> {
  const root = useRef<T | null>(null);
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!isOpen) return;
    const dismiss = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key !== 'Escape' : root.current?.contains(e.target as Node)) return;
      closing.add(e);
      latest.current();
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', dismiss);
    };
  }, [isOpen]);
  return root;
}
