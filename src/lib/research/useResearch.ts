import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Research } from '../../types/research';
import { apiJson } from '../paperStore';

/** The reader's questions to the literature. They go on while a paper is read, and on the next visit if need be. */
export interface DeepResearch {
  /** False for anyone who has no library of their own */
  enabled: boolean;
  status: 'loading' | 'ready' | 'error';
  /** Newest first. Those that weren't opened yet have no result. */
  runs: Research[];
  /** Why a search stopped, by its id */
  problems: Record<string, string>;
  start: (question: string, from: { paperId?: string; projectId?: string }) => Promise<Research>;
  /** Brings what a finished search found */
  load: (id: string) => Promise<void>;
  /** Goes on with a search that stopped */
  retry: (id: string) => void;
  remove: (id: string) => Promise<void>;
  /** Remembers which paper of the library a found one became */
  link: (id: string, key: string, paperId: string) => void;
  /** The search that just came to an end, until the reader has seen it */
  finished: Research | null;
  dismiss: () => void;
  reload: () => void;
}

interface Options {
  ownerId: string | null;
  /** Whether a screen that shows them is open */
  isNeeded: boolean;
  provider: string;
  keys: Record<string, string>;
}

const pathOf = (id = '') => `/api/research${id && `/${encodeURIComponent(id)}`}`;
/** Another device has it at work, so this one looks again after a while */
const LOOK_AGAIN_MS = 5000;
/** Pauses after a request that got no answer, as in a tunnel. After the last one the reader is told. */
const PAUSES_MS = [2000, 6000, 15_000];
/** One that stopped longer ago is not taken up again by itself */
const STILL_WANTED_MS = 86_400_000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function useResearch({ ownerId, isNeeded, provider, keys }: Options): DeepResearch {
  const [runs, setRuns] = useState<Research[]>([]);
  const [status, setStatus] = useState<DeepResearch['status']>('loading');
  const [attempt, setAttempt] = useState(0);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [finished, setFinished] = useState<Research | null>(null);
  const latest = useRef({ ownerId, provider, keys });
  latest.current = { ownerId, provider, keys };
  /** The searches that this page is working on */
  const working = useRef(new Set<string>());
  /** Those that were deleted meanwhile */
  const gone = useRef(new Set<string>());

  const put = useCallback((run: Research) => {
    if (gone.current.has(run.id)) return;
    setRuns((list) => (list.some((r) => r.id === run.id) ? list.map((r) => (r.id === run.id ? { ...run, added: { ...run.added, ...r.added } } : r)) : [run, ...list]));
  }, []);

  /** Asks for one step after another until it is finished */
  const work = useCallback(
    async (id: string) => {
      if (working.current.has(id)) return;
      working.current.add(id);
      const owner = latest.current.ownerId;
      const isOver = () => gone.current.has(id) || latest.current.ownerId !== owner;
      let failures = 0;
      try {
        while (!isOver()) {
          try {
            const { provider, keys } = latest.current;
            const { research } = await apiJson<{ research: Research & { isBusy?: boolean } }>(pathOf(id), { method: 'POST', headers: keys, body: JSON.stringify({ provider }) });
            if (isOver()) return;
            failures = 0;
            const { isBusy, ...run } = research;
            put(run);
            if (run.isDone) return setFinished(run);
            if (isBusy) await wait(LOOK_AGAIN_MS);
          } catch (err) {
            if (isOver()) return;
            const { status, message } = err as Error & { status?: number };
            // The server says why in words. Without a status nobody answered.
            const isChance = !status || status === 503 || status === 504 || status >= 520;
            if (!isChance || failures >= PAUSES_MS.length) {
              return setProblems((now) => ({ ...now, [id]: isChance ? 'The search was interrupted. What it found so far is kept.' : message }));
            }
            await wait(PAUSES_MS[failures++]);
          }
        }
      } finally {
        working.current.delete(id);
      }
    },
    [put]
  );

  const isLoaded = useRef<string | null>(null);
  useEffect(() => {
    if (ownerId) return;
    isLoaded.current = null;
    setRuns([]);
    setProblems({});
    setFinished(null);
    setStatus('loading');
  }, [ownerId]);
  useEffect(() => {
    if (!ownerId || !isNeeded || isLoaded.current === ownerId) return;
    let active = true;
    apiJson<{ research: Research[] }>(pathOf()).then(
      ({ research }) => {
        if (!active) return;
        isLoaded.current = ownerId;
        setRuns((now) => [...now.filter((r) => !research.some((s) => s.id === r.id)), ...research.map((r) => now.find((n) => n.id === r.id) ?? r)].sort((a, b) => b.createdAt - a.createdAt));
        setStatus('ready');
        for (const run of research) if (!run.isDone && Date.now() - run.createdAt < STILL_WANTED_MS) void work(run.id);
      },
      (err) => {
        console.warn('Earlier searches could not be loaded', err);
        if (active) setStatus('error');
      }
    );
    return () => {
      active = false;
    };
  }, [attempt, isNeeded, ownerId, work]);

  const start = useCallback<DeepResearch['start']>(
    async (question, from) => {
      const { research } = await apiJson<{ research: Research }>(pathOf(), { method: 'POST', body: JSON.stringify({ id: crypto.randomUUID(), question, ...from }) });
      put(research);
      void work(research.id);
      return research;
    },
    [put, work]
  );
  const load = useCallback(async (id: string) => put((await apiJson<{ research: Research }>(pathOf(id))).research), [put]);
  const retry = useCallback(
    (id: string) => {
      setProblems(({ [id]: _, ...rest }) => rest);
      void work(id);
    },
    [work]
  );
  const remove = useCallback(async (id: string) => {
    await apiJson(pathOf(id), { method: 'DELETE' });
    gone.current.add(id);
    setRuns((list) => list.filter((r) => r.id !== id));
    setFinished((now) => (now?.id === id ? null : now));
  }, []);
  const link = useCallback((id: string, key: string, paperId: string) => {
    setRuns((list) => list.map((r) => (r.id === id ? { ...r, added: { ...r.added, [key]: paperId } } : r)));
    // Without it the paper is still known by its title
    apiJson(`${pathOf(id)}/papers/${key}`, { method: 'PATCH', body: JSON.stringify({ paperId }) }).catch((err) => console.warn('A found paper could not be linked', err));
  }, []);
  const dismiss = useCallback(() => setFinished(null), []);
  const reload = useCallback(() => {
    setStatus('loading');
    setAttempt((n) => n + 1);
  }, []);

  return useMemo(
    () => ({ enabled: Boolean(ownerId), status, runs, problems, start, load, retry, remove, link, finished, dismiss, reload }),
    [dismiss, finished, link, load, ownerId, problems, reload, remove, retry, runs, start, status]
  );
}
