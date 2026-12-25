import { useCallback, useEffect, useMemo, useState } from 'react';
import type { PaperDocument } from '../../types/paper';
import { auth } from '../firebase';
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
  try {
    const found = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Found | null;
    return found?.key === key && Date.now() - found.at < KEEP_MS ? found : null;
  } catch {
    return null;
  }
}

/** The stored searches come from the library, so they must not outlive the sign-in. */
export function forgetSuggestions(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage is switched off, so nothing was kept
  }
}

async function fetchCandidates(key: string): Promise<Found> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in to see suggestions.');
  const resp = await fetch('/api/suggestions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
    body: `{"groups":${key}}`,
  });
  if (!resp.ok) throw new Error(`Suggestions could not be loaded (${resp.status}).`);
  const { papers, complete } = (await resp.json()) as { papers: Candidate[]; complete: boolean };
  const found = { key, at: Date.now(), papers };
  if (complete && auth.currentUser?.uid === user.uid) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(found));
    } catch {
      // A full or switched-off storage only means they are fetched again
    }
  }
  return found;
}

export interface Recommendations {
  status: 'loading' | 'ready' | 'error';
  /** Best first */
  picks: Recommendation[];
  retry: () => void;
}

/** Recent open-access papers chosen from the shelves. Nothing is fetched until `enabled`. */
export function useRecommendations(papers: PaperDocument[], enabled: boolean): Recommendations {
  // Sorted, so that reading the same papers in turn, which only changes which was read last, asks for no new search
  const key = useMemo(() => JSON.stringify(searchGroups(papers).sort()), [papers]);
  const [found, setFound] = useState<Found | null>(() => readStored(key));
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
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
  const picks = useMemo(() => (found ? rankPapers(found.papers, papers) : []), [found, papers]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const settled = found?.key === key || picks.length > 0;
  return { status: settled ? 'ready' : failedKey === key ? 'error' : 'loading', picks, retry };
}
