export const NO_SIGNAL = 'No connection. Try again when you are back online.';

/** Why the library gave no answer */
export const noAnswer = () => (navigator.onLine ? 'Your library isn’t answering. Try again in a moment.' : NO_SIGNAL);

/** Whether a request failed on its way, before any server could answer. Every browser words that differently. */
export function isNoSignal(err: unknown): boolean {
  return !navigator.onLine || (err instanceof TypeError && /fetch|load failed|network/i.test(err.message));
}

/** What to tell the reader about a request that failed */
export const describeFailure = (err: unknown, otherwise: string): string =>
  isNoSignal(err) ? NO_SIGNAL : err instanceof Error ? err.message : otherwise;
