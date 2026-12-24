import { useCallback, useState } from 'react';

const STORAGE_KEY = 'smart_paper_sort_v1';

/** How each list is sorted, by the list's name */
function kept(): Record<string, { sort?: unknown; reversed?: unknown }> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') ?? {};
  } catch {
    return {};
  }
}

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
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...kept(), [list]: { sort, reversed } }));
      } catch {
        // Storage is full or turned off, so it lasts as long as the page
      }
    },
    [list]
  );
  return { sort, reversed, sorts, change };
}
