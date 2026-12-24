import { ChevronLeft } from 'lucide-react';
import type { PaperDocument, Shelf } from '../../types/paper';
import { formatListenTime, plural, shortAuthors } from '../../lib/paperView';
import { go, goBack } from '../../lib/route';
import { datesLine, shelfOf, SHELVES, SORT_LABELS, sortLine, sortPapers, sortsOf, type PaperSort } from '../../lib/shelves';
import { useSort } from '../../lib/useSort';
import { Cover } from './Cover';
import { usePaperPlayback } from './nowPlaying';
import { ErrorNote } from './PageHead';
import { PlayIcon } from './PaperCard';
import { QueueToggle } from './queue';
import { SortRow } from './SortRow';
import { Stars } from './Stars';

interface ShelfPageProps {
  papers: PaperDocument[];
  ready: boolean;
  /** Shows one shelf, or every paper with a tag */
  shelf?: Shelf;
  tag?: string;
  errorMessage: string | null;
  onDismissError: () => void;
}

export function ShelfPage({ papers, ready, shelf, tag, errorMessage, onDismissError }: ShelfPageProps) {
  const choice = useSort(shelf ?? 'tag', sortsOf(shelf));
  const info = SHELVES.find((s) => s.id === shelf);
  const inside = papers.filter((p) => (shelf ? shelfOf(p) === shelf : p.tags?.includes(tag ?? '')));

  return (
    <main className="page">
      <BackTitle title={info?.label ?? tag ?? ''} fallback={() => goBack({ screen: 'library' })}>
        {ready && <span className="quiet">{plural(inside.length, 'paper')}</span>}
      </BackTitle>
      {errorMessage && <ErrorNote message={errorMessage} onDismiss={onDismissError} />}
      {!ready && <div className="card featured skeleton" aria-label="Loading your papers" />}

      {ready && inside.length > 1 && <SortRow choice={choice} labels={SORT_LABELS} />}

      {ready &&
        (inside.length > 0 ? (
          <ul className="shelf-list">
            {sortPapers(inside, choice.sort, choice.reversed).map((p) => (
              <ShelfRow key={p.id} paper={p} sort={choice.sort} />
            ))}
          </ul>
        ) : (
          <p className="empty-line quiet">{info?.empty ?? 'No papers have this tag.'}</p>
        ))}
    </main>
  );
}

export function BackTitle({
  title,
  fallback,
  children,
}: {
  title: string;
  fallback: () => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="back-title">
      <button type="button" className="round-btn" onClick={fallback} aria-label="Back">
        <ChevronLeft size={24} />
      </button>
      <h1>{title}</h1>
      {children}
    </div>
  );
}

function ShelfRow({ paper, sort }: { paper: PaperDocument; sort: PaperSort }) {
  const playback = usePaperPlayback(paper);
  const isRead = shelfOf(paper) === 'read';
  const time =
    !isRead && playback.state === 'started'
      ? `${formatListenTime(playback.leftMs)} left`
      : formatListenTime(playback.totalMs);
  const dates = datesLine(paper);
  // The day it was read and its rating are there anyway
  const sortedBy = sort === 'finished' || sort === 'rating' ? '' : sortLine(paper, sort);
  return (
    <li className="shelf-row">
      <Cover paper={paper} />
      <div className="shelf-row-text">
        <h3>
          <button type="button" className="cover-link" onClick={() => go({ screen: 'paper', paperId: paper.id })}>
            {paper.title}
          </button>
        </h3>
        <p className="quiet one-line">{shortAuthors(paper.authors)}</p>
        {paper.rating && <Stars value={paper.rating} />}
        {dates && <p className="quiet">{dates}</p>}
        {sortedBy && <p className="quiet">{sortedBy}</p>}
      </div>
      <button
        type="button"
        className="listen-pill"
        onClick={() => playback.onListen(paper)}
        aria-label={`${playback.isPlaying ? 'Pause' : 'Listen to'} ${paper.title}`}
      >
        <PlayIcon playing={playback.isPlaying} size={16} />
        {time}
      </button>
      <QueueToggle paper={paper} />
    </li>
  );
}
