import type { User } from '../../lib/session';
import { AudioLines, House, Library, Plus, Settings2 } from 'lucide-react';
import { go, type Route } from '../../lib/route';
import { QueueButton } from './queue';

interface SiteNavProps {
  route: Route;
  user: User | null;
  onAdd: () => void;
  onOpenSettings: () => void;
  /** Null while nobody can say whether there is a sign-in */
  onSignIn: (() => void) | null;
}

export function AccountButton({ user, onOpenSettings, onSignIn }: Omit<SiteNavProps, 'route' | 'onAdd'>) {
  if (!user) {
    if (!onSignIn) return null;
    return (
      <button type="button" className="btn" onClick={onSignIn}>
        Sign in
      </button>
    );
  }
  const name = user.displayName || user.email || 'Account';
  return (
    <button type="button" className="round-btn account" onClick={onOpenSettings} aria-label="Account and settings">
      {user.photoURL ? <img src={user.photoURL} alt="" referrerPolicy="no-referrer" /> : name[0].toUpperCase()}
    </button>
  );
}

/** A bar across the top on wide screens, tabs along the bottom on phones. */
export function SiteNav({ route, user, onAdd, onOpenSettings, onSignIn }: SiteNavProps) {
  const inLibrary = ['library', 'shelf', 'tag', 'projects', 'project', 'research'].includes(route.screen);
  const current = (tab: 'home' | 'library') => ((tab === 'library') === inLibrary ? 'page' : undefined);
  return (
    <>
      <header className="topbar">
        <button type="button" className="brand" onClick={() => go({ screen: 'home' })}>
          <AudioLines size={24} aria-hidden="true" />
          Smart Paper
        </button>
        <nav className="pill-switch" aria-label="Main">
          <button type="button" aria-current={current('home')} onClick={() => go({ screen: 'home' })}>
            Home
          </button>
          <button type="button" aria-current={current('library')} onClick={() => go({ screen: 'library' })}>
            Library
          </button>
        </nav>
        <div className="topbar-end">
          <button type="button" className="btn btn-primary" onClick={onAdd}>
            <Plus size={18} />
            Add a paper
          </button>
          <QueueButton />
          <button
            type="button"
            id="open-settings-btn"
            className="round-btn"
            onClick={onOpenSettings}
            aria-label="Settings"
          >
            <Settings2 size={20} />
          </button>
          <AccountButton user={user} onOpenSettings={onOpenSettings} onSignIn={onSignIn} />
        </div>
      </header>

      <nav className="tabbar" aria-label="Main">
        <button type="button" aria-current={current('home')} onClick={() => go({ screen: 'home' })}>
          <House size={24} />
          Home
        </button>
        <button type="button" aria-current={current('library')} onClick={() => go({ screen: 'library' })}>
          <Library size={24} />
          Library
        </button>
        <button type="button" onClick={onAdd}>
          <Plus size={24} />
          Add
        </button>
        <button type="button" onClick={onOpenSettings}>
          <Settings2 size={24} />
          Settings
        </button>
      </nav>
    </>
  );
}
