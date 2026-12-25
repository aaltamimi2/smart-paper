/** Work that stops at every `yield`, so that the page can answer to a tap before it goes on. */
export type Steps<T> = Generator<void, T, void>;

/** Goes on until the work is done or the time is up. */
export function goOn<T>(work: Steps<T>, forMs: number): IteratorResult<void, T> {
  const end = performance.now() + forMs;
  let step = work.next();
  while (!step.done && performance.now() < end) step = work.next();
  return step;
}

export function atOnce<T>(work: Steps<T>): T {
  const step = goOn(work, Infinity);
  return step.value as T;
}
