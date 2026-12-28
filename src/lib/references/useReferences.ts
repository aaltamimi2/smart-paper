import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PaperDocument } from '../../types/paper';
import type { KnownReference, KnownReferences } from '../../types/references';
import { apiJson } from '../paperStore';
import { keyOf, linksOf, type PaperLinks, type Reference } from './cited';
import { libraryFinder } from './shelf';

/** The works that the open paper cites, with what is known of them */
export interface References {
  links: PaperLinks;
  list: Reference[];
  /** Whether works can be looked up and rated, which needs a library of the reader's own */
  enabled: boolean;
  keyOf: (index: number) => string;
  known: (index: number) => KnownReference | undefined;
  /** The paper of the library that an entry names */
  owned: (index: number) => PaperDocument | undefined;
  /** Asks the archives for a work that the reader opened, unless they were asked before */
  look: (index: number) => void;
  /** Why looking up an entry failed */
  problemWith: (index: number) => string | undefined;
  stars: Rating;
}

export interface Rating {
  /** The stars were given, by an AI or by citations */
  isDone: boolean;
  byCounts: boolean;
  /** What is being done: the works are looked up first, then weighed */
  step: 'find' | 'rate' | null;
  problem: string | null;
  /** Gives stars to the whole list, and says whether that worked. With `again` the AI is asked and paid once more. */
  start: (again?: boolean) => Promise<boolean>;
}

interface Options {
  papers: PaperDocument[];
  enabled: boolean;
  provider: string;
  keys: Record<string, string>;
}

const NOTHING: KnownReferences = {};
export const messageOf = (err: unknown) => (err instanceof Error && err.message) || 'This did not work. Try again in a moment.';

export function useReferences(paper: PaperDocument, { papers, enabled, provider, keys }: Options): References {
  const { segments, unread } = paper;
  const links = useMemo(() => linksOf({ segments, unread }), [segments, unread]);
  const list = links.references;
  const names = useMemo(() => list.map(keyOf), [list]);
  const canAsk = enabled && list.length > 0;
  const path = `/api/papers/${encodeURIComponent(paper.id)}/references`;

  const [saved, setSaved] = useState<{ path: string; known: KnownReferences }>({ path, known: NOTHING });
  const known = saved.path === path ? saved.known : NOTHING;
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [step, setStep] = useState<Rating['step']>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const latest = useRef({ path, known, provider, keys });
  latest.current = { path, known, provider, keys };
  const asking = useRef(new Set<string>());

  /** What came for a paper that was left meanwhile is on the server */
  const put = useCallback((of: string, more: KnownReferences) => {
    if (of !== latest.current.path) return;
    setSaved((now) => ({ path: of, known: { ...(now.path === of ? now.known : NOTHING), ...more } }));
  }, []);

  useEffect(() => {
    if (!canAsk) return;
    setStep(null);
    setProblem(null);
    apiJson<{ references: KnownReferences }>(path).then(
      ({ references }) => put(path, references),
      (err) => console.warn('The references could not be loaded', err)
    );
  }, [canAsk, path, put]);

  const ask = useCallback(
    async (at: 'look' | 'stars', body: object, headers?: Record<string, string>) => {
      const of = latest.current.path;
      const { references } = await apiJson<{ references: KnownReferences }>(`${of}/${at}`, { method: 'POST', headers, body: JSON.stringify(body) });
      put(of, references);
      return references;
    },
    [put]
  );

  const look = useCallback(
    async (index: number) => {
      const key = names[index];
      const now = latest.current.known[key];
      if (!canAsk || !key || asking.current.has(key) || now?.isDetailed || (now?.isLookedUp && !now.work)) return;
      asking.current.add(key);
      setProblems(({ [key]: _, ...rest }) => rest);
      try {
        // Its title and where it came out are there soon, its abstract and an open copy take longer
        const { [key]: seen } = now?.isLookedUp ? latest.current.known : await ask('look', { keys: [key] });
        if (seen?.work && !seen.isDetailed) await ask('look', { keys: [key], detail: true });
      } catch (err) {
        setProblems((all) => ({ ...all, [key]: messageOf(err) }));
      } finally {
        asking.current.delete(key);
      }
    },
    [ask, canAsk, names]
  );

  const isRating = useRef(false);
  const start = useCallback(
    async (again = false) => {
      if (isRating.current) return false;
      isRating.current = true;
      const { path: of, provider, keys } = latest.current;
      const show = (next: Rating['step']) => of === latest.current.path && setStep(next);
      setProblem(null);
      try {
        show('find');
        // Without the archives the stars go by what the model knows
        if (!again) await ask('stars', { step: 'find' }).catch((err) => console.warn('Some works could not be looked up', err));
        show('rate');
        if (of !== latest.current.path) return false;
        await ask('stars', { step: 'rate', provider, again }, keys);
        return true;
      } catch (err) {
        if (of === latest.current.path) setProblem(messageOf(err));
        return false;
      } finally {
        isRating.current = false;
        show(null);
      }
    },
    [ask]
  );

  // Each reading spot that is saved makes a new list of the same papers, in another order
  const others = useRef(papers);
  others.current = papers.filter((p) => p.id !== paper.id);
  const shelf = others.current.map((p) => `${p.id} ${p.title}`).sort().join('\n');
  const owned = useMemo(() => {
    const find = libraryFinder(others.current);
    const found = new Map<number, string | undefined>();
    return (index: number) => {
      if (!found.has(index)) found.set(index, find(list[index], known[names[index]])?.id);
      return others.current.find((p) => p.id === found.get(index));
    };
    // `shelf` stands for the papers
  }, [known, list, names, shelf]);
  const rated = Object.values(known).find((r) => r.ratedBy);
  const stars = useMemo<Rating>(
    () => ({ isDone: Boolean(rated), byCounts: rated?.ratedBy === 'counts', step, problem, start }),
    [problem, rated, start, step]
  );
  return useMemo(
    () => ({
      links,
      list,
      enabled: canAsk,
      keyOf: (i) => names[i],
      known: (i) => known[names[i]],
      owned,
      look,
      problemWith: (i) => problems[names[i]],
      stars,
    }),
    [canAsk, known, links, list, look, names, owned, problems, stars]
  );
}
