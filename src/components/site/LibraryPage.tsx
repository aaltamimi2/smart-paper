import { useState } from 'react';
import type { User } from '../../lib/session';
import { Library } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { searchPapers } from '../../lib/paperView';
import { go } from '../../lib/route';
import { ALL_SORTS, SORT_LABELS, sortLine, sortPapers } from '../../lib/shelves';
import { useSort } from '../../lib/useSort';
import { TopicSearch } from './HomeFeed';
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
  onImportArxiv: (input: string) => void;
  onAdd: () => void;
  onOpenSettings: () => void;
  onSignIn: () => void;
}

export function LibraryPage(props: LibraryPageProps) {
  const { papers, notesWaitingIn, ready, user, onAdd, onSignIn } = props;
  const [query, setQuery] = useState('');
  /** The words that new articles are being looked for with */
  const [asked, setAsked] = useState<string | null>(null);
  const search = () => setAsked(query);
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
      <PageHead title="Library" query={query} onQuery={setQuery} onSearch={found?.length === 0 ? search : undefined} {...props} />
      <ErrorNote />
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
      {found?.length === 0 && user && <TopicSearch words={query} asked={asked} onAsk={search} ownerId={user.uid} onAdd={onAdd} />}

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
            {user ? 'Add a paper' : 'Sign in'}
          </button>
        </div>
      )}
    </main>
  );
}
