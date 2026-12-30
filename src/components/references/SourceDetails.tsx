import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { BookOpen, Bookmark, ExternalLink, Loader2, Waypoints } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import type { Literature } from '../../lib/research/literature';
import type { References } from '../../lib/references/useReferences';
import { plural, shortAuthors } from '../../lib/paperView';
import { proseToHtml } from '../../lib/prose';
import { hasReferences } from '../../lib/references/branch';
import { asFound, asSearch, linkOfEntry } from '../../lib/references/shelf';
import { linkOf } from '../../lib/research/found';
import { go } from '../../lib/route';
import { Prose } from '../Prose';
import { AddFoot, OwnedFoot } from '../research/FoundActions';
import { Destination } from '../research/Destination';
import { useAllPicks } from '../site/picks';
import { QueueToggle } from '../site/queue';
import { StarsOfWork } from './Stars';
import './references.css';

/** What the cards of references need from the rest of the app */
export interface ReferencesHome {
  references: References;
  literature: Literature;
  /** Chooses where the works that are added from this paper go, null for the library alone */
  onChangeInto: (projectId: string | null) => void;
}

interface SourceDetailsProps {
  paper: PaperDocument;
  index: number;
  home: ReferencesHome;
  /** The map of the references has the ways to rate the list and to pick a work itself */
  isOnMap?: boolean;
  /** What else is known of the work */
  children?: ReactNode;
}

/** One work that the paper cites: what it is, how much it matters, and the ways to have it. */
export function SourceDetails({ paper, index, home, isOnMap = false, children }: SourceDetailsProps) {
  const { references, literature, onChangeInto } = home;
  const picks = useAllPicks();
  const { look } = references;
  useEffect(() => {
    look(index);
  }, [index, look]);

  const entry = references.list[index];
  const key = references.keyOf(index);
  const isPicked = picks.of(paper.id).some((p) => p.key === key);
  const known = references.known(index);
  const owned = references.owned(index);
  const problem = references.problemWith(index);
  const run = asSearch(paper);
  const project = literature.projectFor(run);
  const work = known?.work;
  const isLooking = references.enabled && !problem && !known?.isLookedUp;
  const found = work ? asFound(work, key) : undefined;
  /** Whether it is known by now if the app can get the paper by itself */
  const isReady = Boolean(work?.open || known?.isDetailed || problem);
  const { url, label } = found ? linkOf(found) : linkOfEntry(entry);

  return (
    <div className="rf-details">
      {work ? (
        <>
          <h3>
            <Prose text={work.title} />
          </h3>
          <p className="rf-facts">
            {work.authors && <span>{shortAuthors(work.authors, 3)}</span>}
            <span>{[work.venue, work.year, work.citations && `cited ${work.citations.toLocaleString('en-US')} times`].filter(Boolean).join(' · ')}</span>
          </p>
        </>
      ) : (
        <p className="rf-entry" dangerouslySetInnerHTML={{ __html: proseToHtml(entry.text) }} />
      )}
      {isLooking && (
        <p className="rf-rating" role="status">
          <Loader2 size={17} className="spin" />
          Looking it up
        </p>
      )}
      {problem && !work && (
        <p className="rs-problem" role="alert">
          {problem}{' '}
          <button type="button" className="text-btn" onClick={() => look(index)}>
            Try again
          </button>
        </p>
      )}
      <StarsOfWork references={references} known={known} asks={!isOnMap} />
      {children}
      {work?.abstract && <Abstract key={index} text={work.abstract} />}
      <AlsoIn paperIds={known?.alsoIn ?? []} papers={literature.papers} />
      {found && isReady && !owned && (
        <>
          {!found.open && <p className="rf-hint">The app can’t fetch this one by itself. Get the PDF from its page, then add it here.</p>}
          <Destination project={project} onChange={onChangeInto} />
        </>
      )}
      <div className="rf-foot">
        {owned ? (
          <>
            {isOnMap && (
              <button type="button" className="btn btn-primary" onClick={() => go({ screen: 'read', paperId: owned.id })}>
                <BookOpen size={18} />
                Read now
              </button>
            )}
            <OwnedFoot owned={owned} project={project} />
            <QueueToggle paper={owned} />
            {hasReferences(owned) && (
              <button type="button" className="btn" onClick={() => go({ screen: 'references', paperId: owned.id })}>
                <Waypoints size={18} />
                Its references
              </button>
            )}
          </>
        ) : found && isReady ? (
          <AddFoot run={run} paper={found} project={project} found={literature.found} />
        ) : (
          found && (
            <span className="rs-arriving" role="status">
              <Loader2 size={18} className="spin" />
              Looking for a free copy
            </span>
          )
        )}
        {picks.enabled && references.enabled && !isOnMap && (
          <button
            type="button"
            className="btn rf-pick"
            aria-pressed={isPicked}
            onClick={() => picks.change(paper.id, [{ key, place: index, entry: entry.text }], { isPicked: !isPicked })}
          >
            <Bookmark size={18} fill={isPicked ? 'currentColor' : 'none'} />
            {isPicked ? 'Picked' : 'Pick to read'}
          </button>
        )}
        <a className="rs-link" href={url} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={16} />
          <span>{label}</span>
        </a>
      </div>
    </div>
  );
}

function AlsoIn({ paperIds, papers }: { paperIds: string[]; papers: PaperDocument[] }) {
  const others = paperIds.flatMap((id) => papers.find((p) => p.id === id) ?? []);
  if (!others.length) return null;
  const [first, ...more] = others;
  return (
    <p className="rf-also">
      Also cited in{' '}
      <button type="button" className="text-btn" onClick={() => go({ screen: 'paper', paperId: first.id })}>
        <Prose text={first.title} />
      </button>
      {more.length > 0 && ` and ${plural(more.length, 'more paper')} of your library`}
    </p>
  );
}

function Abstract({ text }: { text: string }) {
  const [isOpen, setOpen] = useState(false);
  const [isLong, setLong] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !isOpen) setLong(el.scrollHeight > el.clientHeight + 2);
  }, [isOpen, text]);
  return (
    <div className="rf-abstract">
      <div ref={ref} className={isOpen ? undefined : 'is-cut'}>
        <Prose text={text} />
      </div>
      {isLong && (
        <button type="button" className="text-btn" onClick={() => setOpen(!isOpen)}>
          {isOpen ? 'Less' : 'Whole abstract'}
        </button>
      )}
    </div>
  );
}
