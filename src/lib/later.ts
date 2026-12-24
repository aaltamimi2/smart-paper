/** A file of the app could not be fetched: no connection, or a new version has taken its place. */
export class PartMissingError extends Error {
  constructor(cause: unknown) {
    super('A part of Smart Paper could not be loaded. Check your connection, reload the page and try again.', { cause });
  }
}

/** Runs `load` once, when it is first asked for. After a failure, the next call tries again. */
export function later<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | undefined;
  return () =>
    (loading ??= load().catch((err) => {
      loading = undefined;
      throw new PartMissingError(err);
    }));
}

