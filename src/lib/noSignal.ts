export const NO_SIGNAL = 'No connection. Try again when you are back online.';

/** Whether a request failed on its way, before any server could answer. Every browser words that differently. */
export function isNoSignal(err: unknown): boolean {
  return !navigator.onLine || (err instanceof TypeError && /fetch|load failed|network/i.test(err.message));
}

/** What to tell the reader about a request that failed */
export const describeFailure = (err: unknown, otherwise: string): string =>
  isNoSignal(err) ? NO_SIGNAL : err instanceof Error ? err.message : otherwise;
