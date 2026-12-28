import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ExchangeSource, Shelf } from '../types/paper';

/** Screens live in the URL hash, so the phone's back gesture moves between them. */
export type Route =
  | { screen: 'home' }
  | { screen: 'library' }
  | { screen: 'shelf'; shelf: Shelf }
  | { screen: 'tag'; tag: string }
  | { screen: 'projects' }
  | { screen: 'project'; projectId: string }
  | { screen: 'roadmaps' }
  /** Papers to read in order */
  | { screen: 'roadmap'; roadmapId: string }
  /** What a search of the literature found */
  | { screen: 'research'; researchId: string }
  | { screen: 'challenge' }
  | { screen: 'paper'; paperId: string }
  /** The map of what a paper cites. `at` is the key of a reference to show first. */
  | { screen: 'references'; paperId: string; at?: string }
  /** `at` is a passage to show first: a segment's number, or the key of a block */
  | { screen: 'read'; paperId: string; at?: string };

const SHELF_IDS: readonly string[] = ['want', 'reading', 'read', 'dropped'] satisfies Shelf[];

const CHANGE = 'smart-paper-route';

export function parseRoute(hash: string): Route {
  const [first, id, last, at] = hash.replace(/^#\/?/, '').split('/');
  if (first === 'challenge') return { screen: 'challenge' };
  if (first === 'research' && id) return { screen: 'research', researchId: id };
  if (first === 'library') {
    if (SHELF_IDS.includes(id)) return { screen: 'shelf', shelf: id as Shelf };
    if (id === 'projects') return { screen: 'projects' };
    if (id === 'project' && last) return { screen: 'project', projectId: last };
    if (id === 'roadmaps') return { screen: 'roadmaps' };
    if (id === 'roadmap' && last) return { screen: 'roadmap', roadmapId: last };
    if (id === 'tag' && last) {
      try {
        return { screen: 'tag', tag: decodeURIComponent(last) };
      } catch {
        return { screen: 'library' };
      }
    }
    return { screen: 'library' };
  }
  if (first === 'paper' && id) {
    try {
      const paperId = decodeURIComponent(id);
      if (last !== 'read' && last !== 'references') return { screen: 'paper', paperId };
      return { screen: last, paperId, ...(at ? { at: decodeURIComponent(at) } : {}) };
    } catch {
      return { screen: 'home' };
    }
  }
  return { screen: 'home' };
}

function routeHash(route: Route): string {
  if (route.screen === 'library') return '#/library';
  if (route.screen === 'shelf') return `#/library/${route.shelf}`;
  if (route.screen === 'tag') return `#/library/tag/${encodeURIComponent(route.tag)}`;
  if (route.screen === 'projects') return '#/library/projects';
  if (route.screen === 'project') return `#/library/project/${route.projectId}`;
  if (route.screen === 'roadmaps') return '#/library/roadmaps';
  if (route.screen === 'roadmap') return `#/library/roadmap/${route.roadmapId}`;
  if (route.screen === 'challenge') return '#/challenge';
  if (route.screen === 'research') return `#/research/${route.researchId}`;
  if (route.screen === 'paper') return `#/paper/${encodeURIComponent(route.paperId)}`;
  if (route.screen === 'read' || route.screen === 'references') {
    const at = route.at ? `/${encodeURIComponent(route.at)}` : '';
    return `#/paper/${encodeURIComponent(route.paperId)}/${route.screen}${at}`;
  }
  return '#/';
}

/** The address of the paper being read, without the passage a link named. Null on every other screen. */
export function readingScreen(hash: string): string | null {
  const route = parseRoute(hash);
  return route.screen === 'read' ? routeHash({ screen: 'read', paperId: route.paperId }) : null;
}

function depth(): number {
  return Number(history.state?.depth) || 0;
}

/** Says how the screen looks. Asked for when the reader goes on to another one. */
let lookNow: (() => unknown) | null = null;

/**
 * How the screen looked when the reader went on from it, or null. It is kept with this page of the browser's
 * history, so that going back finds it, also after a reload.
 */
export function useLeftView<T>(look: () => T): T | null {
  const [left] = useState<T | null>(() => history.state?.view ?? null);
  const latest = useRef(look);
  latest.current = look;
  useEffect(() => {
    const give = () => latest.current();
    lookNow = give;
    return () => {
      if (lookNow === give) lookNow = null;
    };
  }, []);
  return left;
}

let wasHere = false;
/** Whether the reader went back or forward to this screen, for which the browser scrolls to where they were on it */
export const isReturn = () => wasHere;
// A link to a screen fires it too, but only a screen that was left has a state
if (typeof window !== 'undefined') window.addEventListener('popstate', (e) => (wasHere = e.state !== null));

/**
 * How the screen was left counts once. A reader who then scrolls on and leaves by the browser's own buttons leaves
 * no newer look behind, and the old one would bring them back to the wrong place.
 */
export function forgetReturn(): void {
  wasHere = false;
  if (history.state?.view != null) history.replaceState({ ...history.state, view: null }, '');
}

export function go(route: Route, options: { replace?: boolean } = {}): void {
  const hash = routeHash(route);
  if (hash === (location.hash || '#/')) return;
  wasHere = false;
  if (options.replace) history.replaceState({ depth: depth() }, '', hash);
  else {
    if (lookNow) history.replaceState({ ...history.state, view: lookNow() }, '');
    history.pushState({ depth: depth() + 1 }, '', hash);
  }
  window.dispatchEvent(new Event(CHANGE));
  window.scrollTo(0, 0);
}

/** Go back inside the app, or to the fallback when this page was opened directly. */
export function goBack(fallback: Route): void {
  if (depth() > 0) history.back();
  else go(fallback, { replace: true });
}

/** Opens what an answer rests on: a web page, or a place in a paper */
export function openSource({ paperId, at, url }: ExchangeSource): void {
  if (url && /^https?:/i.test(url)) window.open(url, '_blank', 'noopener');
  else if (paperId) go({ screen: 'read', paperId, at });
}

export function onRouteChange(onChange: () => void): () => void {
  const events = ['popstate', 'hashchange', CHANGE];
  events.forEach((name) => window.addEventListener(name, onChange));
  return () => events.forEach((name) => window.removeEventListener(name, onChange));
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(onRouteChange, () => location.hash);
  return parseRoute(hash);
}
