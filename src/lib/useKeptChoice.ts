import { useCallback, useState } from 'react';

/** Yes or no, kept on this device. */
export function useKeptChoice(key: string, standard: boolean): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      const kept = localStorage.getItem(key);
      return kept === null ? standard : kept === '1';
    } catch {
      return standard;
    }
  });
  const change = useCallback(
    (next: boolean) => {
      setOn(next);
      try {
        localStorage.setItem(key, next ? '1' : '0');
      } catch {
        // Without storage, the choice lasts until the page closes
      }
    },
    [key]
  );
  return [on, change];
}
