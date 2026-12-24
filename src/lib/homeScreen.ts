/**
 * Smart Paper opened from a phone's Home Screen. Such an app has no address bar and no reload button,
 * and the phone keeps it open for days. So it must find out by itself when the sign-in has run out or a
 * new version is live, and open where the reader was.
 *
 * There is deliberately no service worker. It could show an old version after a deploy, stand in the way
 * of the login page, and keep papers on the device.
 */

import { onRouteChange, readingScreen } from './route';

const SCREEN_KEY = 'smart_paper_last_screen_v1';
const CHECK_EVERY_MS = 60_000;

export const isHomeScreenApp: boolean =
  typeof window !== 'undefined' &&
  ((navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia('(display-mode: standalone)').matches);

/** Call before the first render. Phones start the app at its front page, even in the middle of a paper. */
export function openLastScreen(): void {
  if (!isHomeScreenApp) return;
  document.documentElement.classList.add('is-app');
  try {
    const last = localStorage.getItem(SCREEN_KEY);
    const atFrontPage = ['', '#', '#/'].includes(location.hash);
    if (last && atFrontPage && !location.search) history.replaceState(null, '', last);
  } catch {
    // Storage is turned off, so the app opens at its front page.
  }
  const remember = () => {
    try {
      const screen = readingScreen(location.hash);
      if (screen) localStorage.setItem(SCREEN_KEY, screen);
      else localStorage.removeItem(SCREEN_KEY);
    } catch {
      // Storage is full or turned off.
    }
  };
  remember();
  onRouteChange(remember);
}

/** `unknown` also stands for no signal. */
export type AppState = 'current' | 'outdated' | 'signedOut' | 'unknown';

const entryScript = (html: string) => html.match(/\/assets\/index-[\w-]+\.js/)?.[0];

let lastCheck: { at: number; state: Promise<AppState> } | null = null;

async function askServer(): Promise<AppState> {
  try {
    const resp = await fetch('/', {
      credentials: 'same-origin',
      cache: 'no-store',
      // The login page is on another site, where a request from here can't follow
      redirect: 'manual',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (resp.type === 'opaqueredirect' || resp.status === 401 || resp.status === 403) return 'signedOut';
    if (!resp.ok) return 'unknown';
    const running = entryScript(document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src ?? '');
    const live = entryScript(await resp.text());
    return running && live && running !== live ? 'outdated' : 'current';
  } catch {
    return 'unknown';
  }
}

/** Whether this page still has a valid sign-in and the live version. Asks at most once a minute, unless `now`. */
export function checkApp(now = false): Promise<AppState> {
  if (!lastCheck || now || Date.now() - lastCheck.at > CHECK_EVERY_MS) {
    lastCheck = { at: Date.now(), state: askServer() };
  }
  return lastCheck.state;
}

/** Loads the live version, or the login page when the sign-in has run out. The reading spot is saved as the page goes. */
export function updateApp(): void {
  window.location.reload();
}

/** Something typed and not sent, or an open dialog, would be lost with a reload. */
export function hasUnfinishedInput(): boolean {
  if (document.querySelector('dialog[open]')) return true;
  const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input[type="text"], input:not([type])');
  return Array.from(fields).some((field) => field.value !== '' || field === document.activeElement);
}
