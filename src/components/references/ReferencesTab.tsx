import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Star } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { shortAuthors } from '../../lib/paperView';
import { proseToHtml } from '../../lib/prose';
import { Prose } from '../Prose';
import { SourceDetails, type ReferencesHome } from './SourceDetails';
import { RateButton, StarMark } from './Stars';

type Filter = 'all' | 'stars' | 'owned';

interface ReferencesTabProps {
  paper: PaperDocument;
  home: ReferencesHome;
  /** Shows where the paper names a work, by the passage */
  onShowCited: (segmentIndex: number, ref: number) => void;
}

const timesCited = (n = 0) => (n > 1 ? `Cited in ${n} places here` : n ? 'Cited once here' : 'From the reference list');

/** The whole reference list of the open paper, with the stars and what the library has. */
export function ReferencesTab({ paper, home, onShowCited }: ReferencesTabProps) {
  const { references } = home;
  const { list, links, stars, known, owned } = references;
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<number | null>(null);

  const rows = useRef<HTMLUListElement | null>(null);
  // The one before it closes, which moves the row that was tapped
  useLayoutEffect(() => {
    const row = rows.current?.querySelector<HTMLElement>('.is-open');
    const panel = row?.closest<HTMLElement>('.cp-list');
    if (!row || !panel) return;
    const by = row.getBoundingClientRect().top - panel.getBoundingClientRect().top;
    panel.scrollBy({ top: by - 8, behavior: 'auto' });
  }, [open]);

  const places = useMemo(() => {
    const at = new Map<number, number[]>();
    paper.segments.forEach((s, i) => {
      if (s.type === 'equation' || s.type === 'heading') return;
      const named = new Set(links.spansIn(s.figureCaption || s.displayText, i).flatMap((span) => ('refs' in span ? span.refs : [])));
      named.forEach((ref) => at.set(ref, [...(at.get(ref) ?? []), i]));
    });
    return at;
  }, [links, paper.segments]);

  const starred = list.filter((r) => known(r.index)?.stars);
  const mine = list.filter((r) => owned(r.index));
  // Two stars first, then in the order of the paper
  const shown = filter === 'all' ? list : filter === 'owned' ? mine : [...starred].sort((a, b) => known(b.index)!.stars! - known(a.index)!.stars!);

  return (
    <>
      <div className="rf-tools">
        {!stars.isDone && <RateButton references={references} />}
        {(starred.length > 0 || mine.length > 0) && (
          <div className="rf-filter" role="group" aria-label="Which references to show">
            <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
              All {list.length}
            </button>
            {starred.length > 0 && (
              <button type="button" aria-pressed={filter === 'stars'} onClick={() => setFilter('stars')}>
                <Star size={14} fill="currentColor" />
                Key papers {starred.length}
              </button>
            )}
            {mine.length > 0 && (
              <button type="button" aria-pressed={filter === 'owned'} onClick={() => setFilter('owned')}>
                <Check size={15} />
                In your library {mine.length}
              </button>
            )}
          </div>
        )}
      </div>
      <ul ref={rows} className="rf-list" aria-label="References">
        {shown.map((entry) => {
          const { index, label, text } = entry;
          const about = known(index);
          const work = about?.work;
          const isOpen = open === index;
          return (
            <li key={index} className={`rf-row${isOpen ? ' is-open' : ''}`}>
              <button type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : index)}>
                <span className="rf-number">{label || index + 1}</span>
                {isOpen ? (
                  <span className="quiet">{timesCited(places.get(index)?.length)}</span>
                ) : (
                  <span>
                    <span className="rf-line">{work ? <Prose text={work.title} /> : <span dangerouslySetInnerHTML={{ __html: proseToHtml(text) }} />}</span>
                    {work && <small>{[work.authors && shortAuthors(work.authors, 1), work.year].filter(Boolean).join(' · ')}</small>}
                    {about?.why && !isOpen && filter === 'stars' && <small>{about.why}</small>}
                  </span>
                )}
                <span className="rf-marks">
                  {isOpen ? <ChevronDown size={18} style={{ transform: 'rotate(180deg)' }} /> : <StarMark stars={about?.stars} />}
                  {!isOpen && owned(index) && <Check size={16} aria-label="In your library" />}
                </span>
              </button>
              {isOpen && (
                <>
                  <SourceDetails paper={paper} index={index} home={home} />
                  {places.has(index) && (
                    <p className="rf-places">
                      Show in the text
                      {places.get(index)!.slice(0, 12).map((at, i) => (
                        <button key={at} type="button" onClick={() => onShowCited(at, index)} aria-label={`Show place ${i + 1} in the text`}>
                          {i + 1}
                        </button>
                      ))}
                    </p>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {stars.isDone && (
        <p className="rf-again">
          {stars.byCounts ? 'Stars by how often the works are cited, because no AI rated them. ' : 'Stars by AI, from what it knows of the field and from citation counts. It can be wrong. '}
          {stars.step ? (
            'Rating them again…'
          ) : (
            <button type="button" className="text-btn" onClick={() => stars.start(true)}>
              Rate again
            </button>
          )}
          {stars.problem && <span role="alert"> {stars.problem}</span>}
        </p>
      )}
    </>
  );
}
