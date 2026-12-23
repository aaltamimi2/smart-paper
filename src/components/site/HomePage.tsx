import { useState } from 'react';
import type { User } from 'firebase/auth';
import { Plus } from 'lucide-react';
import type { CompileProgress, PaperDocument, Shelf } from '../../types/paper';
import { searchPapers } from '../../lib/paperView';
import { go } from '../../lib/route';
import { shelfOf } from '../../lib/shelves';
import { SAMPLE_PAPER } from '../../lib/samplePaper';
import { ChallengeCard } from './Challenge';
import { ErrorNote, PageHead } from './PageHead';
import { FeaturedPaper, PaperGrid } from './PaperCard';
import { useQueue } from './queue';

interface HomePageProps {
  papers: PaperDocument[];
  ready: boolean;
  user: User | null;
  compileProgress: CompileProgress;
  isAdding: boolean;
  errorMessage: string | null;
  onDismissError: () => void;
  onImportArxiv: (input: string) => void;
  onAdd: () => void;
  onOpenSettings: () => void;
  onSignIn: () => void;
}

const RECENT = 6;

const EYEBROWS: Record<Shelf, string> = {
  reading: 'Continue listening',
  want: 'Up next',
  read: 'Listen again',
  dropped: 'Try again',
};

export function HomePage(props: HomePageProps) {
  const { papers, ready, user, compileProgress, isAdding, errorMessage, onDismissError, onImportArxiv, onAdd } = props;
  const [query, setQuery] = useState('');
  const found = searchPapers(papers, query);
  const { papers: queued } = useQueue();
  const featured =
    papers.find((p) => shelfOf(p) === 'reading') ??
    queued[0] ??
    papers.find((p) => shelfOf(p) === 'want') ??
    papers[0];
  const rest = papers.filter((p) => p !== featured).slice(0, RECENT);

  return (
    <main className="page">
      <PageHead title="Listen" query={query} onQuery={setQuery} {...props} />
      {errorMessage && <ErrorNote message={errorMessage} onDismiss={onDismissError} />}
      {isAdding && <AddingCard progress={compileProgress} />}

      {found && <PaperGrid papers={found} empty={`No papers in your library match “${query.trim()}”.`} />}

      {!found && !ready && <div className="card featured skeleton" aria-label="Loading your papers" />}

      {!found && ready && featured && (
        <>
          <FeaturedPaper
            paper={featured}
            eyebrow={EYEBROWS[shelfOf(featured)]}
          />
          {user && <ChallengeCard />}
          {rest.length > 0 && (
            <section className="shelf">
              <div className="shelf-head">
                <h2>Recent papers</h2>
                {papers.length > RECENT + 1 && (
                  <button type="button" className="text-btn" onClick={() => go({ screen: 'library' })}>
                    See all {papers.length}
                  </button>
                )}
              </div>
              <PaperGrid papers={rest} />
            </section>
          )}
        </>
      )}

      {!found && ready && !featured && (
        <>
          <p className="intro">
            Hear any paper read in full, with its equations and figures.
          </p>
          <FeaturedPaper paper={SAMPLE_PAPER} eyebrow="Try a short sample" />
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
      )}
    </main>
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
