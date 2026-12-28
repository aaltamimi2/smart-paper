import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PaperDocument } from '../../types/paper';
import type { ReferenceMap } from '../../types/references';
import { apiJson } from '../paperStore';
import { orderByCounts, placesOf } from './order';
import { messageOf, type References } from './useReferences';

/** The map of the works that a paper cites: how they hang together, and which matter most */
export interface MappedReferences {
  /** How many works of the list matter more, by the place of each. Before the ranking it goes by how often the paper names them. */
  ranks: number[];
  /** What the AI said of a work when it put the list in order */
  why: (index: number) => string | undefined;
  /** Which cites which, by their places */
  links: [citing: number, cited: number][];
  /** The list was put in order, by an AI or by counts */
  isRanked: boolean;
  byCounts: boolean;
  /** What is being done */
  step: 'find' | 'rate' | 'link' | 'rank' | null;
  problem: string | null;
  /** Looks everything up and puts the list in order. With `again` the AI is asked and paid once more. */
  start: (again?: boolean) => Promise<void>;
}

const EMPTY: ReferenceMap = { links: null, order: null };

interface Options {
  provider: string;
  keys: Record<string, string>;
  onRanked: () => void;
}

export function useReferenceMap(paper: PaperDocument, references: References, { provider, keys, onRanked }: Options): MappedReferences {
  const { list, links: found, enabled, keyOf, stars } = references;
  const path = `/api/papers/${encodeURIComponent(paper.id)}/references/map`;
  const [map, setMap] = useState<ReferenceMap>(EMPTY);
  const [step, setStep] = useState<'link' | 'rank' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const latest = useRef({ path, provider, keys, stars, onRanked });
  latest.current = { path, provider, keys, stars, onRanked };

  useEffect(() => {
    setMap(EMPTY);
    if (!enabled) return;
    let active = true;
    apiJson<{ map: ReferenceMap }>(path).then(
      (saved) => active && setMap(saved.map),
      (err) => console.warn('The map of references could not be loaded', err)
    );
    return () => {
      active = false;
    };
  }, [enabled, path]);

  const isBusy = useRef(false);
  const start = useCallback(async (again = false) => {
    if (isBusy.current) return;
    isBusy.current = true;
    const { path: of, provider, keys, stars } = latest.current;
    const ask = async (body: object, headers?: Record<string, string>) => {
      const saved = await apiJson<{ map: ReferenceMap }>(of, { method: 'POST', headers, body: JSON.stringify(body) });
      if (of === latest.current.path) setMap(saved.map);
    };
    setProblem(null);
    try {
      // The stars tell the AI what is known of each work, and looking the works up gives the archives' numbers
      if (!stars.isDone && !(await stars.start())) return;
      setStep('link');
      // Without the links there is still an order, and the next ranking asks for them again
      await ask({ step: 'link' }).catch((err) => console.warn('What the references cite could not be looked up', err));
      setStep('rank');
      await ask({ step: 'rank', provider, again }, keys);
      latest.current.onRanked();
    } catch (err) {
      if (of === latest.current.path) setProblem(messageOf(err));
    } finally {
      isBusy.current = false;
      setStep(null);
    }
  }, []);

  const byKey = useMemo(() => new Map(list.map(({ index }) => [keyOf(index), index])), [keyOf, list]);
  const byPlaces = useMemo(() => {
    const places = placesOf(paper.segments, found);
    return orderByCounts(list.map(({ index }) => ({ places: places.get(index)?.length ?? 0, citedHere: 0 })));
  }, [found, list, paper.segments]);
  const { order } = map;
  const ranks = useMemo(() => {
    // An entry that was not in the list when it was put in order comes at the end
    const ranked = (order ?? []).flatMap(({ key }) => byKey.get(key) ?? []);
    const isIn = new Set(ranked);
    const all = [...ranked, ...byPlaces.filter((index) => !isIn.has(index))];
    const ranks = new Array<number>(list.length);
    all.forEach((index, rank) => (ranks[index] = rank));
    return ranks;
  }, [byKey, byPlaces, list.length, order]);
  const reasons = useMemo(() => new Map((order ?? []).map(({ key, why }) => [key, why])), [order]);
  const links = useMemo(
    () =>
      (map.links ?? []).flatMap(([a, b]): [number, number][] => {
        const [from, to] = [byKey.get(a), byKey.get(b)];
        return from === undefined || to === undefined ? [] : [[from, to]];
      }),
    [byKey, map.links]
  );

  return {
    ranks,
    why: (index) => reasons.get(keyOf(index)),
    links,
    isRanked: order !== null,
    byCounts: map.rankedBy === 'counts',
    step: step ?? stars.step,
    problem: problem ?? stars.problem,
    start,
  };
}
