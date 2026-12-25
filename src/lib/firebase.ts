// Who is signed in. Cloudflare Access lets people in and gives the browser a cookie, which goes along with every
// request to this address. The worker checks it.

import { FIRST_RETRY_MS, MAX_RETRY_MS } from './paperStore';

export interface User {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  authMode?: 'cloudflare' | 'agent-preview';
  getIdToken: () => Promise<string>;
}

/** Who is here, as the server says. When it can't be reached, that is no answer: nothing is known. */
export type Session =
  | { state: 'signedIn'; user: User }
  /** `refused` is somebody whose library this isn't. `message` is what the server said. */
  | { state: 'signedOut' | 'refused'; message: string }
  | { state: 'unreachable' };

const ANSWER_WITHIN_MS = 15_000;

export const auth: { currentUser: User | null } = { currentUser: null };

async function askServer(): Promise<Session> {
  try {
    const resp = await fetch('/api/auth/check', {
      cache: 'no-store',
      // The login page is on another site, where a request from here can't follow
      redirect: 'manual',
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
      signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
    });
    const data = await resp.json().catch(() => null);
    if (resp.type === 'opaqueredirect' || resp.status === 401) {
      return { state: 'signedOut', message: data?.error || 'Your sign-in has run out.' };
    }
    if (resp.status === 403) {
      return { state: 'refused', message: data?.error || 'This private Smart Paper instance is restricted to the owner account.' };
    }
    // Anything else is a server in trouble, or a network that answers in its place
    if (!resp.ok || !data?.authorized || !data.uid) return { state: 'unreachable' };
    return {
      state: 'signedIn',
      user: {
        uid: data.uid,
        email: data.email || data.uid,
        displayName: data.displayName || null,
        photoURL: data.photoURL || null,
        authMode: data.authMode,
        getIdToken: async () => 'cloudflare-access-session',
      },
    };
  } catch {
    return { state: 'unreachable' };
  }
}

let onAnswer: (session: Session) => void = () => {};
let latest = 0;
/** Nobody is signed in, and the server hasn't said yet whether that is right */
let isWaiting = false;
let failures = 0;
let retry: ReturnType<typeof setTimeout> | undefined;

/** Asks the server who is here. While it can't be reached and nobody is signed in, it is asked again by itself. */
export async function checkSession(): Promise<Session> {
  const request = ++latest;
  clearTimeout(retry);
  const session = await askServer();
  if (request !== latest) return session;
  isWaiting = session.state === 'unreachable' && !auth.currentUser;
  if (session.state !== 'unreachable') {
    failures = 0;
    auth.currentUser = session.state === 'signedIn' ? session.user : null;
  } else if (isWaiting) {
    retry = setTimeout(checkSession, Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** failures));
    failures += 1;
  }
  onAnswer(session);
  return session;
}

/** Asks who is here, and tells every answer until the returned function is called. */
export function followSession(tell: (session: Session) => void): () => void {
  onAnswer = tell;
  isWaiting = !auth.currentUser;
  const askNow = () => {
    if (isWaiting && !document.hidden) void checkSession();
  };
  window.addEventListener('online', askNow);
  document.addEventListener('visibilitychange', askNow);
  void checkSession();
  return () => {
    latest += 1;
    clearTimeout(retry);
    onAnswer = () => {};
    window.removeEventListener('online', askNow);
    document.removeEventListener('visibilitychange', askNow);
  };
}

/** Before something that needs a sign-in. A reader who isn't signed in is led to it. */
export async function signIn(): Promise<Session> {
  const wasSignedIn = Boolean(auth.currentUser);
  const session = await checkSession();
  // Cloudflare Access asks for the sign-in when the page is loaded
  if (session.state === 'signedOut' && !wasSignedIn) window.location.reload();
  return session;
}

export function signOut(): void {
  latest += 1;
  auth.currentUser = null;
  onAnswer({ state: 'signedOut', message: '' });
  window.location.assign('/cdn-cgi/access/logout');
}
