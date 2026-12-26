import { useCallback, useEffect, useRef, useState } from 'react';
import { dropKept, readKept, writeKept } from '../kept';
import { accountFollowing, accountTopics, type AccountValue } from '../paperStore';
import type { FollowedSources } from './following';

const TOPICS_KEY = 'smart_paper_topics_v1';
const SOURCES_KEY = 'smart_paper_following_v1';

interface Shared<T> {
  value: T;
  change: (value: T) => void;
  /** The account did not take it, so it is on this device only */
  onlyHere: boolean;
}

/** What the reader follows, the same on every device. This device keeps a copy under `field`, which shows at once. */
function useShared<T>(ownerId: string, storageKey: string, field: string, account: AccountValue<T>, empty: T, isEmpty: (value: T) => boolean): Shared<T> {
  const [value, setValue] = useState<T>(() => {
    const kept = readKept<Record<string, unknown> | null>(storageKey, null);
    return kept?.ownerId === ownerId && kept[field] ? (kept[field] as T) : empty;
  });
  const [onlyHere, setOnlyHere] = useState(false);
  const current = useRef(value);
  const latest = useRef({ isEmpty });
  latest.current = { isEmpty };

  const show = useCallback(
    (next: T) => {
      current.current = next;
      setValue(next);
      writeKept(storageKey, { ownerId, [field]: next });
    },
    [field, ownerId, storageKey]
  );
  const save = useCallback(
    (next: T) => {
      account.save(ownerId, next).then(
        () => setOnlyHere(false),
        () => {
          // A later change may be saved by now
          if (current.current === next) setOnlyHere(true);
        }
      );
    },
    [account, ownerId]
  );

  useEffect(
    () =>
      account.subscribe(
        ownerId,
        (saved) => {
          if (saved) show(saved);
          // What was chosen before the account could keep it is handed over now
          else if (!latest.current.isEmpty(current.current)) save(current.current);
        },
        () => setOnlyHere(!latest.current.isEmpty(current.current))
      ),
    [account, ownerId, save, show]
  );

  const change = useCallback(
    (next: T) => {
      show(next);
      save(next);
    },
    [save, show]
  );
  return { value, change, onlyHere };
}

const NO_TOPICS: string[] = [];
const NO_SOURCES: FollowedSources = { journals: [], authors: [] };

export interface FollowedTopics {
  topics: string[];
  change: (topics: string[]) => void;
}

/** The topics that the reader follows */
export function useTopics(ownerId: string): FollowedTopics & { onlyHere: boolean } {
  const { value, change, onlyHere } = useShared(ownerId, TOPICS_KEY, 'topics', accountTopics, NO_TOPICS, (topics) => !topics.length);
  return { topics: value, change, onlyHere };
}

/** The journals and authors that the reader follows */
export function useFollowing(ownerId: string): FollowedSources & { change: (sources: FollowedSources) => void; onlyHere: boolean } {
  const { value, change, onlyHere } = useShared(ownerId, SOURCES_KEY, 'following', accountFollowing, NO_SOURCES, (s) => !s.journals.length && !s.authors.length);
  return { ...value, change, onlyHere };
}

/** What is followed says what the reader works on, so it leaves this device with the sign-out. */
export function forgetFollowing(): void {
  dropKept(TOPICS_KEY);
  dropKept(SOURCES_KEY);
}
