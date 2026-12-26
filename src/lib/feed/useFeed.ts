import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { auth } from '../session';
import { dropKept, readKept, writeKept } from '../kept';
import { MAX_TOPICS, type Article } from './articles';
import { authorOf, issnOf, kindOf, MOST_FOLLOWED } from './following';
import { dropFigure, forgetFigures, keepFigure, keptFigure } from './figures';

const STORAGE_KEY = 'smart_paper_feed_v1';
const FRESH_MS = 2 * 3600_000;
/** Older articles than this are not worth showing while new ones load */
const KEEP_MS = 3 * 86_400_000;
/** The hot ones, every topic, every journal and every author */
const MAX_KEPT = 1 + MAX_TOPICS + 2 * MOST_FOLLOWED;
/** A device has room for about five megabytes, so of a journal it keeps the newest until the server is asked again */
const STORED_PER_JOURNAL = 12;

interface Answer {
  at: number;
  articles: Article[];
  /** The words a topic was searched as, such as "molecular dynamics" for "MD" */
  searchedAs?: string;
  /** The archives that did not answer */
  missed?: string[];
}

type Kept = Record<string, Answer>;

/** 'hot', or the key of something that is followed (following.ts) */
type Key = string;

let kept: Kept | null = null;
/** Those that may take room on the device. The rest were only looked at, and stay until the page closes. */
const lasting = new Set<Key>();

function earlier(): Kept {
  if (!kept) {
    kept = readKept<Kept>(STORAGE_KEY, {});
    for (const key of Object.keys(kept)) lasting.add(key);
  }
  return kept;
}

/** Whether something can be shown for a key without asking the server */
export const isKept = (key: Key) => key in earlier();

/** On the next visit the rest of a journal is asked for */
const shortened = ([key, a]: [Key, Answer]): [Key, Answer] =>
  key.startsWith('journal ') && a.articles.length > STORED_PER_JOURNAL
    ? [key, { ...a, at: a.at - FRESH_MS, articles: a.articles.slice(0, STORED_PER_JOURNAL) }]
    : [key, a];

function keep(answers: Kept): void {
  const all = Object.entries({ ...earlier(), ...answers })
    .filter(([, a]) => Date.now() - a.at < KEEP_MS)
    .sort(([, a], [, b]) => b.at - a.at);
  kept = Object.fromEntries(all);
  const stored = all.filter(([key]) => lasting.has(key)).slice(0, MAX_KEPT);
  // Where there is no room for them, this page keeps them until it closes
  if (!writeKept(STORAGE_KEY, Object.fromEntries(stored.map(shortened)))) dropKept(STORAGE_KEY);
}

/** What was fetched follows from the reader's topics, so it leaves this device with the sign-out. */
export function forgetFeed(): void {
  kept = {};
  lasting.clear();
  figures.clear();
  forgetFigures();
  dropKept(STORAGE_KEY);
}

/** Asks for articles in the name of the reader */
export async function postAsReader(path: string, body: object): Promise<Response> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in to see new articles.');
  const resp = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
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
  missed?: string[];
}

interface Asked {
  answer: Answer;
  /** Newer articles should follow */
  due: boolean;
}

function readAnswer(key: Key, found: Found, due: boolean): Asked {
  // When an archive was down, what it gave last time still counts
  const before = found.complete ? [] : (earlier()[key]?.articles ?? []);
  const refs = new Set(found.papers.map((p) => p.ref));
  const answer: Answer = {
    // One without every archive is kept as over its time already, so that a later visit shows it and asks again
    at: Date.now() - (due || found.missed?.length ? FRESH_MS : 0),
    articles: [...found.papers, ...before.filter((a) => !refs.has(a.ref))],
    searchedAs: found.searchedAs,
    ...(found.missed?.length && { missed: found.missed }),
  };
  return { answer, due };
}

/**
 * Without `wait` the server answers at once with what it has, and says whether newer articles are due.
 * With it, the answer has the newest articles, which can take several seconds.
 */
async function ask(key: Key, wait: boolean): Promise<Asked> {
  const resp = await (key === 'hot'
    ? postAsReader('/api/feed/hot', { wait })
    : postAsReader('/api/feed/topic', { topic: key.slice('topic '.length), wait }));
  const asked = readAnswer(key, (await resp.json()) as Found, resp.headers.get('X-Feed-Due') === '1');
  keep({ [key]: asked.answer });
  return asked;
}

/** Crossref takes one request at a time, and nobody is waiting for these with an empty page */
let lastWait: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const done = lastWait.then(work);
  lastWait = done.catch(() => {});
  return done;
}

/** What one request asks for. For every open article the server looks up its files, and it may make 1000 requests for one of ours. */
const PER_REQUEST = { journal: 8, author: 8 };

async function askTogether(journals: Key[], authors: Key[], wait: boolean): Promise<Record<Key, Asked>> {
  const resp = await postAsReader('/api/feed/followed', { journals: journals.map(issnOf), authors: authors.map(authorOf), wait });
  const found = (await resp.json()) as Record<'journals' | 'authors', (Found & { due: boolean })[]>;
  const asked = Object.fromEntries([
    ...journals.map((key, i) => [key, readAnswer(key, found.journals[i], found.journals[i].due)]),
    ...authors.map((key, i) => [key, readAnswer(key, found.authors[i], found.authors[i].due)]),
  ]) as Record<Key, Asked>;
  keep(Object.fromEntries(Object.entries(asked).map(([key, { answer }]) => [key, answer])));
  return asked;
}

