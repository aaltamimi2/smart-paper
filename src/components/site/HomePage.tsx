import { useContext, useState } from 'react';
import type { User } from '../../lib/session';
import { Plus, X } from 'lucide-react';
import type { CompileProgress, PaperDocument, Shelf } from '../../types/paper';
import { plural, searchPapers } from '../../lib/paperView';
import { go, type Route } from '../../lib/route';
import { shelfOf } from '../../lib/shelves';
import { SAMPLE_PAPER } from '../../lib/samplePaper';
import { ChallengeRing } from './Challenge';
import { HomeFeed, TopicSearch } from './HomeFeed';
import { NowPlayingContext } from './nowPlaying';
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
  /** Null while nothing is being added */
  compileProgress: CompileProgress | null;
  added: AddedPapers | null;
  onDismissAdded: () => void;
  onImportArxiv: (input: string) => void;
  onAdd: () => void;
  onOpenSettings: () => void;
  onSignIn: () => void;
}

const RECENT = 6;
const RAIL = 8;

const EYEBROWS = {
  reading: 'Continue listening',
  want: 'Up next',
};
const eyebrowOf = (paper: PaperDocument) => EYEBROWS[shelfOf(paper) === 'reading' ? 'reading' : 'want'];

export function HomePage(props: HomePageProps) {
  const { papers, ready, user, compileProgress, added, onDismissAdded, onAdd } = props;
  const [query, setQuery] = useState('');
  /** The words that new articles are being looked for with */
  const [asked, setAsked] = useState<string | null>(null);
  const found = searchPapers(papers, query);
  const search = () => setAsked(query);
  const { papers: queued } = useQueue();
  // The small player has that one already
  const { paperId, player } = useContext(NowPlayingContext);
  const upNext = listenNext(papers, queued, player && paperId);

  return (
    <main className="page">
      <PageHead title={user ? 'Home' : 'Listen'} query={query} onQuery={setQuery} onSearch={search} folds action={user && <ChallengeRing />} {...props} />
      <ErrorNote />
      {compileProgress && <AddingCard progress={compileProgress} />}
      {added && !compileProgress && (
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

      {ready && found && <PaperGrid papers={found} empty={`No papers in your library match “${query.trim()}”.`} />}
      {found && user && <TopicSearch words={query} asked={asked} onAsk={search} ownerId={user.uid} onAdd={onAdd} />}
      {!ready && <div className="card featured skeleton" aria-label="Loading your papers" />}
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

/** What to go on with, apart from the paper that is open: papers under way, then the queue, then the newest ones not yet heard. */
function listenNext(papers: PaperDocument[], queued: PaperDocument[], openId: string | null): PaperDocument[] {
  const on = (shelf: Shelf) => papers.filter((p) => shelfOf(p) === shelf);
  return [...new Set([...on('reading'), ...queued, ...on('want')])].filter((p) => p.id !== openId).slice(0, RAIL);
}

function ListenRail({ papers }: { papers: PaperDocument[] }) {
  // The ones under way come first
  const title = eyebrowOf(papers[0]);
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
      <FeaturedPaper paper={first} eyebrow={eyebrowOf(first)} />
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

function FirstSteps({ user, compileProgress, onAdd, onImportArxiv }: HomePageProps) {
  return (
    <>
      <p className="intro">Hear any paper read in full, with its equations and figures.</p>
      {!user && <FeaturedPaper paper={SAMPLE_PAPER} eyebrow="Try a short sample" />}
      <div className="first-steps">
        <button type="button" className="btn btn-primary btn-lg" disabled={compileProgress !== null} onClick={onAdd}>
          <Plus size={20} />
          Add your first paper
        </button>
        <button
          type="button"
          className="btn btn-lg"
          disabled={compileProgress !== null}
          onClick={() => onImportArxiv(SAMPLE_PAPER.sourceRef)}
        >
          Try a sample paper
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
      <div className="track" aria-hidden="true">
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
