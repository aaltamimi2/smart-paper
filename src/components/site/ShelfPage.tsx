import { memo, useRef } from 'react';
import type { PaperDocument } from '../../types/paper';
import { formatListenTime, plural, shortAuthors } from '../../lib/paperView';
import type { Route } from '../../lib/route';
import { datesLine, shelfOf, SHELVES, SORT_LABELS, sortLine, sortPapers, sortsOf, type PaperSort } from '../../lib/shelves';
import { useSort } from '../../lib/useSort';
import { Cover } from './Cover';
import { usePaperPlayback } from './nowPlaying';
import { BackTitle, ErrorNote } from './PageHead';
import { listenTime, PlayIcon, TitleLink } from './PaperCard';
import { QueueToggle } from './queue';
import { SortRow } from './SortRow';
import { Stars } from './Stars';
import { useRows } from './useRows';

interface ShelfPageProps {
  papers: PaperDocument[];
  ready: boolean;
  /** Shows one shelf, or every paper with a tag */
  route: Extract<Route, { screen: 'shelf' | 'tag' }>;
}

export function ShelfPage({ papers, ready, route }: ShelfPageProps) {
  const info = route.screen === 'shelf' ? SHELVES.find((s) => s.id === route.shelf) : undefined;
  const choice = useSort(info?.id ?? 'tag', sortsOf(info?.id));
  const inside = papers.filter((p) => (route.screen === 'shelf' ? shelfOf(p) === route.shelf : p.tags?.includes(route.tag)));
  const list = useRef<HTMLUListElement | null>(null);
  const count = useRows(list, inside.length);

  return (
    <main className="page">
      <BackTitle title={route.screen === 'tag' ? route.tag : info?.label ?? ''} fallback={{ screen: 'library' }}>
        {ready && <span className="quiet">{plural(inside.length, 'paper')}</span>}
      </BackTitle>
      <ErrorNote />
      {!ready && <div className="card featured skeleton" aria-label="Loading your papers" />}

      {ready && inside.length > 1 && <SortRow choice={choice} labels={SORT_LABELS} />}

      {ready &&
        (inside.length > 0 ? (
          <ul ref={list} className="shelf-list">
            {sortPapers(inside, choice.sort, choice.reversed)
              .slice(0, count)
              .map((p) => (
                <ShelfRow key={p.id} paper={p} sort={choice.sort} />
              ))}
          </ul>
        ) : (
          <p className="empty-line quiet">{info?.empty ?? 'No papers have this tag.'}</p>
        ))}
    </main>
  );
}

const ShelfRow = memo(function ShelfRow({ paper, sort }: { paper: PaperDocument; sort: PaperSort }) {
  const playback = usePaperPlayback(paper);
  const dates = datesLine(paper);
  // The day it was read and its rating are there anyway
  const sortedBy = sort === 'finished' || sort === 'rating' ? '' : sortLine(paper, sort);
  return (
    <li className="shelf-row">
      <Cover paper={paper} />
      <div className="shelf-row-text">
        <h3>
          <TitleLink paper={paper} />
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
        {shelfOf(paper) === 'read' ? formatListenTime(playback.totalMs) : listenTime(playback)}
      </button>
      <QueueToggle paper={paper} />
    </li>
  );
});
