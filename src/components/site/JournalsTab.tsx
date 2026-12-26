import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { journalKey, MOST_FOLLOWED } from '../../lib/feed/following';
import { IMPACT_YEAR, RANKED, type RankedJournal } from '../../lib/feed/impact';
import { isKept, useFeed } from '../../lib/feed/useFeed';
import { useFollowing } from '../../lib/feed/useFollowing';
import { ArticleCard } from './ArticleCard';
import { FollowButton, Full } from './FollowButton';
import './journals.css';

/** A section is asked for before it comes into view, but not while the reader rushes past it */
const NEAR = '700px 0px';
const RUSHING_MS = 200;
/** So many cards are drawn at first, and with each stretch of the row that is scrolled */
const CARDS = 6;

/** Every journal of the list with its newest articles, the one with the highest impact factor first. */
export function JournalsTab({ ownerId }: { ownerId: string }) {
  const { journals, authors, change, onlyHere } = useFollowing(ownerId);
  const followed = new Set(journals.map((j) => j.issn));
  const isFull = journals.length >= MOST_FOLLOWED;
  return (
    <div className="journals">
      <p className="quiet">Highest impact factor first, worked out from OpenAlex’s citations of {IMPACT_YEAR}. The official ones can differ.</p>
      {onlyHere && <p className="quiet">What you follow could not be saved to your account, so it is on this device only.</p>}
      {RANKED.map((journal) => {
        const { issn, name, short, publisher, website, impact } = journal;
        const isFollowed = followed.has(issn);
        const lastWord = name.lastIndexOf(' ') + 1;
        return (
          <JournalSection key={issn} journal={journal}>
            <div className="journal-name">
              <a href={website} target="_blank" rel="noopener noreferrer">
                <h2>
                  {name.slice(0, lastWord)}
                  <span>
                    {name.slice(lastWord)} <ExternalLink size={16} />
                  </span>
                </h2>
                <p className="quiet">
                  <span className="journal-impact">Impact factor {impact.toFixed(1)}</span> · {publisher}
                </p>
              </a>
            </div>
            <FollowButton
              name={name}
              isFollowed={isFollowed}
              isFull={isFull}
              onChange={() => change({ authors, journals: isFollowed ? journals.filter((j) => j.issn !== issn) : [...journals, { issn, name, short }] })}
            />
            {isFull && !isFollowed && <Full what="journals" />}
          </JournalSection>
        );
      })}
    </div>
  );
}

/** Whether a section is on the screen or about to be */
function useNear(section: RefObject<HTMLElement | null>, key: string): boolean {
  const [isNear, setNear] = useState(false);
  useEffect(() => {
    let timer = 0;
    const observer = new IntersectionObserver(
      ([entry]) => {
        clearTimeout(timer);
        if (!entry.isIntersecting) return;
        const show = () => {
          observer.disconnect();
          setNear(true);
        };
        if (isKept(key)) show();
        else timer = window.setTimeout(show, RUSHING_MS);
      },
      { rootMargin: NEAR }
    );
    observer.observe(section.current!);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
    };
  }, [key, section]);
  return isNear;
}

function JournalSection({ journal, children }: { journal: RankedJournal; children: ReactNode }) {
  const section = useRef<HTMLElement | null>(null);
  const isNear = useNear(section, journalKey(journal));
  return (
    <section ref={section} className="journal" aria-label={journal.name}>
      <div className="journal-head">{children}</div>
      {isNear ? <JournalRow journal={journal} /> : <div className="journal-row" />}
    </section>
  );
}

const Waiting = () => (
  <div className="strip journal-row" role="status" aria-label="Collecting new articles">
    {[0, 1, 2, 3].map((i) => (
      <div key={i} className="card article skeleton">
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
    ))}
  </div>
);

/** How far each row was scrolled, for the way back from a paper */
const places = new Map<string, { left: number; count: number }>();

/** Newer articles go to the front of a row, unless the reader is busy with what is there */
const isUntouched = (row: HTMLElement | null) =>
  !row || (row.scrollLeft < 20 && !row.contains(document.activeElement) && !row.querySelector('[aria-expanded="true"], .article-hint, .rs-arriving'));

const JournalRow = memo(function JournalRow({ journal }: { journal: RankedJournal }) {
  const { issn } = journal;
  const row = useRef<HTMLUListElement | null>(null);
  const [count, setCount] = useState(places.get(issn)?.count ?? CARDS);
  const keys = useMemo(() => [journalKey({ issn })], [issn]);
  const mayReplace = useCallback(() => isUntouched(row.current), []);
  const { found, loading, searching, failed, retry } = useFeed(keys, { isBrowsing: true, mayReplace });
  const { articles = [], missed = [] } = found[0] ?? {};
  // Figures would make every row as tall as its tallest card
  const shown = useMemo(() => articles.slice(0, count).map((a) => ({ ...a, figure: undefined })), [articles, count]);
  const hasArticles = articles.length > 0;

  useLayoutEffect(() => {
    if (hasArticles && row.current) row.current.scrollLeft = places.get(issn)?.left ?? 0;
  }, [hasArticles, issn]);

  if (!hasArticles && failed.length === 0 && (loading.length > 0 || searching.length > 0)) {
    return <Waiting />;
  }
  if (!hasArticles) {
    const isSilent = failed.length > 0 || missed.length > 0;
    return (
      <div className="journal-row journal-none">
        <p className="quiet">{isSilent ? 'The new articles could not be loaded.' : 'Nothing new in this journal in the last month.'}</p>
        {isSilent && (
          <button type="button" className="btn btn-sm" onClick={retry}>
            Try again
          </button>
        )}
      </div>
    );
  }
  const onScroll = () => {
    const { scrollLeft, clientWidth, scrollWidth } = row.current!;
    const isNearEnd = scrollLeft + 2 * clientWidth > scrollWidth;
    const next = isNearEnd && count < articles.length ? count + CARDS : count;
    places.set(issn, { left: scrollLeft, count: next });
    setCount(next);
  };
  const turn = (way: number) => row.current?.scrollBy({ left: way * row.current.clientWidth * 0.8, behavior: 'smooth' });
  return (
    <>
      <ul ref={row} className="strip journal-row" onScroll={onScroll}>
        {shown.map((article) => (
          <li key={article.ref}>
            <ArticleCard article={article} hidesVenue />
          </li>
        ))}
      </ul>
      {/* A mouse can't push a row sideways */}
      <div className="journal-turn">
        <button type="button" className="round-btn" aria-label={`Newer articles in ${journal.name}`} onClick={() => turn(-1)}>
          <ChevronLeft size={20} />
        </button>
        <button type="button" className="round-btn" aria-label={`Older articles in ${journal.name}`} onClick={() => turn(1)}>
          <ChevronRight size={20} />
        </button>
      </div>
    </>
  );
});
