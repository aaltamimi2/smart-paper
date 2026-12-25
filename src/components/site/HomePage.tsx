import { useState } from 'react';
import type { User } from '../../lib/firebase';
import { Plus, X } from 'lucide-react';
import type { CompileProgress, PaperDocument, Shelf } from '../../types/paper';
import { plural, searchPapers } from '../../lib/paperView';
import { go, type Route } from '../../lib/route';
import { shelfOf } from '../../lib/shelves';
import { SAMPLE_PAPER } from '../../lib/samplePaper';
import { ChallengeRing } from './Challenge';
import { HomeFeed, TopicSearch } from './HomeFeed';
import { ErrorNote, PageHead } from './PageHead';
import { FeaturedPaper, PaperGrid, RailCard } from './PaperCard';
import { useQueue } from './queue';

/** Several papers that have just been added, and where they are */
export interface AddedPapers {
  count: number;
  to: Route;
}

interface HomePageProps {
  papers: PaperDocument[];
  ready: boolean;
  user: User | null;
  compileProgress: CompileProgress;
  isAdding: boolean;
  added: AddedPapers | null;
  onDismissAdded: () => void;
  errorMessage: string | null;
  onDismissError: () => void;
  onImportArxiv: (input: string) => void;
  onAdd: () => void;
  onOpenSettings: () => void;
  onSignIn: () => void;
}

const RECENT = 6;
const RAIL = 8;

const EYEBROWS: Record<Shelf, string> = {
  reading: 'Continue listening',
  want: 'Up next',
  read: 'Listen again',
  dropped: 'Try again',
};

export function HomePage(props: HomePageProps) {
  const { papers, ready, user, compileProgress, isAdding, added, onDismissAdded, errorMessage, onDismissError, onImportArxiv, onAdd } = props;
  const [query, setQuery] = useState('');
  /** The words that new articles are being looked for with */
  const [asked, setAsked] = useState<string | null>(null);
  const found = searchPapers(papers, query);
  const search = () => setAsked(query);
  const { papers: queued } = useQueue();
  const upNext = listenNext(papers, queued);

  return (
    <main className="page">
      <PageHead title={user ? 'Home' : 'Listen'} query={query} onQuery={setQuery} onSearch={search} folds action={user && <ChallengeRing />} {...props} />
      {errorMessage && <ErrorNote message={errorMessage} onDismiss={onDismissError} />}
      {isAdding && <AddingCard progress={compileProgress} />}
      {added && !isAdding && (
        <div className="notice" role="status">
          <span>{plural(added.count, 'paper')} added.</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              onDismissAdded();
              go(added.to);
            }}
          >
            Show
          </button>
          <button type="button" className="round-btn" onClick={onDismissAdded} aria-label="Dismiss">
            <X size={18} />
          </button>
        </div>
      )}

      {found && <PaperGrid papers={found} empty={`No papers in your library match “${query.trim()}”.`} />}
      {found && user && <TopicSearch words={query} asked={asked} onAsk={search} ownerId={user.uid} onAdd={onAdd} />}
      {!found && !ready && <div className="card featured skeleton" aria-label="Loading your papers" />}
      {!found && ready && papers.length === 0 && <FirstSteps {...props} />}

      {!found && ready && user && (
        <>
          {upNext.length > 0 && <ListenRail papers={upNext} />}
          <HomeFeed key={user.uid} ownerId={user.uid} onAdd={onAdd} />
        </>
      )}
      {!found && ready && !user && papers.length > 0 && <SharedPapers papers={papers} />}
    </main>
  );
}

/** What to go on with: papers under way, then the queue, then the newest ones not yet heard. */
function listenNext(papers: PaperDocument[], queued: PaperDocument[]): PaperDocument[] {
  const on = (shelf: Shelf) => papers.filter((p) => shelfOf(p) === shelf);
  return [...new Set([...on('reading'), ...queued, ...on('want')])].slice(0, RAIL);
}

function ListenRail({ papers }: { papers: PaperDocument[] }) {
  // The ones under way come first
  const title = EYEBROWS[shelfOf(papers[0]) === 'reading' ? 'reading' : 'want'];
  return (
    <section className="shelf rail-shelf" aria-label={title}>
      <div className="shelf-head">
        <h2>{title}</h2>
        <button type="button" className="text-btn" onClick={() => go({ screen: 'library' })}>
          Library
        </button>
      </div>
      <div className="strip rail">
        {papers.map((paper) => (
          <RailCard key={paper.id} paper={paper} />
        ))}
      </div>
    </section>
  );
}

/** A read-only preview shows only the papers that were shared. */
function SharedPapers({ papers }: { papers: PaperDocument[] }) {
  const [first, ...rest] = papers;
  return (
    <>
      <FeaturedPaper paper={first} eyebrow={EYEBROWS[shelfOf(first)]} />
      {rest.length > 0 && (
        <section className="shelf">
          <div className="shelf-head">
            <h2>Recent papers</h2>
            {rest.length > RECENT && (
              <button type="button" className="text-btn" onClick={() => go({ screen: 'library' })}>
                See all {papers.length}
              </button>
            )}
          </div>
          <PaperGrid papers={rest.slice(0, RECENT)} />
        </section>
      )}
    </>
  );
}

function FirstSteps({ user, isAdding, onAdd, onImportArxiv }: HomePageProps) {
  return (
    <>
      <p className="intro">Hear any paper read in full, with its equations and figures.</p>
      {!user && <FeaturedPaper paper={SAMPLE_PAPER} eyebrow="Try a short sample" />}
      <div className="first-steps">
        <button type="button" className="btn btn-primary btn-lg" disabled={isAdding} onClick={onAdd}>
          <Plus size={20} />
          Add your first paper
        </button>
        <button
          type="button"
          id="import-full-sample-btn"
          className="btn btn-lg"
          disabled={isAdding}
          onClick={() => onImportArxiv(SAMPLE_PAPER.sourceRef)}
        >
          Add the full sample paper
        </button>
      </div>
    </>
  );
}

function AddingCard({ progress }: { progress: CompileProgress }) {
  const bars = 56;
  return (
    <section className="card adding" role="status" aria-live="polite">
      <div className="adding-head">
        <strong>{progress.label}</strong>
        <span className="quiet">{progress.percent}%</span>
      </div>
      <div className="track track-small" aria-hidden="true">
        <div className="track-bars">
          {Array.from({ length: bars }, (_, i) => (
            <span
              key={i}
              className={`track-bar words ${(i / bars) * 100 < progress.percent ? 'heard' : ''}`}
              style={{ height: '46%' }}
            />
          ))}
        </div>
      </div>
      <p className="quiet">{progress.detail}</p>
    </section>
  );
}
