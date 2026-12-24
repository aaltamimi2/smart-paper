import { useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, ListPlus, Loader2, Plus } from 'lucide-react';
import { pageOf, publisherOf, type FeedArticle } from '../../lib/feed/articles';
import { findFigure } from '../../lib/feed/useFeed';
import { Prose } from '../Prose';
import { plural, shortAuthors } from '../../lib/paperView';
import { go } from '../../lib/route';
import { formatDay } from '../../lib/shelves';
import { usePaperPlayback } from './nowPlaying';
import { PlayIcon } from './PaperCard';
import { useQueue } from './queue';
import { useReading } from './reading';
import type { PaperDocument } from '../../types/paper';

const VENUE_KINDS: [RegExp, string][] = [
  [/^arXiv$/, 'arxiv'],
  [/Rxiv$/, 'preprint'],
  [/^(?:Nature|Science)\b/, 'flagship'],
];

const venueKind = (venue: string) => VENUE_KINDS.find(([name]) => name.test(venue))?.[1] ?? 'journal';

function facts(a: FeedArticle): string {
  const list = [/^\d{4}-\d{2}-\d{2}$/.test(a.publishedOn) && formatDay(a.publishedOn)];
  if (a.votes) list.push(plural(a.votes, 'vote'));
  if (a.citations) list.push(plural(a.citations, 'citation'));
  return list.filter(Boolean).join(' · ');
}

/** The article's own figure, or for an arXiv paper the one found once its card comes near the screen */
export function useFigure(article: Pick<FeedArticle, 'ref' | 'source' | 'figure'>, card: React.RefObject<HTMLElement | null>): string | null {
  const [figure, setFigure] = useState(article.figure ?? null);
  const { ref, source } = article;
  useEffect(() => {
    if (source !== 'arxiv' || !card.current) return;
    let current = true;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        findFigure(ref).then((url) => current && setFigure(url), () => {});
      },
      { rootMargin: '700px' }
    );
    observer.observe(card.current);
    return () => {
      current = false;
      observer.disconnect();
    };
  }, [card, ref, source]);
  return figure;
}

/** One new article: what it is, a look inside, and a button that brings it into the queue. */
export function ArticleCard({ article, onAdd }: { article: FeedArticle; onAdd: () => void }) {
  const card = useRef<HTMLElement | null>(null);
  const figure = useFigure(article, card);
  const [broken, setBroken] = useState(false);
  const [open, setOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  const { papers } = useReading();
  const { open: openHere } = useQueue();
  const owned = papers.find((p) => p.sourceRef.replace(/v\d+$/, '') === article.ref);

  return (
    <article ref={card} className={`card article ${figure && !broken ? 'has-figure' : ''}`}>
      <div className="article-text">
        <p className="article-facts">
          <span className={`venue venue-${venueKind(article.venue)}`}>{article.venue}</span>
          <span className="quiet">{facts(article)}</span>
        </p>
        <h3>
          <a
            href={pageOf(article)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (article.source === 'doi' && !owned) return setVisited(true);
              // The keys that open a link in a new tab still lead to the article's own page
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              if (owned) go({ screen: 'paper', paperId: owned.id });
              else openHere(article);
            }}
          >
            <Prose text={article.title} />
          </a>
        </h3>
        <p className="quiet one-line">{shortAuthors(article.authors, 3)}</p>
        {article.abstract && (
          <button type="button" className={`article-abstract ${open ? '' : 'clamped'}`} aria-expanded={open} onClick={() => setOpen(!open)}>
            <Prose text={article.abstract} />
          </button>
        )}
        {article.reason && <p className="suggestion-reason">{article.reason}</p>}
      </div>
      {figure && !broken && (
        <span className="article-figure">
          <img src={figure} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        </span>
      )}
      <div className="article-foot">
        {owned ? (
          <OwnedActions paper={owned} />
        ) : article.source === 'doi' ? (
          <a className="btn" href={pageOf(article)} target="_blank" rel="noopener noreferrer" onClick={() => setVisited(true)}>
            <ExternalLink size={18} />
            Open at {publisherOf(article)}
          </a>
        ) : (
          <>
            <AddToQueue article={article} />
            <a className="text-btn article-owned" href={pageOf(article)} target="_blank" rel="noopener noreferrer">
              <ExternalLink size={18} />
              Open at {publisherOf(article)}
            </a>
          </>
        )}
      </div>
      {visited && !owned && (
        <p className="article-hint" role="status">
          <span className="quiet">To listen to it, save its PDF and add that file here.</span>
          <button type="button" className="btn btn-sm" onClick={onAdd}>
            <Plus size={16} />
            Add the PDF
          </button>
        </p>
      )}
    </article>
  );
}

function AddToQueue({ article }: { article: FeedArticle }) {
  const { adding, addByRef } = useQueue();
  const now = adding.find((p) => p.ref === article.ref);
  const busy = now && !now.failed;
  return (
    <button
      type="button"
      className="listen-pill"
      disabled={busy}
      aria-live="polite"
      onClick={() => addByRef({ ref: article.ref, title: article.title })}
    >
      {busy ? <Loader2 size={18} className="spin" /> : <ListPlus size={18} />}
      {busy ? now.label : now?.failed ? 'Try again' : 'Add to queue'}
    </button>
  );
}

function OwnedActions({ paper }: { paper: PaperDocument }) {
  const playback = usePaperPlayback(paper);
  return (
    <>
      <button type="button" className="listen-pill" onClick={() => playback.onListen(paper)}>
        <PlayIcon playing={playback.isPlaying} size={16} />
        {playback.isPlaying ? 'Pause' : 'Listen'}
      </button>
      <button type="button" className="text-btn article-owned" onClick={() => go({ screen: 'paper', paperId: paper.id })}>
        <Check size={18} />
        In your library
      </button>
    </>
  );
}
