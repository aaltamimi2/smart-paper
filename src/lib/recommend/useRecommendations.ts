import { useCallback, useEffect, useState } from 'react';
import type { PaperDocument } from '../../types/paper';
import type { Article } from '../feed/articles';
import { postAsReader } from '../feed/useFeed';
import { dropKept, readKept, writeKept } from '../kept';
import type { Steps } from '../steps';
import { useInSteps } from '../useInSteps';
import { rankPapers, searchGroups, type Recommendation } from './rank';

const STORAGE_KEY = 'smart_paper_suggestions_v2';
/** The one before, which took the same room */
const OLD_STORAGE_KEY = 'smart_paper_suggestions_v1';
const FRESH_MS = 12 * 3600_000;
/** After an archive was down */
const INCOMPLETE_FRESH_MS = 10 * 60_000;
/** Older ones are not worth showing while new ones are looked for */
const KEEP_MS = 3 * 86_400_000;

interface Found {
  /** The searches these came from */
  key: string;
  at: number;
  complete: boolean;
  papers: Article[];
}

/** The last answer, also one to other searches: most of a library stays the same from one day to the next */
let last: Found | null = null;

function lastFound(): Found | null {
  last ??= readKept<Found | null>(STORAGE_KEY, null);
  return last && Date.now() - last.at < KEEP_MS ? last : null;
}

const isFresh = (found: Found | null, key: string) =>
  found?.key === key && Date.now() - found.at < (found.complete ? FRESH_MS : INCOMPLETE_FRESH_MS);

/** The stored searches come from the library, so they must not outlive the sign-in. */
export function forgetSuggestions(): void {
  last = null;
  running.clear();
  dropKept(STORAGE_KEY);
  dropKept(OLD_STORAGE_KEY);
}

/** Home and the queue ask for the same */
const running = new Map<string, Promise<Found>>();

function fetchFound(key: string): Promise<Found> {
  const known = running.get(key);
  if (known) return known;
  const asked = postAsReader('/api/suggestions', { groups: JSON.parse(key) })
    .then((resp) => resp.json() as Promise<{ papers: Article[]; complete: boolean }>)
    .then(({ papers, complete }) => {
      const found = { key, at: Date.now(), complete, papers };
      // After a sign-out, nothing is kept
      if (running.get(key) === asked) {
        last = found;
        dropKept(OLD_STORAGE_KEY);
        if (!writeKept(STORAGE_KEY, found)) dropKept(STORAGE_KEY);
      }
      return found;
    });
  running.set(key, asked);
  const done = () => {
    if (running.get(key) === asked) running.delete(key);
  };
  asked.then(done, done);
  return asked;
}

/**
 * New papers on the subjects of the library, in no order. Those from the last visit are there at once, and newer ones
 * take their place when they have come. Nothing is fetched until `enabled`. `papers` is null until they are known.
 */
export function useLibraryFinds(papers: PaperDocument[] | null, enabled: boolean) {
  const key = useInSteps(() => keyOf(papers), [papers]) ?? null;
  const [found, setFound] = useState<Found | null>(lastFound);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || key === null) return;
    const stored = lastFound();
    if (stored) setFound(stored);
    if (isFresh(stored, key)) return;
    let current = true;
    setFailedKey(null);
    fetchFound(key).then(
      (result) => current && setFound(result),
      () => current && setFailedKey(key)
    );
    return () => {
      current = false;
    };
  }, [attempt, enabled, key]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { found, key, hasFailed: failedKey !== null && failedKey === key, retry };
}

export interface Recommendations {
  status: 'loading' | 'ready' | 'error';
  /** Best first */
  picks: Recommendation[];
  retry: () => void;
}

const NOTHING: Ranked = { found: null, picks: [] };

interface Ranked {
  /** What these were chosen from */
  found: Found | null;
  picks: Recommendation[];
}

/** Sorted, so that reading the same papers in turn, which only changes which was read last, asks for no new search */
function* keyOf(papers: PaperDocument[] | null): Steps<string | null> {
  return papers && JSON.stringify((yield* searchGroups(papers)).sort());
}

function* rank(found: Found | null, papers: PaperDocument[] | null): Steps<Ranked> {
  return found && papers ? { found, picks: yield* rankPapers(found.papers, papers) } : NOTHING;
}

/**
 * Recent open-access papers chosen from the shelves. Nothing is fetched until `enabled`. `papers` is null until they
 * are known: the last answer stays while a new one is worked out, so no papers would be searched for as an empty library.
 */
export function useRecommendations(papers: PaperDocument[] | null, enabled: boolean): Recommendations {
  const { found, key, hasFailed, retry } = useLibraryFinds(papers, enabled);
  // Ranked again whenever a shelf or rating changes, even while a new search runs
  const { found: rankedFrom, picks } = useInSteps(() => rank(found, papers), [found, papers]) ?? NOTHING;
  const settled = (found?.key === key && rankedFrom === found) || picks.length > 0;
  return { status: settled ? 'ready' : hasFailed ? 'error' : 'loading', picks, retry };
}
