import { useCallback, useState } from 'react';
import { readKept, writeKept } from './kept';

/** Yes or no, kept on this device. */
export function useKeptChoice(key: string, standard: boolean): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => Boolean(readKept<boolean | number>(key, standard)));
  const change = useCallback(
    (next: boolean) => {
      setOn(next);
      writeKept(key, next ? 1 : 0);
    },
    [key]
  );
  return [on, change];
}
