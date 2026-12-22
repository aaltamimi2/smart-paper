import type { User } from 'firebase/auth';
import { ArrowLeft, BookOpen, LogIn, LogOut, SlidersHorizontal } from 'lucide-react';
import { getStandaloneBrowserUrl } from '../lib/firebase';
import type { ServerKeyStatus, UserSettings } from '../types/paper';

interface HeaderProps {
  user: User | null;
  isWatching: boolean;
  onBackToStudio: () => void;
  onOpenSettings: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  authNotice: { message: string; showStandaloneLink?: boolean } | null;
  onDismissAuthNotice: () => void;
  settings: UserSettings;
  serverKeys: ServerKeyStatus;
}

export function Header({
  user,
  isWatching,
  onBackToStudio,
  onOpenSettings,
  onSignIn,
  onSignOut,
  authNotice,
  onDismissAuthNotice,
  settings,
  serverKeys,
}: HeaderProps) {
  const hasVoice = Boolean(settings.elevenLabsApiKey || serverKeys.elevenlabs);
  const hasAi = Boolean(
    settings.geminiApiKey || settings.openaiApiKey || serverKeys.gemini || serverKeys.openai
  );

  return (
    <>
      <header className="top-header">
        <div className="brand-group">
          {isWatching && (
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={onBackToStudio}
              aria-label="Back to library"
              title="Back to library"
            >
              <ArrowLeft size={18} />
            </button>
          )}
          <button type="button" className="brand-btn" onClick={onBackToStudio}>
            <span className="brand-mark" aria-hidden="true">
              <BookOpen size={17} strokeWidth={2.2} />
            </span>
            <span className="brand-title">Smart Paper</span>
          </button>
        </div>

        <div className="header-actions">
          <button
            type="button"
            id="open-settings-btn"
            className="btn btn-sm"
            onClick={onOpenSettings}
            title="Configure voice and AI keys"
          >
            <span className={`status-dot ${hasVoice && hasAi ? 'active' : ''}`} />
            <SlidersHorizontal size={15} />
            <span className="hide-mobile">
              {hasVoice ? 'ElevenLabs Ready' : 'Voice & Keys'}
            </span>
          </button>

          {user ? (
            <div className="user-pill">
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Account'}
                  className="user-avatar"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <span className="user-avatar" />
              )}
              <span className="hide-mobile">
                {user.displayName?.split(' ')[0] || user.email?.split('@')[0]}
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={onSignOut}
                aria-label="Sign out"
                title="Sign out"
                style={{ padding: '4px 6px', minHeight: 26 }}
              >
                <LogOut size={14} />
              </button>
            </div>
          ) : (
            <button type="button" id="sign-in-btn" className="btn btn-primary btn-sm" onClick={onSignIn}>
              <LogIn size={15} />
              <span>Sign in with Google</span>
            </button>
          )}
        </div>
      </header>

      {authNotice && (
        <div className="auth-banner" role="alert">
          <span>{authNotice.message}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {authNotice.showStandaloneLink && (
              <a
                href={getStandaloneBrowserUrl()}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-sm"
                style={{ textDecoration: 'none' }}
              >
                Open in Browser to Sign In
              </a>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={onDismissAuthNotice}
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </>
  );
}
