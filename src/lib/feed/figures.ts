/** Addresses of first figures on this device, so that a later visit shows the pictures without asking for them */

const STORAGE_KEY = 'smart_paper_feed_figures_v1';
/** By then, a paper's new version can have another first figure */
const KEEP_MS = 14 * 86_400_000;
const MAX_KEPT = 300;

type Kept = Record<string, { at: number; figure: string }>;

/** Read anew each time, so that tabs don't undo what another one kept or forgot */
function readKept(): Kept {
  try {
    const stored = Object.entries((JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {}) as Kept);
    return Object.fromEntries(stored.filter(([, k]) => typeof k?.figure === 'string' && Date.now() - k.at < KEEP_MS));
  } catch {
    return {};
  }
}

function write(kept: Kept): void {
  const newest = Object.entries(kept).sort(([, a], [, b]) => b.at - a.at);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(newest.slice(0, MAX_KEPT))));
  } catch {
    // Storage is full or switched off, so the next visit asks again
  }
}

export function keptFigure(ref: string): string | null {
  return readKept()[ref]?.figure ?? null;
}

export function keepFigure(ref: string, figure: string): void {
  write({ ...readKept(), [ref]: { at: Date.now(), figure } });
}

export function dropFigure(ref: string): void {
  const { [ref]: dropped, ...others } = readKept();
  if (dropped) write(others);
}

export function forgetFigures(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was stored
  }
}
