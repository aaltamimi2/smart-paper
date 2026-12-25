/**
 * Work that can stop between two steps. Reading a long paper takes a phone seconds, and the page can't
 * scroll or answer a tap while a step runs.
 */
export type Steps<T> = Generator<void, T, void>;

/** Longer than this and a scrolling page is seen to stutter */
const AT_A_TIME_MS = 10;

/** Lets the page draw and answer taps */
export const breathe = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 4));

export function allAtOnce<T>(steps: Steps<T>): T {
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
}

/** Runs the steps a few at a time and calls `rest` in between */
export async function inSteps<T>(steps: Steps<T>, rest: () => Promise<void>): Promise<T> {
  for (;;) {
    const until = performance.now() + AT_A_TIME_MS;
    do {
      const { done, value } = steps.next();
      if (done) return value;
    } while (performance.now() < until);
    await rest();
  }
}

/**
 * Does the work for each page and gives the results in order. It starts on the next page while the caller is busy
 * with one, because PDF.js has a thread of its own that would wait. Only one ahead, for a phone's memory.
 */
export async function* oneAhead<T>(pages: number[], work: (page: number) => Promise<T>): AsyncGenerator<[page: number, done: T], void, void> {
  let next: Promise<T> | undefined;
  for (const [i, page] of pages.entries()) {
    const done = await (next ?? work(page));
    next = i + 1 < pages.length ? work(pages[i + 1]) : undefined;
    // One that fails is told of when its turn comes
    next?.catch(() => {});
    yield [page, done];
  }
}
