import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { auth } from '../firebase';
import type { Article } from './articles';

const STORAGE_KEY = 'smart_paper_feed_v1';
const FRESH_MS = 2 * 3600_000;
/** Older articles than this are not worth showing while new ones load */
const KEEP_MS = 3 * 86_400_000;
const MAX_KEPT = 12;

interface Answer {
  at: number;
  articles: Article[];
  /** The words a topic was searched as, such as "molecular dynamics" for "MD" */
  searchedAs?: string;
}

type Kept = Record<string, Answer>;

/** 'hot', or 'topic …' for a followed topic */
type Key = string;

let kept: Kept | null = null;

function readKept(): Kept {
  if (kept) return kept;
  try {
    kept = (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') ?? {}) as Kept;
  } catch {
    kept = {};
  }
  return kept;
}

function keep(key: Key, answer: Answer): void {
  const all = Object.entries({ ...readKept(), [key]: answer })
    .filter(([, a]) => Date.now() - a.at < KEEP_MS)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_KEPT);
  kept = Object.fromEntries(all);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(kept));
  } catch {
    // Storage is full or switched off, so this page keeps them until it closes
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing was stored
    }
  }
}

/** What was fetched follows from the reader's topics, so it leaves this device with the sign-out. */
export function forgetFeed(): void {
  kept = {};
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was stored
  }
}

async function post<T>(path: string, body: object): Promise<T> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in to see new articles.');
  const resp = await fetch(`/api/feed/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw new Error(`New articles could not be loaded (${resp.status}).`);
  if (auth.currentUser?.uid !== user.uid) throw new Error('The account changed.');
  return resp.json() as Promise<T>;
}

interface Found {
  papers: Article[];
  complete: boolean;
  searchedAs?: string;
}

async function fetchArticles(key: Key): Promise<Answer> {
  const found = await (key === 'hot'
    ? post<Found>('hot', {})
    : post<Found>('topic', { topic: key.slice('topic '.length) }));
  // When an archive was down, what it gave last time still counts
  const before = found.complete ? [] : (readKept()[key]?.articles ?? []);
  const refs = new Set(found.papers.map((p) => p.ref));
  const answer: Answer = {
    at: Date.now(),
    articles: [...found.papers, ...before.filter((a) => !refs.has(a.ref))],
    searchedAs: found.searchedAs,
  };
  keep(key, answer);
  return answer;
}

const loading = new Map<Key, Promise<Answer>>();
function load(key: Key): Promise<Answer> {
  const running = loading.get(key) ?? fetchArticles(key).finally(() => loading.delete(key));
  loading.set(key, running);
  return running;
}

export interface Feed {
  /** The articles of each key that has arrived */
  found: { key: Key; articles: Article[]; searchedAs?: string }[];
  /** Still on their way, with nothing to show yet */
  loading: Key[];
  failed: Key[];
  retry: () => void;
}

/**
 * New articles by key. Those from an earlier visit show at once. If they are over two hours old, new
 * ones are fetched and take their place while the reader is still at the top of the page.
 */
export function useFeed(keys: Key[]): Feed {
  const [answers, setAnswers] = useState<Kept>(() => ({ ...readKept() }));
  const [failed, setFailed] = useState<Key[]>([]);
  const [attempt, setAttempt] = useState(0);
  const wanted = keys.join('\n');
  const shown = useRef(answers);
  shown.current = answers;

  useEffect(() => {
    let current = true;
    setFailed([]);
    for (const key of wanted ? wanted.split('\n') : []) {
      const stored = readKept()[key];
      if (stored && !shown.current[key]) setAnswers((a) => ({ ...a, [key]: stored }));
      if (stored && Date.now() - stored.at < FRESH_MS) continue;
      load(key).then(
        (answer) => {
          // Replacing the list under a reader who has scrolled into it would lose their place
          if (current && (!shown.current[key] || window.scrollY < 200)) setAnswers((a) => ({ ...a, [key]: answer }));
        },
        () => current && !shown.current[key] && setFailed((f) => [...f, key])
      );
    }
    return () => {
      current = false;
    };
  }, [attempt, wanted]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return useMemo(() => {
    const list = wanted ? wanted.split('\n') : [];
    return {
      found: list.flatMap((key) => (answers[key] ? [{ key, articles: answers[key].articles, searchedAs: answers[key].searchedAs }] : [])),
      loading: list.filter((key) => !answers[key] && !failed.includes(key)),
      failed,
      retry,
    };
  }, [answers, failed, retry, wanted]);
}

const figures = new Map<string, Promise<string | null>>();

/** The first figure of an arXiv paper, looked up when its card comes near the screen. */
export function findFigure(ref: string): Promise<string | null> {
  const known = figures.get(ref);
  if (known) return known;
  const asked = post<{ figure: string | null }>('figure', { ref }).then((r) => r.figure);
  figures.set(ref, asked);
  asked.catch(() => figures.delete(ref));
  return asked;
}
