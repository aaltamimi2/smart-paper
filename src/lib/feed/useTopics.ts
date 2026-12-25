import { useCallback, useEffect, useRef, useState } from 'react';
import { dropKept, readKept, writeKept } from '../kept';
import { saveTopics, subscribeTopics } from '../paperStore';

const STORAGE_KEY = 'smart_paper_topics_v1';

function readLocal(ownerId: string): string[] {
  const kept = readKept<{ ownerId?: string; topics?: string[] } | null>(STORAGE_KEY, null);
  return kept?.ownerId === ownerId && Array.isArray(kept.topics) ? kept.topics : [];
}

export interface FollowedTopics {
  topics: string[];
  change: (topics: string[]) => void;
  /** The account did not take them, so they are on this device only */
  onlyHere: boolean;
}

/** The topics the reader follows, the same on every device. This device keeps a copy, which shows at once. */
export function useTopics(ownerId: string): FollowedTopics {
  const [topics, setTopics] = useState(() => readLocal(ownerId));
  const [onlyHere, setOnlyHere] = useState(false);
  const current = useRef(topics);

  const show = useCallback(
    (next: string[]) => {
      current.current = next;
      setTopics(next);
      writeKept(STORAGE_KEY, { ownerId, topics: next });
    },
    [ownerId]
  );
  const save = useCallback(
    (next: string[]) => {
      saveTopics(ownerId, next).then(
        () => setOnlyHere(false),
        () => {
          // A later change may be saved by now
          if (current.current === next) setOnlyHere(true);
        }
      );
    },
    [ownerId]
  );

  useEffect(
    () =>
      subscribeTopics(
        ownerId,
        (saved) => {
          if (saved) show(saved);
          // Topics chosen before the account could keep them are handed over now
          else if (current.current.length > 0) save(current.current);
        },
        () => setOnlyHere(current.current.length > 0)
      ),
    [ownerId, save, show]
  );

  const change = useCallback(
    (next: string[]) => {
      show(next);
      save(next);
    },
    [save, show]
  );
  return { topics, change, onlyHere };
}

/** Topics say what the reader works on, so they leave this device with the sign-out. */
export function forgetTopics(): void {
  dropKept(STORAGE_KEY);
}