interface Waiting {
  key: Key;
  resolve: (asked: Asked) => void;
  reject: (err: unknown) => void;
}

/** Journals and authors that are asked for at the same moment go out in few requests */
function createBatch(wait: boolean): (key: Key) => Promise<Asked> {
  let waiting: Waiting[] = [];
  /** Those asked for last come first, because the reader may have scrolled past the others */
  const take = (kind: 'journal' | 'author') => {
    const some = waiting.filter((w) => kindOf(w.key) === kind).slice(-PER_REQUEST[kind]);
    waiting = waiting.filter((w) => !some.includes(w));
    return some;
  };
  const askSome = async () => {
    const [journals, authors] = [take('journal'), take('author')];
    const group = [...journals, ...authors];
    try {
      const asked = await askTogether(journals.map((w) => w.key), authors.map((w) => w.key), wait);
      for (const w of group) w.resolve(asked[w.key]);
    } catch (err) {
      for (const w of group) w.reject(err);
    }
  };
  let isSending = false;
  const send = async () => {
    while (waiting.length) {
      const sent = wait ? inTurn(askSome) : askSome();
      // What is asked for until its turn comes goes with it
      if (wait) await sent;
    }
    isSending = false;
  };
  return (key) =>
    new Promise((resolve, reject) => {
      waiting.push({ key, resolve, reject });
      if (!isSending) setTimeout(send);
      isSending = true;
    });
}
const askFirst = createBatch(false);
const askLatest = createBatch(true);

const isTogether = (key: Key) => key !== 'hot' && kindOf(key) !== 'topic';

function askNewest(key: Key): Promise<Answer> {
  return (isTogether(key) ? askLatest(key) : inTurn(() => ask(key, true))).then(({ answer }) => answer);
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
  // Of a journal, the server has more than this device
  if (earlier()[key] && !isTogether(key)) {
    const newest = askNewest(key);
    started = { first: newest, newest };
  } else {
    const asked = isTogether(key) ? askFirst(key) : ask(key, false);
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
  found: ({ key: Key } & Pick<Answer, 'articles' | 'searchedAs' | 'missed'>)[];
  /** Still on their way, with nothing to show yet */
  loading: Key[];
  /** Nothing was found so far, and the slower archives have yet to answer */
  searching: Key[];
  failed: Key[];
  retry: () => void;
  /** Shows what has arrived since, for when the reader starts another list and has no place in it to lose */
  refresh: () => void;
}

interface FeedOptions {
  /** For journals that the reader only looks through, which would fill the device */
  isBrowsing?: boolean;
  /** Whether newer articles may take the place of the ones that show */
  mayReplace?: () => boolean;
}

/** Replacing the list under a reader who has scrolled into it would lose their place */
const isAtTop = () => window.scrollY < 200;

/**
 * New articles by key. Those from an earlier visit show at once. If they are over two hours old, new
 * ones are fetched and take their place while the reader is still at the top of the page.
 */
export function useFeed(keys: Key[], { isBrowsing = false, mayReplace = isAtTop }: FeedOptions = {}): Feed {
  const [answers, setAnswers] = useState<Kept>(() => ({ ...earlier() }));
  const [failed, setFailed] = useState<Key[]>([]);
  const [searching, setSearching] = useState<Key[]>([]);
  const [attempt, setAttempt] = useState(0);
  const wanted = keys.join('\n');
  const shown = useRef(answers);
  shown.current = answers;
  const may = useRef(mayReplace);
  may.current = mayReplace;

  useEffect(() => {
    let current = true;
    setFailed([]);
    setSearching([]);
    for (const key of wanted ? wanted.split('\n') : []) {
      const stored = earlier()[key];
      if (!isBrowsing) lasting.add(key);
      if (stored && !shown.current[key]) setAnswers((a) => ({ ...a, [key]: stored }));
      if (stored && Date.now() - stored.at < FRESH_MS) continue;
      if (stored && !stored.articles.length) setSearching((s) => [...s, key]);
      const show = (answer: Answer) => {
        if (current && (!shown.current[key] || may.current())) setAnswers((a) => ({ ...a, [key]: answer }));
      };
      const done = () => current && setSearching((s) => s.filter((k) => k !== key));
      const { first, newest } = load(key);
      first.then(
        (answer) => {
          show(answer);
          const hasNone = current && answer.articles.length === 0;
          if (hasNone) setSearching((s) => [...s, key]);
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
        () => {
          if (current && !shown.current[key]?.articles.length) setFailed((f) => [...f, key]);
          done();
        }
      );
    }
    return () => {
      current = false;
    };
  }, [attempt, isBrowsing, wanted]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const refresh = useCallback(() => setAnswers((now) => ({ ...now, ...earlier() })), []);
  // Apart from the rest, because a new `found` has the articles ranked again
  const found = useMemo(
    () => (wanted ? wanted.split('\n') : []).flatMap((key) => (answers[key] ? [{ key, ...answers[key] }] : [])),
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
      refresh,
    };
  }, [answers, failed, found, refresh, retry, searching, wanted]);
}

const figures = new Map<string, Promise<string | null>>();
/** Papers whose address is from an earlier visit, so its picture may be gone by now */
const fromEarlier = new Set<string>();

/** The first figure of an arXiv paper, looked up when its card comes near the screen. */
export function findFigure(ref: string): Promise<string | null> {
  const known = figures.get(ref);
  if (known) return known;
  const before = keptFigure(ref);
  if (before) fromEarlier.add(ref);
  const asked = before
    ? Promise.resolve(before)
    : postAsReader('/api/feed/figure', { ref })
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
