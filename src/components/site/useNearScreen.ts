import { useEffect, useState, type RefObject } from 'react';

const NEAR = '700px';

/** One observer for all of them, since a library has a card for each paper */
const waiting = new Map<Element, () => void>();
let observer: IntersectionObserver | undefined;

function watch(element: Element, onNear: () => void): () => void {
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) if (isIntersecting) waiting.get(target)?.();
    },
    { rootMargin: NEAR }
  );
  const stop = () => {
    waiting.delete(element);
    observer?.unobserve(element);
  };
  waiting.set(element, () => {
    stop();
    onNear();
  });
  observer.observe(element);
  return stop;
}

/** Whether an element has been on the screen or close to it, for what isn't worth drawing before. */
export function useNearScreen(element: RefObject<Element | null>, atOnce = false): boolean {
  const [isNear, setNear] = useState(atOnce);
  useEffect(() => (isNear || !element.current ? undefined : watch(element.current, () => setNear(true))), [element, isNear]);
  return isNear;
}
