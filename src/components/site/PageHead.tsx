import type { User } from '../../lib/firebase';
import { ArrowRight, Search, X } from 'lucide-react';
import { readArxivId, readChemrxivLink } from '../../lib/paperView';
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
  onImportArxiv: (input: string) => void;
  onOpenSettings: () => void;
  onSignIn: () => void;
}

/** A page title and one field that both searches the library and takes arXiv links. */
export function PageHead({
  title,
  user,
  query,
  onQuery,
  onSearch,
  onImportArxiv,
  onOpenSettings,
  onSignIn,
}: PageHeadProps) {
  const chemrxiv = readChemrxivLink(query);
  const arxivId = chemrxiv ? null : readArxivId(query);
  return (
    <div className="page-head">
      <div className="page-title">
        <h1>{title}</h1>
        <span className="only-phone head-actions">
          <QueueButton />
          <AccountButton user={user} onOpenSettings={onOpenSettings} onSignIn={onSignIn} />
        </span>
      </div>
      <form
        className="search-row"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (!arxivId) return onSearch?.();
          onQuery('');
          onImportArxiv(query.trim());
        }}
      >
        <label className="search-field">
          <Search size={20} aria-hidden="true" />
          <input
            type="text"
            autoCapitalize="off"
            autoCorrect="off"
            placeholder="Search or paste an arXiv link"
            aria-label="Search your papers or paste an arXiv link"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
          />
          {query && !arxivId && (
            <button type="button" className="clear-btn" onClick={() => onQuery('')} aria-label="Clear search">
              <X size={18} />
            </button>
          )}
        </label>
        {arxivId && (
          <button type="submit" className="btn btn-primary">
            Add {arxivId}
            <ArrowRight size={18} />
          </button>
        )}
      </form>
      {chemrxiv && <ChemrxivHint page={chemrxiv} />}
    </div>
  );
}

export function ErrorNote({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div className="notice notice-error" role="alert">
      <span>{message}</span>
      <button type="button" className="round-btn" onClick={onDismiss} aria-label="Dismiss">
        <X size={18} />
      </button>
    </div>
  );
}
