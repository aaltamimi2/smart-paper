import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { checkApp, hasUnfinishedInput, isHomeScreenApp, type AppState } from '../../lib/homeScreen';

/** An answer that comes later than this could reload the page under the reader's eyes. */
const JUST_RETURNED_MS = 5000;

interface AppBannerProps {
  /** Something is playing or being saved, so the page must not reload by itself. */
  isBusy: () => boolean;
}

/**
 * Says when the sign-in has run out or a new version is live. When the reader comes back to the Home Screen
 * app and nothing is going on, the new version is loaded without asking.
 */
export function AppBanner({ isBusy }: AppBannerProps) {
  const [state, setState] = useState<AppState>('current');
  const [dismissed, setDismissed] = useState<AppState | null>(null);
  const busy = useRef(isBusy);
  busy.current = isBusy;

  useEffect(() => {
    let returnedAt = 0;
    let cancelled = false;
    const touched = () => {
      returnedAt = 0;
    };
    const check = async (justReturned: boolean) => {
      if (document.hidden) return;
      returnedAt = justReturned ? performance.now() : 0;
      const found = await checkApp();
      // Without a signal nothing new is known, so what is on screen stays.
      if (cancelled || found === 'unknown') return;
      const untouched = returnedAt > 0 && performance.now() - returnedAt < JUST_RETURNED_MS;
      if (found === 'outdated' && isHomeScreenApp && untouched && !busy.current() && !hasUnfinishedInput()) {
        window.location.reload();
        return;
      }
      setState(found);
    };
    const onVisible = () => {
      if (!document.hidden) setDismissed(null);
      void check(true);
    };
    const onOnline = () => void check(false);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    window.addEventListener('smart-paper-request-failed', onOnline);
    window.addEventListener('pointerdown', touched, true);
    window.addEventListener('keydown', touched, true);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('smart-paper-request-failed', onOnline);
      window.removeEventListener('pointerdown', touched, true);
      window.removeEventListener('keydown', touched, true);
    };
  }, []);

  const isSignedOut = state === 'signedOut';
  if ((!isSignedOut && state !== 'outdated') || dismissed === state) return null;
  return (
    <div className="app-banner" role="status">
      <span>{isSignedOut ? 'Your sign-in has run out. Your spot is kept.' : 'A new version is ready.'}</span>
      <button type="button" className="btn btn-sm btn-primary" onClick={() => window.location.reload()}>
        {isSignedOut ? 'Sign in' : 'Update'}
      </button>
      <button type="button" className="round-btn" onClick={() => setDismissed(state)} aria-label="Not now">
        <X size={18} />
      </button>
    </div>
  );
}
