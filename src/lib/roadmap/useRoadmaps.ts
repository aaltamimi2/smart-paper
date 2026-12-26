import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Roadmap, RoadmapStep, StepPatch } from '../../types/roadmap';
import { apiJson } from '../paperStore';
import type { NotebookStatus } from '../useNotebook';

/** Papers that are looked up at a time. The page shows them as they come. */
const AT_ONCE = 5;

export interface Roadmaps {
  /** False for anyone who has no library of their own */
  enabled: boolean;
  status: NotebookStatus;
  /** The newest comes first */
  roadmaps: Roadmap[];
  retry: () => void;
  /** Makes one from a list of papers. Resolves once it is saved. */
  create: (text: string, name: string, projectId: string | null) => Promise<Roadmap>;
  change: (id: string, patch: { name?: string; projectId?: string | null }) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Shows at once, and goes back when it can't be saved */
  setStep: (id: string, number: number, patch: StepPatch) => void;
  /** Asks the archives for the papers that nobody looked up yet, from the given one on */
  lookUp: (roadmap: Roadmap, from: number) => void;
}

const pathOf = (id: string) => `/api/roadmaps/${encodeURIComponent(id)}`;

const patched = (step: RoadmapStep, { done, ...more }: StepPatch): RoadmapStep => {
  const { done: before, ...rest } = step;
  const now = done === undefined ? before : (done ?? undefined);
  return { ...rest, ...more, ...(now !== undefined && { done: now }) };
};

interface Options {
  ownerId: string | null;
  /** Whether a screen shows roadmaps. Until then they aren't fetched. */
  isNeeded: boolean;
  onSaveFailed: () => void;
}

export function useRoadmaps({ ownerId, isNeeded, onSaveFailed }: Options): Roadmaps {
  const [roadmaps, setRoadmaps] = useState<Roadmap[]>([]);
  const [status, setStatus] = useState<NotebookStatus>('loading');
  const [attempt, setAttempt] = useState(0);
  const [wasNeeded, setWasNeeded] = useState(isNeeded);
  if (isNeeded && !wasNeeded) setWasNeeded(true);
  const failed = useRef(onSaveFailed);
  failed.current = onSaveFailed;

  useEffect(() => {
    if (!ownerId || !wasNeeded) return;
    let active = true;
    setStatus('loading');
    apiJson<{ roadmaps: Roadmap[] }>('/api/roadmaps').then(
      (saved) => {
        if (!active) return;
        setRoadmaps(saved.roadmaps);
        setStatus('ready');
      },
      (err) => {
        console.warn('Roadmaps could not be loaded', err);
        if (active) setStatus('error');
      }
    );
    return () => {
      active = false;
      setRoadmaps([]);
    };
  }, [attempt, ownerId, wasNeeded]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const putSteps = useCallback((id: string, change: (step: RoadmapStep) => RoadmapStep) => {
    setRoadmaps((list) => list.map((r) => (r.id === id ? { ...r, steps: r.steps.map(change) } : r)));
  }, []);

  const create = useCallback(async (text: string, name: string, projectId: string | null) => {
    const { roadmap } = await apiJson<{ roadmap: Roadmap }>('/api/roadmaps', {
      method: 'POST',
      body: JSON.stringify({ id: crypto.randomUUID(), text, name, projectId }),
    });
    setRoadmaps((list) => [roadmap, ...list]);
    return roadmap;
  }, []);

  const change = useCallback<Roadmaps['change']>(async (id, patch) => {
    const { name, projectId } = await apiJson<{ name: string; projectId?: string }>(pathOf(id), { method: 'PATCH', body: JSON.stringify(patch) });
    setRoadmaps((list) => list.map((r) => (r.id === id ? { ...r, name, projectId } : r)));
  }, []);

  const remove = useCallback(async (id: string) => {
    await apiJson(pathOf(id), { method: 'DELETE' });
    setRoadmaps((list) => list.filter((r) => r.id !== id));
  }, []);

  const latest = useRef(roadmaps);
  latest.current = roadmaps;
  const setStep = useCallback<Roadmaps['setStep']>(
    (id, number, patch) => {
      const before = latest.current.find((r) => r.id === id)?.steps.find((s) => s.number === number);
      if (!before) return;
      putSteps(id, (s) => (s.number === number ? patched(s, patch) : s));
      apiJson(`${pathOf(id)}/steps/${number}`, { method: 'PATCH', body: JSON.stringify(patch) }).catch(() => {
        const { done = null, isSkipped = false, paperId } = before;
        putSteps(id, (s) => (s.number === number ? patched(s, { done, isSkipped, paperId }) : s));
        failed.current();
      });
    },
    [putSteps]
  );

  const looking = useRef(new Set<string>());
  const lookUp = useCallback<Roadmaps['lookUp']>(
    (roadmap, from) => {
      if (looking.current.has(roadmap.id)) return;
      const unknown = roadmap.steps.filter((s) => !s.isLookedUp).map((s) => s.number);
      if (!unknown.length) return;
      // Once per visit. An archive that doesn't answer is asked again the next time.
      looking.current.add(roadmap.id);
      const inOrder = [...unknown.filter((n) => n >= from), ...unknown.filter((n) => n < from)];
      void (async () => {
        for (let i = 0; i < inOrder.length; i += AT_ONCE) {
          const { steps } = await apiJson<{ steps: RoadmapStep[] }>(`${pathOf(roadmap.id)}/look`, {
            method: 'POST',
            body: JSON.stringify({ numbers: inOrder.slice(i, i + AT_ONCE) }),
          });
          const known = new Map(steps.map((s) => [s.number, s]));
          // The reader may have ticked it meanwhile
          putSteps(roadmap.id, (s) => {
            const now = known.get(s.number);
            return now ? { ...s, work: now.work, isLookedUp: now.isLookedUp } : s;
          });
        }
      })().catch((err) => {
        console.warn('Papers of a roadmap could not be looked up', err);
        looking.current.delete(roadmap.id);
      });
    },
    [putSteps]
  );

  return useMemo(
    () => ({ enabled: Boolean(ownerId), status, roadmaps, retry, create, change, remove, setStep, lookUp }),
    [change, create, lookUp, ownerId, remove, retry, roadmaps, setStep, status]
  );
}
