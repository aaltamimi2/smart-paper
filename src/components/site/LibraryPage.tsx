import { useState } from 'react';
import type { User } from 'firebase/auth';
import { Library } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { paperProgress, searchPapers, type PaperProgress } from '../../lib/paperView';
import { ErrorNote, PageHead } from './PageHead';
import { PaperGrid } from './PaperCard';

interface LibraryPageProps {
  papers: PaperDocument[];
  ready: boolean;
  user: User | null;
  errorMessage: string | null;
  onDismissError: () => void;
  onImportArxiv: (input: string) => void;
  onAdd: () => void;
  onOpenSettings: () => void;
  onSignIn: () => void;
}

type Filter = 'all' | PaperProgress['state'];

const FILTERS: { id: Filter; label: string; empty: string }[] = [
  { id: 'all', label: 'All', empty: '' },
  { id: 'new', label: 'New', empty: 'You have started every paper in your library.' },
  { id: 'started', label: 'Started', empty: 'Papers you are part-way through show up here.' },
  { id: 'finished', label: 'Finished', empty: 'Papers you have heard to the end show up here.' },
];

export function LibraryPage(props: LibraryPageProps) {
  const { papers, ready, user, errorMessage, onDismissError, onAdd, onSignIn } = props;
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const searched = searchPapers(papers, query);
  const shown = (searched ?? papers).filter((p) => filter === 'all' || paperProgress(p).state === filter);
  const empty = searched
    ? `No papers match “${query.trim()}”.`
    : (FILTERS.find((f) => f.id === filter)?.empty ?? '');

  return (
    <main className="page">
      <PageHead title="Library" query={query} onQuery={setQuery} {...props} />
      {errorMessage && <ErrorNote message={errorMessage} onDismiss={onDismissError} />}
      {!ready && <div className="card featured skeleton" aria-label="Loading your papers" />}

      {ready && papers.length > 0 && (
        <>
          <div className="pill-switch" role="group" aria-label="Show">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
          <PaperGrid papers={shown} empty={empty} />
        </>
      )}

      {ready && papers.length === 0 && (
        <div className="empty">
          <span className="empty-mark">
            <Library size={34} />
          </span>
          <h2>{user ? 'No papers yet' : 'Your papers live here'}</h2>
          <p className="quiet">
            {user
              ? 'Add an arXiv link or a PDF, and it stays here on all your devices.'
              : 'Sign in to see them on your phone and your computer.'}
          </p>
          <button type="button" className="btn btn-primary btn-lg" onClick={user ? onAdd : onSignIn}>
            {user ? 'Add a paper' : 'Sign in with Google'}
          </button>
        </div>
      )}
    </main>
  );
}
