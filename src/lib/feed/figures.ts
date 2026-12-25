/** Addresses of first figures on this device, so that a later visit shows the pictures without asking for them */

import { dropKept, readKept, writeKept } from '../kept.ts';

const STORAGE_KEY = 'smart_paper_feed_figures_v1';
/** By then, a paper's new version can have another first figure */
const KEEP_MS = 14 * 86_400_000;
const MAX_KEPT = 300;

type Kept = Record<string, { at: number; figure: string }>;

/** Read anew each time, so that tabs don't undo what another one kept or forgot */
function recent(): Kept {
  const stored = Object.entries(readKept<Kept>(STORAGE_KEY, {}));
  return Object.fromEntries(stored.filter(([, k]) => typeof k?.figure === 'string' && Date.now() - k.at < KEEP_MS));
}

function write(kept: Kept): void {
  const newest = Object.entries(kept).sort(([, a], [, b]) => b.at - a.at);
  writeKept(STORAGE_KEY, Object.fromEntries(newest.slice(0, MAX_KEPT)));
}

export function keptFigure(ref: string): string | null {
  return recent()[ref]?.figure ?? null;
}

export function keepFigure(ref: string, figure: string): void {
  write({ ...recent(), [ref]: { at: Date.now(), figure } });
}

export function dropFigure(ref: string): void {
  const { [ref]: dropped, ...others } = recent();
  if (dropped) write(others);
}

export function forgetFigures(): void {
  dropKept(STORAGE_KEY);
}
