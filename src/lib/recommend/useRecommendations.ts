import { useCallback, useEffect, useState } from 'react';
import type { PaperDocument } from '../../types/paper';
import { postAsReader } from '../feed/useFeed';
import { dropKept, readKept, writeKept } from '../kept';
import type { Steps } from '../steps';
import { useInSteps } from '../useInSteps';
import { rankPapers, searchGroups, type Candidate, type Recommendation } from './rank';

const STORAGE_KEY = 'smart_paper_suggestions_v1';
const KEEP_MS = 12 * 3600_000;

interface Found {
  /** The searches these came from */
  key: string;
  at: number;
  papers: Candidate[];
}

function readStored(key: string): Found | null {
  const found = readKept<Found | null>(STORAGE_KEY, null);
  return found?.key === key && Date.now() - found.at < KEEP_MS ? found : null;
}

/** The stored searches come from the library, so they must not outlive the sign-in. */
export function forgetSuggestions(): void {
  dropKept(STORAGE_KEY);
}

async function fetchCandidates(key: string): Promise<Found> {
  const resp = await postAsReader('/api/suggestions', { groups: JSON.parse(key) });
  const { papers, complete } = (await resp.json()) as { papers: Candidate[]; complete: boolean };
  const found = { key, at: Date.now(), papers };
  if (complete) writeKept(STORAGE_KEY, found);
  return found;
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
  const key = useInSteps(() => keyOf(papers), [papers]) ?? null;
  const [found, setFound] = useState<Found | null>(() => (key ? readStored(key) : null));
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || key === null) return;
    const stored = readStored(key);
    if (stored) {
      setFound(stored);
      return;
    }
    let current = true;
    setFailedKey(null);
    fetchCandidates(key).then(
      (result) => current && setFound(result),
      () => current && setFailedKey(key)
    );
    return () => {
      current = false;
    };
  }, [attempt, enabled, key]);

  // Ranked again whenever a shelf or rating changes, even while a new search runs
  const { found: rankedFrom, picks } = useInSteps(() => rank(found, papers), [found, papers]) ?? NOTHING;
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const settled = (found?.key === key && rankedFrom === found) || picks.length > 0;
  return { status: settled ? 'ready' : failedKey !== null && failedKey === key ? 'error' : 'loading', picks, retry };
}
