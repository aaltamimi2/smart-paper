import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, Check, ChevronLeft, CircleCheck, ExternalLink, FolderPlus, Share2, Trash2, X } from 'lucide-react';
import type { PaperAssetRecord, PaperDocument, PaperSegment } from '../../types/paper';
import { auth } from '../../lib/session';
import { abstractOf } from '../../lib/abstract';
import { pickCover } from '../../lib/covers';
import { createOrRotatePreviewLink } from '../../lib/previewClient';
import { linkHost } from '../../lib/links';
import { sourceLine } from '../../lib/paperName';
import { formatPublished, publishedOf } from '../../lib/published';
import { countKinds, hasPages, isOwnDocument, isWebPage, plural } from '../../lib/paperView';
import { equationNumber } from '../../lib/reader/document';
import { go, goBack } from '../../lib/route';
import { datesLine, formatDay, shelfLabel, shelfOf } from '../../lib/shelves';
import type { ReadAgain } from '../../lib/again/useReadAgain';
import { usePaperPictures, type PaperPictures } from '../../lib/usePaperPictures';
import { SectionList } from '../contents/SectionList';
import { Prose } from '../Prose';
import { CoverImage, FitMath } from './Cover';
import { MoreMenu, type MoreAction } from './MoreMenu';
import { usePaperPlayback } from './nowPlaying';
import { FinishButton } from './FinishButton';
import { ErrorNote } from './PageHead';
import { ReadAgainNote } from './ReadAgainNote';
import { listenTime, PlayIcon } from './PaperCard';
import { ReferencesLine } from './picks';
import { useAllProjects } from './projects';
import { QueueToggle } from './queue';
import { useReading } from './reading';
import { ReadingSheet } from './ReadingSheet';
import { PaperOnRoadmaps } from './roadmaps';
import { StarInput } from './Stars';
import { PaperTrack } from './PaperTrack';

interface PaperPageProps {
  paper: PaperDocument | null;
  ready: boolean;
  /** It is about to open for reading */
  isOpening: boolean;
  userId: string | null;
  /** The pictures of this paper if it is the one that is open for reading */
  pictures: PaperPictures | null;
  previewToken: string | null;
  isPreview: boolean;
  onDelete: (paper: PaperDocument) => void;
  /** Only in the reader's own library */
  readAgain?: ReadAgain;
  /** Opens the paper in Watch, where its film is */
  onWatch: (paper: PaperDocument) => void;
}

/** Where it was published, for a paper that came from there */
function pageOfPaper(paper: PaperDocument): string | null {
  const { sourceType, sourceRef } = paper;
  if (isWebPage(paper)) return sourceRef;
  if (sourceType === 'arxiv') return `https://arxiv.org/abs/${sourceRef}`;
  return /^PMC\d+$/i.test(sourceRef) ? `https://pmc.ncbi.nlm.nih.gov/articles/${sourceRef}/` : null;
}

/** Some sources list where a paper was reviewed among its authors */
const authorsOnly = (authors: string) => authors.replace(/[\s,;]*(?:Reviewed on OpenReview|https?:\/\/).*$/is, '');

/** From about here a title takes more than three lines, and is set smaller */
const LONG_TITLE = 75;

const back = () => goBack({ screen: 'home' });

export function PaperPage({ paper, ready, isOpening, ...rest }: PaperPageProps) {
  if (paper) return <PaperOverview key={paper.id} paper={paper} {...rest} />;
  return (
    <main className="page">
      <div className="float-bar">
        <button type="button" className="round-btn" onClick={back} aria-label="Back">
          <ChevronLeft size={24} />
        </button>
      </div>
      <ErrorNote />
      {ready ? (
        <div className="empty">
          <h2>This paper isn’t in your library</h2>
          <p className="quiet">It may have been deleted, or you may need to sign in.</p>
          <button type="button" className="btn btn-primary btn-lg" onClick={() => go({ screen: 'home' })}>
            Go to Home
          </button>
        </div>
      ) : (
        <div className="card featured skeleton" role="status">
          {isOpening ? 'Going to where you stopped…' : 'Opening the paper…'}
        </div>
      )}
    </main>
  );
}

