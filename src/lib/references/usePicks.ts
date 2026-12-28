import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReferencePick } from '../../types/references';
import { apiJson } from '../paperStore';

/** An entry of a paper's list, as much as it takes to pick it */
export interface Pickable {
  key: string;
  place: number;
  entry: string;
}

export interface PickPatch {
  /** False lets it go. Anything else picks it. */
  isPicked?: boolean;
  /** Null forgets what the reader said, and its shelf tells again */
  done?: boolean | null;
}

/** The references that the reader picked to read, of all papers */
export interface Picks {
  /** False for anyone who has no library of their own */
  enabled: boolean;
  of: (paperId: string) => ReferencePick[];
  /** Shows at once, and goes back when it can't be saved */
  change: (paperId: string, entries: Pickable[], patch: PickPatch) => void;
  /** Gets them anew, with what was found out about them since */
  reload: () => void;
}

const NONE: ReferencePick[] = [];

function patched(picks: ReferencePick[], paperId: string, entries: Pickable[], { isPicked, done }: PickPatch): ReferencePick[] {
  const keys = new Set(entries.map((e) => e.key));
  const isMeant = (p: ReferencePick) => p.paperId === paperId && keys.has(p.key);
  if (isPicked === false) return picks.filter((p) => !isMeant(p));
  const now = picks.map((pick) => {
    if (!isMeant(pick) || done === undefined) return pick;
    const { done: _, ...rest } = pick;
    return done === null ? rest : { ...rest, done };
  });
  const known = new Set(picks.filter(isMeant).map((p) => p.key));
  const added = entries.filter((e) => !known.has(e.key)).map((e) => ({ ...e, paperId, work: null, pickedAt: Date.now(), ...(typeof done === 'boolean' && { done }) }));
  return [...now, ...added];
}

interface Options {
  ownerId: string | null;
  /** Whether a screen shows them. Until then they aren't fetched. */
  isNeeded: boolean;
  onSaveFailed: () => void;
}

export function usePicks({ ownerId, isNeeded, onSaveFailed }: Options): Picks {
  const [picks, setPicks] = useState<ReferencePick[]>(NONE);
  const latest = useRef(picks);
  latest.current = picks;
  const failed = useRef(onSaveFailed);
  failed.current = onSaveFailed;
  /** Changes that are on their way. An answer from before the last of them would undo it on the screen. */
  const underway = useRef(0);
  const changes = useRef(0);
  const last = useRef<Promise<unknown>>(Promise.resolve());

  const reload = useCallback(() => {
    if (!ownerId) return;
    const before = changes.current;
    apiJson<{ picks: ReferencePick[] }>('/api/picks').then(
      (saved) => {
        if (before === changes.current && !underway.current) setPicks(saved.picks);
      },
      (err) => console.warn('The picked references could not be loaded', err)
    );
  }, [ownerId]);

  useEffect(() => {
    if (isNeeded) reload();
  }, [isNeeded, reload]);
  useEffect(() => () => setPicks(NONE), [ownerId]);

  const change = useCallback<Picks['change']>(
    (paperId, entries, patch) => {
      if (!ownerId || !entries.length) return;
      const keys = new Set(entries.map((e) => e.key));
      const isMeant = (p: ReferencePick) => p.paperId === paperId && keys.has(p.key);
      const before = latest.current.filter(isMeant);
      changes.current += 1;
      underway.current += 1;
      setPicks((now) => patched(now, paperId, entries, patch));
      // One after the other, so that the last tap wins
      last.current = last.current
        .then(() =>
          apiJson<{ picks: ReferencePick[] }>(`/api/papers/${encodeURIComponent(paperId)}/references/picks`, {
            method: 'PATCH',
            body: JSON.stringify({ keys: entries.map((e) => e.key), ...patch }),
          })
        )
        .then(
          (saved) => {
            underway.current -= 1;
            if (!underway.current) setPicks((now) => [...now.filter((p) => p.paperId !== paperId), ...saved.picks]);
          },
          () => {
            underway.current -= 1;
            failed.current();
            setPicks((now) => [...now.filter((p) => !isMeant(p)), ...before]);
          }
        );
    },
    [ownerId]
  );

  const byPaper = useMemo(() => {
    const groups = new Map<string, ReferencePick[]>();
    for (const pick of picks) groups.set(pick.paperId, [...(groups.get(pick.paperId) ?? []), pick]);
    return groups;
  }, [picks]);
  return useMemo(() => ({ enabled: Boolean(ownerId), of: (id) => byPaper.get(id) ?? NONE, change, reload }), [byPaper, change, ownerId, reload]);
}
