import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PaperDocument } from '../../types/paper';
import { refEntry, type Queue } from '../queue';
import { inLibrary, type Recommendation } from './rank';
import { arrange, dismiss, EMPTY_LIST, refill, type UpNextList, type UpNextPick } from './upNext';
import { useRecommendations } from './useRecommendations';

const STORAGE_KEY = 'smart_paper_up_next_v1';

interface Stored extends UpNextList {
  ownerId: string;
}

function readStored(ownerId: string): UpNextList {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Stored | null;
    return stored?.ownerId === ownerId ? stored : EMPTY_LIST;
  } catch {
    return EMPTY_LIST;
  }
}

/** The list comes from the library, so it must not outlive the sign-in. */
export function forgetUpNext(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage is switched off, so nothing was kept
  }
}

interface UpNextOptions {
  ownerId: string | null;
  papers: PaperDocument[];
  /** The reader's own picks, which are never recommended as well */
  queue: Queue;
  /** The paper that is open */
  activeId: string | null;
  /** Nothing is looked for until the list is needed */
  enabled: boolean;
  /** Keeps every row in its place, so that a tap lands on the paper it was meant for */
  frozen: boolean;
}

/** The recommended papers that play once the reader's own picks run out, kept on this device. */
export function useUpNext({ ownerId, papers, queue, activeId, enabled, frozen }: UpNextOptions) {
  const [owned, setOwned] = useState<{ ownerId: string | null; list: UpNextList }>({ ownerId: null, list: EMPTY_LIST });
  if (owned.ownerId !== ownerId) setOwned({ ownerId, list: ownerId ? readStored(ownerId) : EMPTY_LIST });
  const { list } = owned;
  const change = useCallback(
    (fn: (list: UpNextList) => UpNextList) =>
      setOwned((now) => {
        const next = fn(now.list);
        return next === now.list ? now : { ...now, list: next };
      }),
    []
  );

  // Saved progress changes the library all the time. Recommendations follow it when another paper is
  // opened, or when the list goes in or out of view.
  const [library, setLibrary] = useState<PaperDocument[] | null>(null);
  const [basis, setBasis] = useState('');
  const wanted = enabled ? `${ownerId} ${activeId} ${frozen}` : '';
  if (wanted && wanted !== basis) {
    setBasis(wanted);
    setLibrary(papers);
  }
  const { status, picks: ranked, retry } = useRecommendations(library ?? papers, enabled && library !== null);

  // The list is filled a moment after the search ends. Until then it isn't empty, only not ready.
  const [listed, setListed] = useState<Recommendation[] | null>(null);
  useEffect(() => {
    if (!ownerId) return;
    const isOwned = inLibrary(papers);
    const ids = new Set(papers.map((p) => p.id));
    const isQueued = (p: UpNextPick) =>
      queue.includes(refEntry(p.ref)) || (p.paperId !== undefined && (queue.includes(p.paperId) || p.paperId === activeId));
    // A paper in the library is only offered when it was downloaded for this list
    const taken = (p: UpNextPick) => isQueued(p) || (!(p.paperId && ids.has(p.paperId)) && isOwned(p));
    change((now) => refill(now, status === 'ready' ? ranked : [], frozen || status !== 'ready', taken));
    if (status === 'ready') setListed(ranked);
  }, [activeId, change, frozen, list, ownerId, papers, queue, ranked, status]);

  useEffect(() => {
    if (!ownerId || list === EMPTY_LIST) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...list, ownerId } satisfies Stored));
    } catch {
      // A full or switched-off storage only means the order is not kept
    }
  }, [list, ownerId]);

  return useMemo(
    () => ({
      status: status === 'ready' && listed !== ranked ? ('loading' as const) : status,
      retry,
      picks: list.picks,
      arrange: (refs: string[]) => change((now) => arrange(now, refs)),
      dismiss: (ref: string) => change((now) => dismiss(now, ref)),
      /** A pick was downloaded, and waits in the library for its turn. */
      arrived: (ref: string, paperId: string) =>
        change((now) => ({ ...now, picks: now.picks.map((p) => (p.ref === ref ? { ...p, paperId } : p)) })),
      /** A paper was started, so its turn is over. */
      started: (paperId: string) =>
        change((now) =>
          now.picks.some((p) => p.paperId === paperId)
            ? { ...now, picks: now.picks.filter((p) => p.paperId !== paperId) }
            : now
        ),
    }),
    [change, list, listed, ranked, retry, status]
  );
}
