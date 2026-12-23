import { useCallback, useEffect, useRef, useState } from 'react';
import { saveQueue, subscribeQueue } from './paperStore';
import type { Queue } from './queue';

type Change = (queue: Queue) => Queue;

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
      show(next);
      saveQueue(ownerId, next).catch(() => failed.current());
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
        show(saved);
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
