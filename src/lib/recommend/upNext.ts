import type { Recommendation } from './rank.ts';

/** A recommendation waiting to be played */
export interface UpNextPick extends Recommendation {
  /** Its ID in the library, once it has been downloaded */
  paperId?: string;
}

export interface UpNextList {
  picks: UpNextPick[];
  /** The reader put them in this order, so new recommendations only go behind them */
  arranged: boolean;
  /** Papers the reader took out, which are not offered again */
  dismissed: string[];
}

export const EMPTY_LIST: UpNextList = { picks: [], arranged: false, dismissed: [] };

const LENGTH = 10;
const MAX_DISMISSED = 200;

const samePicks = (a: UpNextPick[], b: UpNextPick[]) =>
  a.length === b.length && a.every((p, i) => p.ref === b[i].ref && p.paperId === b[i].paperId);

/**
 * Fills the list with the best recommendations. Rows keep their place while `frozen` or after the
 * reader arranged them. Otherwise only papers that are already downloaded stay, and the rest is
 * chosen afresh.
 */
export function refill(
  list: UpNextList,
  ranked: Recommendation[],
  frozen: boolean,
  taken: (pick: UpNextPick) => boolean
): UpNextList {
  const kept = list.picks.filter((p) => !taken(p) && (frozen || list.arranged || p.paperId));
  const skip = new Set([...kept.map((p) => p.ref), ...list.dismissed]);
  const fresh = ranked.filter((p) => !skip.has(p.ref) && !taken(p));
  const picks = [...kept, ...fresh].slice(0, Math.max(LENGTH, kept.length));
  return samePicks(picks, list.picks) ? list : { ...list, picks };
}

export function arrange(list: UpNextList, refs: string[]): UpNextList {
  const rank = new Map(refs.map((ref, i) => [ref, i]));
  const place = (p: UpNextPick) => rank.get(p.ref) ?? refs.length;
  return { ...list, arranged: true, picks: [...list.picks].sort((a, b) => place(a) - place(b)) };
}

export function dismiss(list: UpNextList, ref: string): UpNextList {
  return {
    ...list,
    picks: list.picks.filter((p) => p.ref !== ref),
    dismissed: [...list.dismissed.filter((r) => r !== ref), ref].slice(-MAX_DISMISSED),
  };
}
