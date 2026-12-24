import { useCallback, useEffect, useRef, useState } from 'react';
import { saveQueue, subscribeQueue } from './paperStore';
import { refOf, savedQueue, type Queue } from './queue';

type Change = (queue: Queue) => Queue;

const same = (a: Queue, b: Queue) => a.length === b.length && a.every((entry, i) => entry === b[i]);

/** The reader's queue, the same on every device. Changes show at once and are saved behind the scenes. */
export function useQueueIds(ownerId: string | null, onSaveFailed: () => void): [Queue, (change: Change) => void] {
  const [queue, setQueue] = useState<Queue>([]);
  const current = useRef<Queue>([]);
  const loaded = useRef(false);
  /** Changes made before the saved queue arrived, so that they add to it and don't replace it */
  const waiting = useRef<Change[]>([]);
  const failed = useRef(onSaveFailed);
  failed.current = onSaveFailed;

  const show = useCallback((next: Queue) => {
    current.current = next;
    setQueue(next);
  }, []);

  const change = useCallback(
    (fn: Change) => {
      if (!ownerId) return;
      if (!loaded.current) {
        waiting.current.push(fn);
        return;
      }
      const next = fn(current.current);
      if (next === current.current) return;
      const saved = savedQueue(next);
      const unsaved = !same(saved, savedQueue(current.current));
      show(next);
      if (unsaved) {
        // Without a signal it is kept and sent later
        saveQueue(ownerId, saved).then(
          (isSaved) => !isSaved && navigator.onLine && failed.current(),
          () => failed.current()
        );
      }
    },
    [ownerId, show]
  );

  useEffect(() => {
    if (!ownerId) return;
    const arrived = () => {
      loaded.current = true;
      waiting.current.splice(0).forEach(change);
    };
    const unsubscribe = subscribeQueue(
      ownerId,
      (saved) => {
        // Papers still being downloaded are missing from what is saved, so they aren't taken out here.
        if (!same(saved, savedQueue(current.current))) show([...saved, ...current.current.filter((entry) => refOf(entry) !== null)]);
        arrived();
      },
      arrived
    );
    return () => {
      unsubscribe();
      loaded.current = false;
      waiting.current = [];
      show([]);
    };
  }, [change, ownerId, show]);

  return [queue, change];
}
