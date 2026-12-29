import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { User } from '../../lib/session';
import { ArrowRight, ChevronLeft, Search, X } from 'lucide-react';
import { readLink } from '../../lib/links';
import { plural, readArxivIds, readChemrxivLink } from '../../lib/paperView';
import { goBack, type Route } from '../../lib/route';
import { ChemrxivHint } from './ChemrxivHint';
import { QueueButton } from './queue';
import { AccountButton } from './SiteNav';

interface PageHeadProps {
  title: string;
  user: User | null;
  query: string;
  onQuery: (query: string) => void;
  /** The reader pressed enter on words that are no link */
  onSearch?: () => void;
  /** On a phone the field is behind a button, which leaves its room to the page */
  folds?: boolean;
  /** One more button beside the title on phones */
  action?: ReactNode;
  onImportLink: (input: string) => void;
  onOpenSettings: () => void;
  onSignIn: () => void;
}

/** A page title and one field that both searches the library and takes links. */
export function PageHead({
  title,
  user,
  query,
  onQuery,
  onSearch,
  folds = false,
  action,
  onImportLink,
  onOpenSettings,
  onSignIn,
}: PageHeadProps) {
  const [unfolded, setUnfolded] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  const isOpen = unfolded || Boolean(query);
  const toggle = () => {
    // iPhones bring up the keyboard only for a field that gets the focus within the tap
    flushSync(() => setUnfolded(!isOpen));
    if (isOpen) onQuery('');
    else input.current?.focus();
  };
  const chemrxiv = readChemrxivLink(query);
  const arxivIds = chemrxiv ? [] : readArxivIds(query);
  const isLink = arxivIds.length > 0 || (!chemrxiv && readLink(query) !== null);
  return (
    <div className={`page-head ${folds && !isOpen ? 'is-folded' : ''}`}>
      <div className="page-title">
        <h1>{title}</h1>
        <span className="only-phone head-actions">
          {folds && (
            <button type="button" className="round-btn" aria-expanded={isOpen} aria-label={isOpen ? 'Close search' : 'Search or paste a link'} onClick={toggle}>
              {isOpen ? <X size={20} /> : <Search size={20} />}
            </button>
          )}
          {action}
          <QueueButton />
          <AccountButton user={user} onOpenSettings={onOpenSettings} onSignIn={onSignIn} />
        </span>
      </div>
      <form
        className="search-row"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (!isLink) return onSearch?.();
          onQuery('');
          onImportLink(query.trim());
        }}
      >
        <label className="search-field">
          <Search size={20} aria-hidden="true" />
          <input
            ref={input}
            type="text"
            autoCapitalize="off"
            autoCorrect="off"
            placeholder="Search or paste a link"
            aria-label="Search your papers or paste a link"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
          />
          {query && !isLink && (
            <button type="button" className="clear-btn" onClick={() => onQuery('')} aria-label="Clear search">
              <X size={18} />
            </button>
          )}
        </label>
        {isLink && (
          <button type="submit" className="btn btn-primary">
            Add {arxivIds.length > 1 ? plural(arxivIds.length, 'paper') : (arxivIds[0] ?? 'this link')}
            <ArrowRight size={18} />
          </button>
        )}
      </form>
      {chemrxiv && <ChemrxivHint page={chemrxiv} />}
    </div>
  );
}

export function BackTitle({
  title,
  fallback,
  children,
}: {
  title: string;
  /** Where back goes when this page was opened directly */
  fallback: Route;
  children?: React.ReactNode;
}) {
  return (
    <div className="back-title">
      <button type="button" className="round-btn" onClick={() => goBack(fallback)} aria-label="Back">
        <ChevronLeft size={24} />
      </button>
      <h1>{title}</h1>
      {children}
    </div>
  );
}

/** What went wrong last, for the screen that is open to say */
export const ErrorContext = createContext<{ message: string | null; tell: (message: string | null) => void }>({
  message: null,
  tell: () => {},
});

export function ErrorNote() {
  const { message, tell } = useContext(ErrorContext);
  if (!message) return null;
  return (
    <div className="notice notice-error" role="alert">
      <span>{message}</span>
      <button type="button" className="round-btn" onClick={() => tell(null)} aria-label="Dismiss">
        <X size={18} />
      </button>
    </div>
  );
}
