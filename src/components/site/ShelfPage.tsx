import { useRef } from 'react';
import type { PaperDocument } from '../../types/paper';
import { plural } from '../../lib/paperView';
import type { Route } from '../../lib/route';
import { shelfOf, SHELVES, SORT_LABELS, sortLine, sortPapers, sortsOf, type PaperSort } from '../../lib/shelves';
import { useSort } from '../../lib/useSort';
import { BackTitle, ErrorNote } from './PageHead';
import { PaperRow } from './PaperRow';
import { SortRow } from './SortRow';
import { useRows } from './useRows';

/** The day it was read and its rating are in its row anyway */
const lineFor = (paper: PaperDocument, sort: PaperSort) => (sort === 'finished' || sort === 'rating' ? '' : sortLine(paper, sort));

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
                <PaperRow key={p.id} paper={p} line={lineFor(p, choice.sort)} />
              ))}
          </ul>
        ) : (
          <p className="empty-line quiet">{info?.empty ?? 'No papers have this tag.'}</p>
        ))}
    </main>
  );
}
