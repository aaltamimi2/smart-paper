import { useState } from 'react';
import type { User } from '../../lib/firebase';
import { Library } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { searchPapers } from '../../lib/paperView';
import { go } from '../../lib/route';
import { ALL_SORTS, SORT_LABELS, sortLine, sortPapers } from '../../lib/shelves';
import { useSort } from '../../lib/useSort';
import { ErrorNote, PageHead } from './PageHead';
import { PaperGrid } from './PaperCard';
import { Shelves, TagLinks } from './Shelves';
import { SortRow } from './SortRow';

interface LibraryPageProps {
  papers: PaperDocument[];
  /** Papers with notes that only this device has */
  notesWaitingIn: string[];
  ready: boolean;
  user: User | null;
  errorMessage: string | null;
  onDismissError: () => void;
  onImportArxiv: (input: string) => void;
  onAdd: () => void;
  onOpenSettings: () => void;
  onSignIn: () => void;
}

export function LibraryPage(props: LibraryPageProps) {
  const { papers, notesWaitingIn, ready, user, errorMessage, onDismissError, onAdd, onSignIn } = props;
  const [query, setQuery] = useState('');
  const found = searchPapers(papers, query);
  const choice = useSort('library', ALL_SORTS);
  const inOrder = (list: PaperDocument[], empty?: string) => (
    <>
      {list.length > 1 && <SortRow choice={choice} labels={SORT_LABELS} />}
      <PaperGrid papers={sortPapers(list, choice.sort, choice.reversed)} lineOf={(p) => sortLine(p, choice.sort)} empty={empty} />
    </>
  );
  const noted = papers.find((p) => notesWaitingIn.includes(p.id));

  return (
    <main className="page">
      <PageHead title="Library" query={query} onQuery={setQuery} {...props} />
      {errorMessage && <ErrorNote message={errorMessage} onDismiss={onDismissError} />}
      {noted && (
        <div className="notice" role="status">
          <span>Your notes on “{noted.title}” are not all saved yet. They are kept on this device.</span>
          <button type="button" className="btn btn-sm" onClick={() => go({ screen: 'read', paperId: noted.id })}>
            Open
          </button>
        </div>
      )}
      {!ready && <div className="card featured skeleton" aria-label="Loading your papers" />}

      {ready && found && papers.length > 0 && inOrder(found, `No papers match “${query.trim()}”.`)}

      {ready && !found && papers.length > 0 && (
        <>
          {user && <Shelves papers={papers} />}
          {user && <TagLinks papers={papers} />}
          <section className="shelf">
            <h2>All papers</h2>
            {inOrder(papers)}
          </section>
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
              ? 'Add an arXiv link, a PDF or a Word file, and it stays here on all your devices.'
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
