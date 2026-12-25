import { startTransition, useEffect, useState, type RefObject } from 'react';
import { forgetReturn, isReturn, useLeftView } from '../../lib/route';

/** About as many papers as fit on a screen */
export const FIRST_ROWS = 12;
/** How many more follow in one go, few enough for the page to stay quick to scroll and tap */
const MORE_ROWS = 8;

const rowsDownTo = (list: Element | null, bottom: number) =>
  Array.from(list?.children ?? []).filter((row) => row.getBoundingClientRect().top < bottom).length;

/**
 * How many papers of a list are drawn: at first what a screen shows, and the others a few at a time right after. A
 * reader who comes back gets all of them down to where they were at once, so that the page can be scrolled there.
 */
export function useRows(list: RefObject<Element | null>, total: number): number {
  const left = useLeftView(() => rowsDownTo(list.current, window.innerHeight));
  const [count, setCount] = useState(() => (left === null && isReturn() ? Infinity : FIRST_ROWS + (left ?? 0)));
  useEffect(forgetReturn, []);
  useEffect(() => {
    if (count >= total) return;
    const timer = window.setTimeout(() => startTransition(() => setCount(count + MORE_ROWS)));
    return () => window.clearTimeout(timer);
  }, [count, total]);
  return count;
}
