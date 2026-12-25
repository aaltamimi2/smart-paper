import { useCallback, useState } from 'react';
import { readKept, writeKept } from './kept';

const STORAGE_KEY = 'smart_paper_sort_v1';

/** How each list is sorted, by the list's name */
const kept = () => readKept<Record<string, { sort?: unknown; reversed?: unknown }>>(STORAGE_KEY, {});

export interface SortChoice<S extends string> {
  sort: S;
  reversed: boolean;
  /** What the list can be sorted by */
  sorts: readonly S[];
  change: (sort: S, reversed: boolean) => void;
}

/** The order the reader chose for a list, which this device remembers. It starts with the first of `sorts`. */
export function useSort<S extends string>(list: string, sorts: readonly S[]): SortChoice<S> {
  const [{ sort, reversed }, setChoice] = useState(() => {
    const last = kept()[list];
    const sort = sorts.find((s) => s === last?.sort);
    return { sort: sort ?? sorts[0], reversed: sort !== undefined && last.reversed === true };
  });
  const change = useCallback(
    (sort: S, reversed: boolean) => {
      setChoice({ sort, reversed });
      writeKept(STORAGE_KEY, { ...kept(), [list]: { sort, reversed } });
    },
    [list]
  );
  return { sort, reversed, sorts, change };
}
