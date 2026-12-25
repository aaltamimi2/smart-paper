import { useEffect, useMemo, useReducer, useRef } from 'react';
import { goOn, type Steps } from './steps';

/** Work that takes no longer than this is done at once, so that nothing flashes */
const AT_ONCE_MS = 24;
/** Half of a 60 Hz frame. The rest is for drawing. */
const SLICE_MS = 8;

/** Unlike a timer, a message is not held back in a tab that plays in the background. */
const { port1, port2 } = new MessageChannel();
const nextTurn = () =>
  new Promise<void>((resolve) => {
    port1.onmessage = () => resolve();
    port2.postMessage(null);
  });

/** One after the other, since two at a time would count the same papers twice */
let lastWork: Promise<void> = Promise.resolve();

/**
 * What `start` works out, again whenever `deps` change. Small work is ready in the same render. The rest is done
 * in slices between which the page draws and answers, and until then the last answer stays.
 */
export function useInSteps<T>(start: () => Steps<T>, deps: unknown[]): T | undefined {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useMemo(() => {
    const work = start();
    return { work, step: goOn(work, AT_ONCE_MS) };
  }, deps);
  const [, redraw] = useReducer((n: number) => n + 1, 0);

  useEffect(() => {
    if (run.step.done) return;
    let stopped = false;
    lastWork = lastWork
      .then(async () => {
        while (!stopped && !run.step.done) {
          await nextTurn();
          if (!stopped) run.step = goOn(run.work, SLICE_MS);
        }
        if (!stopped) redraw();
      })
      .catch((err) => console.error('Work on the library stopped', err));
    return () => {
      stopped = true;
    };
  }, [run]);

  const last = useRef<T | undefined>(undefined);
  if (run.step.done) last.current = run.step.value;
  return last.current;
}
