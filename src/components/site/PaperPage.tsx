import { useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, Check, ChevronLeft, ExternalLink, Share2, Trash2 } from 'lucide-react';
import type { PaperAssetRecord, PaperDocument, PaperSegment } from '../../types/paper';
import { auth } from '../../lib/firebase';
import { pickCover } from '../../lib/covers';
import { renderProseWithInlineMath } from '../../lib/mathSpeech';
import { createOrRotatePreviewLink } from '../../lib/previewClient';
import { countKinds, durationBetween, formatListenTime, hasPages, plural } from '../../lib/paperView';
import { go, goBack } from '../../lib/route';
import { datesLine, shelfLabel, shelfOf } from '../../lib/shelves';
import { usePaperPictures, type PaperPictures } from '../../lib/usePaperPictures';
import { CoverImage, FitMath } from './Cover';
import { usePaperPlayback } from './nowPlaying';
import { ErrorNote } from './PageHead';
import { PlayIcon } from './PaperCard';
import { useAllProjects } from './projects';
import { QueueToggle } from './queue';
import { useReading } from './reading';
import { ReadingSheet } from './ReadingSheet';
import { StarInput } from './Stars';
import { PaperTrack } from './PaperTrack';

interface PaperPageProps {
  paper: PaperDocument | null;
  ready: boolean;
  userId: string | null;
  /** The pictures of this paper if it is the one that is open for reading */
  pictures: PaperPictures | null;
  previewToken?: string | null;
  isPreview?: boolean;
  onDelete: (paper: PaperDocument) => void;
  errorMessage: string | null;
  onDismissError: () => void;
}

function sourceLine(paper: PaperDocument): string {
  if (paper.isSample) return paper.venue;
  return paper.sourceType === 'arxiv' ? `arXiv ${paper.sourceRef}` : paper.sourceRef;
}

const back = () => goBack({ screen: 'home' });