function PaperOverview({
  paper,
  pictures,
  userId,
  previewToken,
  isPreview,
  onDelete,
  readAgain,
  onWatch,
}: Omit<PaperPageProps, 'paper' | 'ready' | 'isOpening'> & { paper: PaperDocument }) {
  const playback = usePaperPlayback(paper);
  const page = pageOfPaper(paper);
  const isOwn = !paper.isSample && !isPreview;
  const published = publishedOf(paper);
  const own = usePaperPictures(pictures ? null : paper, { userId, previewToken });
  const { pictures: assets, status } = pictures ?? own;
  const cover = pickCover(paper, assets);
  const abstract = useMemo(() => abstractOf(paper), [paper]);
  const [fullAbstract, setFullAbstract] = useState(false);
  const [shareState, setShareState] = useState<'idle' | 'working' | 'copied' | 'made' | 'error'>('idle');
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const counts = countKinds(paper);
  const equations = useMemo(() => paper.segments.filter((s) => s.type === 'equation' && s.latex), [paper]);
  const figures = useMemo(
    () => paper.segments.filter((s) => s.type === 'figure' || s.type === 'table'),
    [paper]
  );

  // The list scrolls by itself on a wide screen, so it opens where the reader is
  const contents = useRef<HTMLOListElement | null>(null);
  useEffect(() => {
    const list = contents.current;
    const here = list?.querySelector<HTMLElement>('[aria-current]');
    if (list && here) list.scrollTop = here.offsetTop - list.clientHeight / 3;
  }, []);

  const more: MoreAction[] = [];
  if (page) more.push({ label: `Open at ${paper.sourceType === 'arxiv' ? 'arXiv' : isWebPage(paper) ? linkHost(paper.sourceRef) : 'PubMed Central'}`, icon: ExternalLink, href: page });
  if (isOwn) more.push({ label: 'Delete paper', icon: Trash2, onClick: () => onDelete(paper), isDanger: true });

  const read = () => go({ screen: 'read', paperId: paper.id });
  const listen = () => {
    playback.onListen(paper);
    if (!playback.isPlaying) read();
  };
  const listenFrom = (segmentIndex: number) => {
    playback.onListen(paper, segmentIndex);
    read();
  };

  const handleSharePaper = async () => {
    if (!auth.currentUser || shareState === 'working') return;
    setShareState('working');
    try {
      const link = await createOrRotatePreviewLink({ scope: 'paper', paperId: paper.id });
      setShareUrl(link.readUrl);
      // Without permission to copy, the link is shown for the reader to copy
      const copy = async () => navigator.clipboard.writeText(link.readUrl);
      setShareState(await copy().then(() => 'copied' as const, () => 'made' as const));
    } catch {
      setShareState('error');
    }
  };

  return (
    <main className="page paper-page">
      <div className="float-bar">
        <button type="button" className="round-btn" onClick={back} aria-label="Back">
          <ChevronLeft size={24} />
        </button>
        <span className="float-bar-end">
          {isOwn && auth.currentUser && (
            <button
              type="button"
              id="share-paper-preview-btn"
              className="round-btn"
              onClick={() => void handleSharePaper()}
              aria-label="Copy read-only preview link"
              title="Copy read-only preview link for this paper"
            >
              {shareState === 'copied' ? <Check size={20} /> : <Share2 size={20} />}
            </button>
          )}
          <MoreMenu actions={more} />
        </span>
        {shareState !== 'idle' && shareState !== 'working' && (
          <div className="preview-share-note" role="status">
            <span className="share-note-head">
              <strong>
                {{ copied: 'Link copied', made: 'Copy this link', error: 'The link could not be made. Try again.' }[shareState]}
              </strong>
              <button type="button" className="round-btn" onClick={() => setShareState('idle')} aria-label="Dismiss">
                <X size={18} />
              </button>
            </span>
            {shareUrl && shareState !== 'error' && (
              <>
                <input
                  type="text"
                  readOnly
                  className="text-input preview-url-input"
                  aria-label="Link to this paper"
                  value={shareUrl}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <span className="quiet">Anyone with it can read this paper, but not change it.</span>
              </>
            )}
          </div>
        )}
      </div>

      <ErrorNote />

      <div className="paper-hero">
        <CoverImage paper={paper} cover={cover} isWaiting={!cover && status === 'loading'} />
        <div className="paper-hero-text">
          <p className="quiet">{paper.isSample ? paper.venue : [sourceLine(paper), published && `published ${formatPublished(published)}`].filter(Boolean).join(', ')}</p>
          <h1 className={paper.title.length > LONG_TITLE ? 'is-long' : undefined}>{paper.title}</h1>
          <p className="paper-authors">{authorsOnly(paper.authors)}</p>
          <PaperTrack
            paper={paper}
            fraction={playback.fraction}
            bars={96}
            isLarge
            onSeek={listenFrom}
          />
          <ul className="track-key">
            <li className="equation">{plural(counts.equations, 'equation')}</li>
            <li className="figure">
              {plural(counts.figures, 'figure')}
              {counts.tables > 0 && `, ${plural(counts.tables, 'table')}`}
            </li>
            {hasPages(paper) && <li>{plural(paper.pageCount, 'page')}</li>}
          </ul>
          <div className="paper-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={listen}>
              <PlayIcon playing={playback.isPlaying} size={20} />
              {playback.isPlaying ? (
                'Pause'
              ) : (
                <span className="listen-label">
                  {playback.state === 'started' ? 'Resume' : 'Listen'}
                  <span className="listen-comma">, </span>
                  <span className="listen-time">{listenTime(playback)}</span>
                </span>
              )}
            </button>
            <button type="button" className="btn btn-lg" onClick={read}>
              {playback.isPlaying ? 'Read along' : 'Read'}
            </button>
            {isOwn && (
              <button type="button" className="btn btn-lg" onClick={() => onWatch(paper)}>
                Watch
              </button>
            )}
          </div>
          {isOwn && <YourReading paper={paper} />}
          {isOwn && <PaperOnRoadmaps paper={paper} />}
          {isOwn && !isOwnDocument(paper) && <ReferencesLine paper={paper} />}
          {readAgain && <ReadAgainNote paper={paper} readAgain={readAgain} />}
        </div>
      </div>

      <div className="paper-columns">
        <div className="paper-main">
          {abstract.length > 0 && (
            <section>
              <h2>Abstract</h2>
              <div className={`abstract ${fullAbstract ? '' : 'clamped'}`}>
                <div>
                  {abstract.map((paragraph, i) => (
                    <Fragment key={i}>
                      <Prose as="p" text={paragraph} />{' '}
                    </Fragment>
                  ))}
                </div>
              </div>
              {abstract.join(' ').length > 320 && (
                <button type="button" className="text-btn" onClick={() => setFullAbstract(!fullAbstract)}>
                  {fullAbstract ? 'Show less' : 'Show more'}
                </button>
              )}
            </section>
          )}

          {figures.length > 0 && (
            <section>
              <h2>Figures</h2>
              <div className="strip">
                {figures.map((s) => (
                  <FigureCard key={s.id} segment={s} assets={assets} onPlay={() => listenFrom(s.index)} />
                ))}
              </div>
            </section>
          )}

          {equations.length > 0 && (
            <section>
              <h2>Equations, out loud</h2>
              <div className="strip">
                {equations.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="card strip-card"
                    onClick={() => listenFrom(s.index)}
                  >
                    <FitMath className="eq-math" latex={s.latex as string} />
                    <span className="eq-said">{s.spokenText}</span>
                    <span className="strip-foot">
                      <PlayIcon playing={false} size={14} />
                      Hear equation{s.equationLabel && ` ${equationNumber(s) ?? ''}`}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>

        <section className="contents">
          <h2>Contents</h2>
          <SectionList
            ref={contents}
            paper={paper}
            activeIndex={playback.state === 'new' ? -1 : playback.index}
            lengthOf={(index) => paper.segments[index].estimatedDurationMs || 0}
            onOpen={listenFrom}
          />
        </section>
      </div>
    </main>
  );
}

/** The paper's shelf, rating, dates, projects and tags. */
function YourReading({ paper }: { paper: PaperDocument }) {
  const { papers, onChange } = useReading();
  const [editing, setEditing] = useState(false);
  const { enabled: hasProjects, projects } = useAllProjects();
  const inside = projects.filter((p) => p.paperIds.includes(paper.id)).map((p) => p.name);
  const isFinished = shelfOf(paper) === 'read';
  const { startedOn, finishedOn } = paper;
  // The button has the day it was finished
  const dates = !isFinished || !finishedOn ? datesLine(paper) : startedOn && startedOn !== finishedOn && `Started ${formatDay(startedOn)}`;
  const isThisYear = finishedOn?.startsWith(String(new Date().getFullYear()));
  const details = [dates, ...inside, ...(paper.tags ?? [])].filter(Boolean);
  return (
    // The library keeps these with the paper, so they wait until it has it
    <div className="your-reading" inert={!papers.some((p) => p.id === paper.id)}>
      <button type="button" className="btn shelf-btn" onClick={() => setEditing(true)} aria-haspopup="dialog">
        {isFinished ? <CircleCheck size={18} /> : <Bookmark size={18} fill="currentColor" />}
        {isFinished ? ['Finished', finishedOn && formatDay(finishedOn, !isThisYear)].filter(Boolean).join(' ') : shelfLabel(shelfOf(paper))}
      </button>
      {!isFinished && <FinishButton paper={paper} />}
      {hasProjects && inside.length === 0 && (
        <button type="button" className="btn shelf-btn" onClick={() => setEditing(true)} aria-haspopup="dialog">
          <FolderPlus size={18} />
          Add to project
        </button>
      )}
      <QueueToggle paper={paper} />
      <StarInput value={paper.rating} onRate={(rating) => onChange(paper, { rating })} />
      {details.length > 0 && <p className="quiet">{details.join(' · ')}</p>}
      {editing && <ReadingSheet paper={paper} onClose={() => setEditing(false)} />}
    </div>
  );
}

function FigureCard({
  segment,
  assets,
  onPlay,
}: {
  segment: PaperSegment;
  assets: Record<string, PaperAssetRecord>;
  onPlay: () => void;
}) {
  const asset = segment.assetKey ? assets[segment.assetKey] : undefined;
  return (
    <button type="button" className="card strip-card" onClick={onPlay}>
      <span className="fig-img">
        {asset && <img src={asset.dataUrl} alt="" width={asset.width} height={asset.height} loading="lazy" />}
      </span>
      <Prose className="fig-caption" text={segment.figureCaption || segment.displayText} />
      <span className="strip-foot">
        <PlayIcon playing={false} size={14} />
        {segment.figureLabel || 'Figure'}
      </span>
    </button>
  );
}
