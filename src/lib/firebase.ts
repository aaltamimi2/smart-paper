// Cloudflare Access session authentication shim (replaces Firebase client auth on Cloudflare Pages).
// The browser carries the Cloudflare Access CF_Authorization cookie automatically on same-origin
// requests; the Worker cryptographically verifies the Access JWT and enforces ALLOWED_EMAILS.

export interface User {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  authMode?: 'cloudflare' | 'agent-preview';
  getIdToken: () => Promise<string>;
}

/** `justOpened`: this is the server's answer from a moment ago to the check that opening the app makes */
type AuthListener = (user: User | null, justOpened: boolean) => void;

const listeners = new Set<AuthListener>();
let resolved = false;
let initPromise: Promise<User | null> | null = null;

export const auth: { currentUser: User | null } = {
  currentUser: null,
};

function notify(nextUser: User | null): void {
  auth.currentUser = nextUser;
  const justOpened = !resolved;
  resolved = true;
  for (const listener of listeners) {
    try {
      listener(nextUser, justOpened);
    } catch (err) {
      console.error('Auth listener failed:', err);
    }
  }
}

async function fetchSessionUser(): Promise<User | null> {
  try {
    const resp = await fetch('/api/auth/check', {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!resp.ok) return null;
    const contentType = resp.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    const data = (await resp.json()) as {
      authorized?: boolean;
      uid?: string;
      email?: string;
      displayName?: string | null;
      photoURL?: string | null;
      authMode?: 'cloudflare' | 'agent-preview';
    };
    if (!data?.authorized || !data?.uid) return null;
    return {
      uid: data.uid,
      email: data.email || data.uid,
      displayName: data.displayName || null,
      photoURL: data.photoURL || null,
      authMode: data.authMode,
      getIdToken: async () => 'cloudflare-access-session',
    };
  } catch {
    return null;
  }
}

function ensureSessionChecked(): Promise<User | null> {
  if (!initPromise) {
    initPromise = fetchSessionUser().then((user) => {
      notify(user);
      return user;
    });
  }
  return initPromise;
}

export function onAuthStateChanged(_authRef: typeof auth, callback: AuthListener): () => void {
  listeners.add(callback);
  if (resolved) {
    queueMicrotask(() => {
      if (listeners.has(callback)) callback(auth.currentUser, false);
    });
  } else {
    void ensureSessionChecked();
  }
  return () => {
    listeners.delete(callback);
  };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const message = error instanceof Error ? error.message : String(error);
  console.error('Storage Error:', JSON.stringify({ error: message, operationType, path }));
  throw new Error(message);
}

export function getStandaloneBrowserUrl(): string {
  const url = new URL(window.location.href);
  if (url.hostname === '127.0.0.1') {
    url.hostname = 'localhost';
  }
  return url.toString();
}

export function ensureLocalhostOrigin(): boolean {
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return false;
  }
  return true;
}

export function isEmbeddedWebview(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export interface SignInResult {
  user: User | null;
  needsStandaloneBrowser?: boolean;
  errorMessage?: string;
}

export async function signInWithGoogle(): Promise<SignInResult> {
  initPromise = null;
  const existing = await ensureSessionChecked();
  if (existing) return { user: existing };
  if (typeof window !== 'undefined') {
    // Reloading triggers Cloudflare Access Email OTP sign-in if the session expired.
    window.location.reload();
  }
  return {
    user: null,
    errorMessage: 'Please sign in through Cloudflare Access to save papers to your library.',
  };
}

export async function signOutUser(): Promise<void> {
  initPromise = null;
  notify(null);
  if (typeof window !== 'undefined') {
    window.location.assign('/cdn-cgi/access/logout');
  }
}
