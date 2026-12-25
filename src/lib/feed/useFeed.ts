import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MAX_TOPICS } from './articles';
import { auth } from '../firebase';
import type { Article } from './articles';
import { dropFigure, forgetFigures, keepFigure, keptFigure } from './figures';

const STORAGE_KEY = 'smart_paper_feed_v1';
const FRESH_MS = 2 * 3600_000;
/** Older articles than this are not worth showing while new ones load */
const KEEP_MS = 3 * 86_400_000;
/** The hot ones and every topic */
const MAX_KEPT = MAX_TOPICS + 1;
/** How long the page says that the slower archives are still answering. What they bring later still shows. */
const SEARCHING_MS = 5000;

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
  figures.clear();
  forgetFigures();
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing was stored
  }
}

async function request(path: string, body: object): Promise<Response> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in to see new articles.');
  const resp = await fetch(`/api/feed/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify(body),
  });
  if (!resp.ok) throw new Error(`New articles could not be loaded (${resp.status}).`);
  if (auth.currentUser?.uid !== user.uid) throw new Error('The account changed.');
  return resp;
}

interface Found {
  papers: Article[];
  complete: boolean;
  searchedAs?: string;
}

/**
 * Without `wait` the server answers at once with what it has, and says whether newer articles are due.
 * With it, the answer has the newest articles, which can take several seconds.
 */
async function ask(key: Key, wait: boolean): Promise<{ answer: Answer; due: boolean }> {
  const resp = await (key === 'hot'
    ? request('hot', { wait })
    : request('topic', { topic: key.slice('topic '.length), wait }));
  const found = (await resp.json()) as Found;
  const due = resp.headers.get('X-Feed-Due') === '1';
  // When an archive was down, what it gave last time still counts
  const before = found.complete ? [] : (readKept()[key]?.articles ?? []);
  const refs = new Set(found.papers.map((p) => p.ref));
  const answer: Answer = {
    // Kept as one that is over its time already, so that a later visit shows it and asks for newer ones
    at: Date.now() - (due ? FRESH_MS : 0),
    articles: [...found.papers, ...before.filter((a) => !refs.has(a.ref))],
    searchedAs: found.searchedAs,
  };
  keep(key, answer);
  return { answer, due };
}

/** ChemRxiv's list takes one request at a time, and nobody is waiting for these with an empty page */
let lastWait: Promise<unknown> = Promise.resolve();
function askNewest(key: Key): Promise<Answer> {
  const asked = lastWait.then(() => ask(key, true)).then(({ answer }) => answer);
  lastWait = asked.catch(() => {});
  return asked;
}

interface Load {
  /** What can be shown at once. With an earlier visit's articles on the page, the same as `newest`. */
  first: Promise<Answer>;
  newest: Promise<Answer>;
}

const loading = new Map<Key, Load>();
function load(key: Key): Load {
  const running = loading.get(key);
  if (running) return running;
  let started: Load;
  if (readKept()[key]) {
    const newest = askNewest(key);
    started = { first: newest, newest };
  } else {
    const asked = ask(key, false);
    started = {
      first: asked.then(({ answer }) => answer),
      newest: asked.then(({ answer, due }) => (due ? askNewest(key) : answer)),
    };
  }
  loading.set(key, started);
  const done = () => loading.delete(key);
  started.newest.then(done, done);
  return started;
}

export interface Feed {
  /** The articles of each key that has arrived */
  found: { key: Key; articles: Article[]; searchedAs?: string }[];
  /** Still on their way, with nothing to show yet */
  loading: Key[];
  /** Nothing was found so far, and the slower archives have yet to answer */
  searching: Key[];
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
  const [searching, setSearching] = useState<Key[]>([]);
  const [attempt, setAttempt] = useState(0);
  const wanted = keys.join('\n');
  const shown = useRef(answers);
  shown.current = answers;

  useEffect(() => {
    let current = true;
    setFailed([]);
    setSearching([]);
    for (const key of wanted ? wanted.split('\n') : []) {
      const stored = readKept()[key];
      if (stored && !shown.current[key]) setAnswers((a) => ({ ...a, [key]: stored }));
      if (stored && Date.now() - stored.at < FRESH_MS) continue;
      const show = (answer: Answer) => {
        // Replacing the list under a reader who has scrolled into it would lose their place
        if (current && (!shown.current[key] || window.scrollY < 200)) setAnswers((a) => ({ ...a, [key]: answer }));
      };
      const { first, newest } = load(key);
      first.then(
        (answer) => {
          show(answer);
          const hasNone = current && answer.articles.length === 0;
          if (hasNone) setSearching((s) => [...s, key]);
          if (hasNone) window.setTimeout(() => done(), SEARCHING_MS);
          const done = () => current && setSearching((s) => s.filter((k) => k !== key));
          newest.then(
            (latest) => {
              if (latest !== answer) show(latest);
              done();
            },
            () => {
              // Without the newest ones, the first ones stay on the page
              if (current && hasNone) setFailed((f) => [...f, key]);
              done();
            }
          );
        },
        () => current && !shown.current[key] && setFailed((f) => [...f, key])
      );
    }
    return () => {
      current = false;
    };
  }, [attempt, wanted]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  // Apart from the rest, because a new `found` has the articles ranked again
  const found = useMemo(
    () => (wanted ? wanted.split('\n') : []).flatMap((key) => (answers[key] ? [{ key, articles: answers[key].articles, searchedAs: answers[key].searchedAs }] : [])),
    [answers, wanted]
  );
  return useMemo(() => {
    const list = wanted ? wanted.split('\n') : [];
    return {
      found,
      loading: list.filter((key) => !answers[key] && !failed.includes(key)),
      searching,
      failed,
      retry,
    };
  }, [answers, failed, found, retry, searching, wanted]);
}

const figures = new Map<string, Promise<string | null>>();
/** Papers whose address is from an earlier visit, so its picture may be gone by now */
const fromEarlier = new Set<string>();

/** The first figure of an arXiv paper, looked up when its card comes near the screen. */
export function findFigure(ref: string): Promise<string | null> {
  const known = figures.get(ref);
  if (known) return known;
  const earlier = keptFigure(ref);
  if (earlier) fromEarlier.add(ref);
  const asked = earlier
    ? Promise.resolve(earlier)
    : request('figure', { ref })
        .then((resp) => resp.json() as Promise<{ figure: string | null }>)
        .then(({ figure }) => {
          // None can also mean that arXiv didn't answer, so that isn't kept. After a sign-out, nothing is.
          if (figure && figures.get(ref) === asked) keepFigure(ref, figure);
          return figure;
        });
  figures.set(ref, asked);
  asked.catch(() => figures.delete(ref));
  return asked;
}

/** Another address for a figure whose picture didn't load. Only one from an earlier visit is asked for again, once. */
export async function replaceFigure(ref: string, broken: string): Promise<string | null> {
  if (fromEarlier.delete(ref)) {
    figures.delete(ref);
    dropFigure(ref);
  }
  const figure = await findFigure(ref);
  if (figure !== broken) return figure;
  dropFigure(ref);
  return null;
}
