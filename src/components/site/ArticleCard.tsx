import { useEffect, useRef, useState } from 'react';
import { Check, ExternalLink, FileUp, ListPlus, Loader2 } from 'lucide-react';
import { asFound, FEED, ownedAs, useArticleAdding } from '../../lib/feed/adding';
import { useFreeCopy } from '../../lib/feed/freeCopy';
import { pageOf, publisherOf, type FeedArticle } from '../../lib/feed/articles';
import { findFigure, replaceFigure } from '../../lib/feed/useFeed';
import { Prose } from '../Prose';
import { plural } from '../../lib/paperView';
import { arrivalId } from '../../lib/research/useFoundPapers';
import { go } from '../../lib/route';
import { formatDay } from '../../lib/shelves';
import { Destination } from '../research/Destination';
import { AddFoot } from '../research/FoundActions';
import { Authors } from './Authors';
import { usePaperPlayback } from './nowPlaying';
import { PlayIcon } from './PaperCard';
import { useQueue } from './queue';
import { useReading } from './reading';
import type { PaperDocument } from '../../types/paper';

function facts(a: FeedArticle): string {
  const list = [/^\d{4}-\d{2}-\d{2}$/.test(a.publishedOn) && formatDay(a.publishedOn)];
  if (a.votes) list.push(plural(a.votes, 'vote'));
  if (a.citations) list.push(plural(a.citations, 'citation'));
  return list.filter(Boolean).join(' · ');
}

/**
 * The article's own figure, or for an arXiv paper the one found once its card comes near the screen.
 * `onBroken` is for a picture that doesn't load: it shows another one, or none.
 */
export function useFigure(
  article: Pick<FeedArticle, 'ref' | 'source' | 'figure'>,
  card: React.RefObject<HTMLElement | null>
): { figure: string | null; onBroken: () => void } {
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
  const onBroken = () => {
    setFigure(null);
    if (figure && source === 'arxiv') replaceFigure(ref, figure).then(setFigure, () => {});
  };
  return { figure, onBroken };
}

/**
 * Lets a file be dropped on the card of an article, as its PDF. The rest of the page takes files too, as any paper.
 */
function useOwnDrop(isOpen: boolean, onFiles: (files: File[]) => void) {
  const [isOver, setOver] = useState(false);
  if (!isOpen) return { isOver: false };
  const hasFile = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');
  return {
    isOver,
    handlers: {
      onDragOver: (e: React.DragEvent) => hasFile(e) && setOver(true),
      onDragLeave: (e: React.DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false),
      onDrop: (e: React.DragEvent) => {
        setOver(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        onFiles([...e.dataTransfer.files].slice(0, 1));
      },
    },
  };
}

interface ArticleCardProps {
  article: FeedArticle;
  /** The journal's name stands above the card already */
  hidesVenue?: boolean;
}

/** One new article: what it is, a look inside, and the way into the library. */
export function ArticleCard({ article, hidesVenue }: ArticleCardProps) {
  const card = useRef<HTMLElement | null>(null);
  const { figure, onBroken } = useFigure(article, card);
  const [open, setOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  const { papers } = useReading();
  const { open: openHere } = useQueue();
  const { found, project, onChangeInto, added } = useArticleAdding();
  const owned = ownedAs(article, papers, added);
  /** Only its publisher has it, as far as is known */
  const isAway = article.source === 'doi' && !owned;
  const copy = useFreeCopy(article, isAway && (open || visited));
  const onFiles = (files: File[]) => found.addFiles(FEED, files, asFound(article), project?.id ?? null);
  const drop = useOwnDrop(isAway, onFiles);
  const isArriving = found.arrivals.some((a) => a.id === arrivalId(FEED, asFound(article)));
  const visit = () => setVisited(true);

  return (
    <article ref={card} className={`card article ${figure ? 'has-figure' : ''} ${drop.isOver ? 'takes-file' : ''}`} {...drop.handlers}>
      <div className="article-text">
        <p className="article-facts">
          {!hidesVenue && <span className="venue">{article.venue}</span>}
          <span className="quiet">{facts(article)}</span>
        </p>
        <h3>
          <a
            href={pageOf(article)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (isAway) return visit();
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
        <Authors authors={article.authors} keep={3} />
        {article.abstract && (
          <button type="button" className={`article-abstract ${open ? '' : 'clamped'}`} aria-expanded={open} onClick={() => setOpen(!open)}>
            <Prose text={article.abstract} />
          </button>
        )}
        {article.reason && <p className="suggestion-reason">{article.reason}</p>}
      </div>
      {figure && (
        <span className="article-figure">
          <img src={figure} alt="" loading="lazy" referrerPolicy="no-referrer" onError={onBroken} />
        </span>
      )}
      <div className="article-foot">
        {owned ? (
          <OwnedActions paper={owned} />
        ) : isAway && !copy ? (
          <>
            <a className="btn" href={pageOf(article)} target="_blank" rel="noopener noreferrer" onClick={visit}>
              <ExternalLink size={18} />
              Open at {publisherOf(article)}
            </a>
            <AddFoot run={FEED} paper={asFound(article)} project={project} found={found} />
          </>
        ) : (
          <>
            <AddToQueue article={copy ? { ...article, ref: copy } : article} />
            <a className="article-source" href={pageOf(article)} target="_blank" rel="noopener noreferrer" onClick={visit}>
              Open at {publisherOf(article)}
            </a>
          </>
        )}
      </div>
      {isAway && copy && <p className="article-hint quiet">There is a free copy {copy.startsWith('PMC') ? 'in PubMed Central' : 'on arXiv'}, which may differ a little from the journal’s.</p>}
      {isAway && !copy && (visited || isArriving) && (
        <div className="article-hint" role="status">
          {!isArriving && <span className="quiet">Save its PDF there, then add it here to listen to it.</span>}
          <Destination project={project} onChange={onChangeInto} />
        </div>
      )}
      {drop.isOver && (
        <span className="article-drop">
          <FileUp size={26} />
          Drop its PDF here
        </span>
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