export function PaperPage({ paper, ready, ...rest }: PaperPageProps) {
  if (paper) return <PaperOverview key={paper.id} paper={paper} {...rest} />;
  return (
    <main className="page">
      <div className="float-bar">
        <button type="button" className="round-btn" onClick={back} aria-label="Back">
          <ChevronLeft size={24} />
        </button>
      </div>
      {ready ? (
        <div className="empty">
          <h2>This paper isn’t in your library</h2>
          <p className="quiet">It may have been deleted, or you may need to sign in.</p>
          <button type="button" className="btn btn-primary btn-lg" onClick={() => go({ screen: 'home' })}>
            Go to Home
          </button>
        </div>
      ) : (
        <div className="card featured skeleton" aria-label="Loading the paper" />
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
  errorMessage,
  onDismissError,
}: Omit<PaperPageProps, 'paper' | 'ready'> & { paper: PaperDocument }) {
  const playback = usePaperPlayback(paper);
  const own = usePaperPictures(pictures ? null : paper, { userId, previewToken: previewToken ?? null });
  const assets = (pictures ?? own).pictures;
  const [fullAbstract, setFullAbstract] = useState(false);
  const [shareState, setShareState] = useState<'idle' | 'working' | 'copied' | 'error'>('idle');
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
      const idToken = await auth.currentUser.getIdToken();
      const link = await createOrRotatePreviewLink(idToken, { scope: 'paper', paperId: paper.id });
      setShareUrl(link.readUrl);
      try {
        await navigator.clipboard.writeText(link.readUrl);
      } catch {
        // Fallback shown inline below
      }
      setShareState('copied');
      setTimeout(() => setShareState('idle'), 3500);
    } catch {
      setShareState('error');
      setTimeout(() => setShareState('idle'), 3500);
    }
  };

  return (
    <main className="page paper-page">
      <div className="float-bar">
        <button type="button" className="round-btn" onClick={back} aria-label="Back">
          <ChevronLeft size={24} />
        </button>
        <span className="float-bar-end">
          {paper.sourceType === 'arxiv' && (
            <a
              className="round-btn"
              href={`https://arxiv.org/abs/${paper.sourceRef}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open on arXiv"
            >
              <ExternalLink size={20} />
            </a>
          )}
          {!paper.isSample && !isPreview && auth.currentUser && (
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
          {!paper.isSample && !isPreview && (
            <button type="button" className="round-btn" onClick={() => onDelete(paper)} aria-label="Delete paper">
              <Trash2 size={20} />
            </button>
          )}
        </span>
      </div>

      {errorMessage && <ErrorNote message={errorMessage} onDismiss={onDismissError} />}
      {shareUrl && (
        <div className="preview-share-note" role="status">
          <span>
            {shareState === 'copied' ? 'Read-only preview link copied:' : 'Read-only preview link:'}
          </span>
          <input
            type="text"
            readOnly
            className="text-input preview-url-input"
            value={shareUrl}
            onFocus={(e) => e.currentTarget.select()}
          />
        </div>
      )}

      <div className="paper-hero">
        <CoverImage paper={paper} cover={pickCover(paper, assets)} />
        <div className="paper-hero-text">
          <p className="quiet">{sourceLine(paper)}</p>
          <h1>{paper.title}</h1>
          <p className="paper-authors">{paper.authors}</p>
          <PaperTrack
            paper={paper}
            fraction={playback.fraction}
            bars={96}
            size="large"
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
              {playback.isPlaying
                ? 'Pause'
                : playback.state === 'started'
                  ? `Resume, ${formatListenTime(playback.leftMs)} left`
                  : `Listen, ${formatListenTime(playback.totalMs)}`}
            </button>
            <button type="button" className="btn btn-lg" onClick={read}>
              {playback.isPlaying ? 'Read along' : 'Read'}
            </button>
            <QueueToggle paper={paper} />
          </div>
          {!paper.isSample && !isPreview && <YourReading paper={paper} />}
        </div>
      </div>

      <div className="paper-columns">
        <div className="paper-main">
          {paper.abstract && (
            <section>
              <h2>Abstract</h2>
              <p
                className={`abstract ${fullAbstract ? '' : 'clamped'}`}
                dangerouslySetInnerHTML={{ __html: renderProseWithInlineMath(paper.abstract) }}
              />
              {paper.abstract.length > 320 && (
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
                    className="card strip-card eq-card"
                    onClick={() => listenFrom(s.index)}
                  >
                    <FitMath className="eq-math" latex={s.latex as string} />
                    <span className="eq-said">{s.spokenText}</span>
                    <span className="strip-foot">
                      <PlayIcon playing={false} size={14} />
                      {s.equationLabel || 'Equation'}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>

        <section className="contents">
          <h2>Contents</h2>
          <ol ref={contents}>
            {paper.chapters.map((chapter) => {
              const inside = paper.segments.slice(chapter.startSegmentIndex, chapter.endSegmentIndex + 1);
              const here =
                playback.state !== 'new' &&
                playback.index >= chapter.startSegmentIndex &&
                playback.index <= chapter.endSegmentIndex;
              return (
                <li key={chapter.id}>
                  <button
                    type="button"
                    aria-current={here ? 'true' : undefined}
                    onClick={() => listenFrom(chapter.startSegmentIndex)}
                  >
                    <span className="contents-title">{chapter.title.replace(/\.$/, '')}</span>
                    <span className="contents-marks" aria-hidden="true">
                      {inside
                        .filter((s) => s.type === 'equation' || s.type === 'figure' || s.type === 'table')
                        .slice(0, 8)
                        .map((s) => (
                          <i key={s.id} className={s.type === 'equation' ? 'equation' : 'figure'} />
                        ))}
                    </span>
                    <span className="quiet">
                      {formatListenTime(
                        durationBetween(paper, chapter.startSegmentIndex, chapter.endSegmentIndex + 1)
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      </div>
    </main>
  );
}

/** The paper's shelf, rating, dates, projects and tags. */
function YourReading({ paper }: { paper: PaperDocument }) {
  const { onChange } = useReading();
  const [editing, setEditing] = useState(false);
  const { projects } = useAllProjects();
  const inside = projects.filter((p) => p.paperIds.includes(paper.id)).map((p) => p.name);
  const details = [datesLine(paper), ...inside, ...(paper.tags ?? [])].filter(Boolean);
  return (
    <div className="your-reading">
      <button type="button" className="btn shelf-btn" onClick={() => setEditing(true)} aria-haspopup="dialog">
        <Bookmark size={18} fill="currentColor" />
        {shelfLabel(shelfOf(paper))}
      </button>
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
    <button type="button" className="card strip-card fig-card" onClick={onPlay}>
      <span className="fig-img">
        {asset && <img src={asset.dataUrl} alt="" width={asset.width} height={asset.height} loading="lazy" />}
      </span>
      <span
        className="fig-caption"
        dangerouslySetInnerHTML={{ __html: renderProseWithInlineMath(segment.figureCaption || segment.displayText) }}
      />
      <span className="strip-foot">
        <PlayIcon playing={false} size={14} />
        {segment.figureLabel || 'Figure'}
      </span>
    </button>
  );
}
