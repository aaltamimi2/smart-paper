import type { PaperDocument, ReadingPatch } from '../types/paper.ts';
import type { Queue } from './queue.ts';

/**
 * Changes that the library doesn't have yet, because there was no signal. They are kept on this device, also when
 * the page closes, and sent when they can be.
 */
interface Unsent {
  ownerId: string;
  /** Shelves, ratings, dates and tags, by paper */
  reading: Record<string, ReadingPatch>;
  /** The queue as the reader has it here, and as the library had it before that */
  queue?: { base: Queue; mine: Queue };
}

const STORAGE_KEY = 'smart_paper_unsent_changes_v1';

const none = (ownerId: string): Unsent => ({ ownerId, reading: {} });
/** What is kept, for when the device can't store it */
let held: Unsent | null = null;

export function unsentOf(ownerId: string): Unsent {
  if (held?.ownerId === ownerId) return held;
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Unsent | null;
    held = stored?.ownerId === ownerId && stored.reading ? stored : none(ownerId);
  } catch {
    held = none(ownerId);
  }
  return held;
}

export function keepUnsent(ownerId: string, change: Partial<Unsent>): void {
  held = { ...unsentOf(ownerId), ...change };
  try {
    if (Object.keys(held.reading).length || held.queue) localStorage.setItem(STORAGE_KEY, JSON.stringify(held));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage is full or turned off, so they last as long as the page
  }
}

export function forgetUnsent(): void {
  held = null;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was stored
  }
}

/** The paper with a change made to it. `null` takes something away. */
export function withPatch(paper: PaperDocument, patch: ReadingPatch | undefined): PaperDocument {
  if (!patch) return paper;
  const next: Record<string, unknown> = { ...paper };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else if (value !== undefined) next[key] = value;
  }
  return next as unknown as PaperDocument;
}

/** The change that takes `patch` back */
export function undoOf(paper: PaperDocument, patch: ReadingPatch): ReadingPatch {
  const keys = Object.keys(patch) as (keyof ReadingPatch)[];
  return Object.fromEntries(keys.map((key) => [key, paper[key] ?? null]));
}

/** The queue as the reader arranged it here, with what other devices added and took out in the meantime */
export function mergeQueues({ base, mine }: { base: Queue; mine: Queue }, theirs: Queue): Queue {
  const isGone = (id: string) => base.includes(id) && !theirs.includes(id);
  const added = theirs.filter((id) => !base.includes(id) && !mine.includes(id));
  return [...mine.filter((id) => !isGone(id)), ...added];
}
