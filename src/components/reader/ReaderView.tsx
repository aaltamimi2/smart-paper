import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import type { PaperAssetRecord, PaperDocument, PaperSegment } from '../../types/paper';
import { buildReaderBlocks, captionText, type PlacedSegment, type ReaderBlock } from '../../lib/reader/document';
import { equationHtml, sentencesHtml, textHtml } from '../../lib/reader/render';
import { activeCue, mapSpokenToDisplay, spokenWords, tokenizeDisplay } from '../../lib/reader/wordMap';
import type { PaperPictures } from '../../lib/usePaperPictures';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { useCurrentWord } from '../../lib/playback/usePaperPlayer';
import { useFollowScroll } from './useFollowScroll';
import type { ReaderLook } from './ReaderToolbar';
import './reader.css';

interface ReaderViewProps {
  paper: PaperDocument;
  pictures: PaperPictures;
  player: PaperPlayer;
  look: ReaderLook;
}

/** The whole paper as one page. The part being read is highlighted where it stands. */
export function ReaderView({ paper, pictures, player, look }: ReaderViewProps) {
  const { segmentIndex } = useCurrentWord(player);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [zoomed, setZoomed] = useState<{ src: string; alt: string } | null>(null);
  const { away, returnToVoice, voiceJumped, resume, follow } = useFollowScroll(scrollRef, player);

  const playFrom = useCallback(
    (index: number, word: number, end: number) => {
      const now = player.getSnapshot();
      // A tap on the sentence where the voice was paused carries on from the same word
      const isHere = !now.isPlaying && now.segmentIndex === index && word <= now.wordIndex && now.wordIndex < end;
      // Must stay inside the tap: phones only let sound start from one
      if (!isHere) player.seekToWord(index, word);
      player.play();
      resume();
    },
    [player, resume]
  );

  // A jump made on the playback bar or in the contents brings the page along
  const lastIndex = useRef(segmentIndex);
  useLayoutEffect(() => {
    const jumped = segmentIndex !== lastIndex.current && segmentIndex !== lastIndex.current + 1;
    lastIndex.current = segmentIndex;
    if (jumped) voiceJumped();
  }, [segmentIndex, voiceJumped]);

  return (
    <div className="rd-frame" data-theme={look.theme} style={{ '--rd-size': `${look.size}px` } as React.CSSProperties}>
      <div className="rd-scroll" ref={scrollRef} tabIndex={0} aria-label={`Full text of ${paper.title}`}>
        <PaperArticle {...{ paper, pictures, player, segmentIndex }} onPlayFrom={playFrom} onZoom={setZoomed} onMove={follow} />
      </div>

      {away && (
        <button type="button" className="rd-return" onClick={returnToVoice}>
          {away === 'below' ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
          Back to the voice
        </button>
      )}
      {zoomed && <Zoom {...zoomed} onClose={() => setZoomed(null)} />}
    </div>
  );
}

interface PaperArticleProps extends Pick<BlockProps, 'player' | 'onPlayFrom' | 'onZoom' | 'onMove'> {
  paper: PaperDocument;
  pictures: PaperPictures;
  /** The passage being read */
  segmentIndex: number;
}

/** The paper's title, text, equations and figures in order, with the passage being read marked. */
export function PaperArticle({ paper, pictures, segmentIndex, ...shared }: PaperArticleProps) {
  const blocks = useMemo(() => buildReaderBlocks(paper), [paper]);
  const hasTitle = blocks.some((b) => b.kind === 'heading' && b.isTitle);
  const readsAbstract = blocks.some((b) => b.kind === 'paragraph' && b.isAbstract);

  const { status, retry } = pictures;
  const missing = useMemo(() => <MissingPicture {...{ status, retry }} />, [retry, status]);
  // A block is given only its own picture, so it isn't drawn again when others arrive
  const pictureOf = (b: ReaderBlock) => {
    const key = b.kind === 'figure' || b.kind === 'table' || b.kind === 'equation' ? b.placed.segment.assetKey : undefined;
    if (!key) return {};
    const image = pictures.pictures[key];
    return image ? { image } : { missing };
  };

  return (
    <article className="rd-page">
      <header className="rd-front">
        {!hasTitle && <h1 className="rd-title">{paper.title}</h1>}
        {hasTitle &&
          blocks.map((b) => b.kind === 'heading' && b.isTitle && <Block key={b.key} block={b} active={holds(b, segmentIndex) ? segmentIndex : -1} {...shared} />)}
        {paper.authors && <p className="rd-authors">{paper.authors}</p>}
        {paper.venue && <p className="rd-venue">{paper.venue}</p>}
      </header>
      {!readsAbstract && paper.abstract && (
        <>
          <h2 className="rd-h rd-abstract-title">Abstract</h2>
          <p className="rd-p rd-abstract" dangerouslySetInnerHTML={{ __html: textHtml(paper.abstract) }} />
        </>
      )}
      {blocks.map((b) =>
        b.kind === 'heading' && b.isTitle ? null : (
          <Block key={b.key} block={b} active={holds(b, segmentIndex) ? segmentIndex : -1} {...pictureOf(b)} {...shared} />
        )
      )}
    </article>
  );
}

function holds(block: ReaderBlock, index: number): boolean {
  if (block.kind === 'unread') return false;
  if (block.kind === 'paragraph') return block.segments.some((s) => s.index === index);
  return block.placed.index === index;
}

interface BlockProps {
  block: ReaderBlock;
  /** The segment being read if it is in this block, else -1 */
  active: number;
  image?: PaperAssetRecord;
  /** Stands where the picture belongs while there is none */
  missing?: ReactNode;
  player: PaperPlayer;
  /** Plays the words from `word` up to `end`, and on from there */
  onPlayFrom: (index: number, word: number, end: number) => void;
  onZoom: (image: { src: string; alt: string }) => void;
  onMove: (spoken: HTMLElement, block?: HTMLElement | null) => void;
}

/** Only the blocks the voice enters or leaves are drawn again. */
const Block = memo(function Block({ block, active, image, missing, player, onPlayFrom, onZoom, onMove }: BlockProps) {
  const run = (placed: PlacedSegment, text: string) => (
    <Run
      key={placed.segment.id}
      text={text}
      placed={placed}
      isActive={active === placed.index}
      player={player}
      onPlayFrom={onPlayFrom}
      onMove={onMove}
    />
  );

  if (block.kind === 'paragraph') {
    const cls = `rd-p${block.isAbstract ? ' rd-abstract' : ''}${block.isFootnote ? ' rd-footnote' : ''}${block.continues ? ' rd-continues' : ''}`;
    return <p className={cls} data-block={block.key}>{block.segments.map((s) => run(s, s.segment.displayText))}</p>;
  }
  if (block.kind === 'heading') {
    if (block.isTitle) return <h1 className="rd-title" data-block={block.key}>{run(block.placed, block.placed.segment.displayText)}</h1>;
    const Tag = (['h2', 'h3', 'h4'] as const)[block.level - 1];
    const isAbstract = /^abstract$/i.test(block.placed.segment.displayText.trim());
    return (
      <Tag className={`rd-h rd-h${block.level}${isAbstract ? ' rd-abstract-title' : ''}`} data-segment={block.placed.index} data-block={block.key}>
        {run(block.placed, block.placed.segment.displayText)}
      </Tag>
    );
  }
  if (block.kind === 'unread') {
    const { kind, text } = block.block;
    const html = { __html: textHtml(text) };
    if (kind === 'heading') {
      const isAbstract = /^abstract$/i.test(text.trim());
      return <h2 className={`rd-h rd-h1${isAbstract ? ' rd-abstract-title' : ''}`} data-block={block.key} dangerouslySetInnerHTML={html} />;
    }
    return <p className={`rd-p rd-${kind}`} data-block={block.key} dangerouslySetInnerHTML={html} />;
  }
  if (block.kind === 'equation') {
    return <Equation blockKey={block.key} placed={block.placed} {...{ active, image, missing, player, onPlayFrom, onMove }} />;
  }

  const { segment, index } = block.placed;
  const label = segment.figureLabel || (block.kind === 'table' ? 'Table' : 'Figure');
  return (
    <figure className={`rd-figure rd-${block.kind}${active === index ? ' is-active' : ''}`} data-segment={index} data-block={block.key}>
      {image && (
        <Picture image={image} alt={label}>
          {(img) => (
            <button type="button" className="rd-image" onClick={() => onZoom({ src: image.dataUrl, alt: label })} aria-label={`Enlarge ${label}`}>
              {img}
              {active === index && <Callout segment={segment} index={index} player={player} />}
            </button>
          )}
        </Picture>
      )}
      {missing}
      <figcaption>{run(block.placed, captionText(segment))}</figcaption>
    </figure>
  );
});

/** A picture that is fetched when it comes near. One that fails says so and can be asked for again. */
function Picture({ image, alt, children = (img) => img }: { image: PaperAssetRecord; alt: string; children?: (img: ReactNode) => ReactNode }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <MissingPicture status="incomplete" retry={() => setFailed(false)} />;
  return children(
    <img
      src={image.dataUrl}
      alt={alt}
      width={image.width || undefined}
      height={image.height || undefined}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}

function MissingPicture({ status, retry }: Pick<PaperPictures, 'status' | 'retry'>) {
  if (status === 'loading') return <div className="rd-missing">Loading the picture…</div>;
  if (status === 'restoring') return <div className="rd-missing">Getting this picture from the original paper…</div>;
  return (
    <div className="rd-missing">
      This picture could not be loaded.
      <button type="button" onClick={(e) => (e.stopPropagation(), retry())}>
        Try again
      </button>
    </div>
  );
}

interface RunProps {
  text: string;
  placed: PlacedSegment;
  isActive: boolean;
  player: PaperPlayer;
  onPlayFrom: BlockProps['onPlayFrom'];
  onMove: BlockProps['onMove'];
}

/** One segment's text. A tap plays from the sentence that was tapped. */
function Run({ text, placed, isActive, player, onPlayFrom, onMove }: RunProps) {
  const { segment, index } = placed;
  const tokens = useMemo(() => tokenizeDisplay(text), [text]);
  const html = useMemo(() => sentencesHtml(tokens, isActive), [tokens, isActive]);
  const ref = useRef<HTMLSpanElement | null>(null);

  const onClick = (e: React.MouseEvent) => {
    if (window.getSelection()?.isCollapsed === false) return;
    const first = Number((e.target as Element).closest<HTMLElement>('[data-s]')?.dataset.s ?? 0);
    const { tokenOf, isReading } = mapSpokenToDisplay(spokenWords(segment.spokenText), tokens);
    if (!isReading) return onPlayFrom(index, 0, Infinity);
    const next = tokens.findIndex((t, i) => i > first && t.startsSentence);
    const end = next < 0 ? -1 : tokenOf.findIndex((t) => t >= next);
    onPlayFrom(index, Math.max(0, tokenOf.findIndex((t) => t >= first)), end < 0 ? Infinity : end);
  };

  return (
    <>
      <span ref={ref} className="rd-run" data-segment={index} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />{' '}
      {isActive && <Highlight container={ref} segment={segment} index={index} text={text} player={player} onMove={onMove} />}
    </>
  );
}

/** Moves the highlight by changing classes on the page, so nothing is laid out again. */
function Highlight(props: {
  container: React.RefObject<HTMLSpanElement | null>;
  segment: PaperSegment;
  index: number;
  text: string;
  player: PaperPlayer;
  onMove: BlockProps['onMove'];
}) {
  const { container, segment, index, text, player, onMove } = props;
  const current = useCurrentWord(player);
  const word = current.segmentIndex === index ? current.wordIndex : -1;
  const map = useMemo(() => mapSpokenToDisplay(spokenWords(segment.spokenText), tokenizeDisplay(text)), [segment.spokenText, text]);

  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    const figure = root.closest<HTMLElement>('figure');
    // A voice that comments on a figure has no word of the caption to point at
    const token = map.isReading && word >= 0 ? root.querySelector<HTMLElement>(`[data-w="${map.tokenOf[word] ?? 0}"]`) : null;
    const sentence = token?.closest<HTMLElement>('.rd-sentence');
    const lit = sentence ? [sentence] : [...root.querySelectorAll<HTMLElement>('.rd-sentence')];
    lit.forEach((s) => s.classList.add('is-now'));
    token?.classList.add('is-word');
    // Before the first word, the page stays at the title
    if (index > 0 || word >= 0) onMove(token ?? lit[0] ?? root, figure);
    return () => {
      lit.forEach((s) => s.classList.remove('is-now'));
      token?.classList.remove('is-word');
    };
  }, [container, index, map, onMove, word]);

  return null;
}

type EquationProps = Omit<BlockProps, 'block' | 'onZoom'> & { placed: PlacedSegment; blockKey: string };

function Equation({ blockKey, placed, active, image, missing, player, onPlayFrom, onMove }: EquationProps) {
  const { segment, index } = placed;
  const ref = useRef<HTMLDivElement | null>(null);
  const isActive = active === index;
  const number = /\(([^)]+)\)\s*$/.exec(segment.equationLabel ?? '')?.[1];

  useLayoutEffect(() => {
    if (isActive && ref.current) onMove(ref.current);
  }, [isActive, onMove]);

  return (
    <div ref={ref} className={`rd-equation${isActive ? ' is-active' : ''}`} data-segment={index} data-block={blockKey} onClick={() => onPlayFrom(index, 0, Infinity)}>
      <div className="rd-math">
        {segment.latex ? (
          <EquationTex segment={segment} index={index} isActive={isActive} player={player} />
        ) : image ? (
          <Picture image={image} alt={segment.spokenText} />
        ) : (
          (missing ?? <span>{segment.displayText}</span>)
        )}
      </div>
      {number && <span className="rd-number">({number})</span>}
    </div>
  );
}

function EquationTex({ segment, index, isActive, player }: { segment: PaperSegment; index: number; isActive: boolean; player: PaperPlayer }) {
  const cue = useCue(segment.equationTerms, segment, index, player);
  const html = equationHtml(segment.latex ?? '', isActive ? segment.equationTerms?.[cue]?.latex : undefined);
  const ref = useRef<HTMLDivElement | null>(null);

  // A wide equation shrinks to fit a narrow screen, down to a size that can still be read
  useLayoutEffect(() => {
    const math = ref.current;
    if (!math) return;
    const fit = () => {
      math.style.fontSize = '';
      const ratio = math.clientWidth / math.scrollWidth;
      if (ratio < 1) math.style.fontSize = `${Math.max(MIN_EQUATION_SCALE, ratio * 0.98)}em`;
    };
    const resized = new ResizeObserver(fit);
    resized.observe(math);
    return () => resized.disconnect();
  }, []);

  return html ? (
    <div ref={ref} className="rd-tex">
      {isActive && <PanWithVoice target={ref} segment={segment} index={index} player={player} />}
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  ) : (
    <code>{segment.latex}</code>
  );
}

const MIN_EQUATION_SCALE = 0.7;

/** Slides an equation that is still too wide, so the part being said is on screen. */
function PanWithVoice({ target, segment, index, player }: { target: React.RefObject<HTMLDivElement | null>; segment: PaperSegment; index: number; player: PaperPlayer }) {
  const { segmentIndex, wordIndex } = useCurrentWord(player);
  const count = useMemo(() => spokenWords(segment.spokenText).length, [segment.spokenText]);
  const progress = segmentIndex === index ? Math.max(0, wordIndex) / Math.max(1, count - 1) : 0;
  useEffect(() => {
    const el = target.current;
    if (el) el.scrollTo({ left: progress * (el.scrollWidth - el.clientWidth), behavior: 'smooth' });
  }, [progress, target]);
  return null;
}

function Callout({ segment, index, player }: { segment: PaperSegment; index: number; player: PaperPlayer }) {
  const callout = segment.callouts?.[useCue(segment.callouts, segment, index, player)];
  if (!callout) return null;
  const [left, top, width, height] = callout.box.map((v) => `${v * 100}%`);
  return <span className="rd-callout" style={{ left, top, width, height }} />;
}

export function useCue(cues: { spokenCue?: string }[] | undefined, segment: PaperSegment, index: number, player: PaperPlayer): number {
  const { segmentIndex, wordIndex } = useCurrentWord(player);
  const spoken = useMemo(() => spokenWords(segment.spokenText), [segment.spokenText]);
  return segmentIndex === index ? activeCue(spoken, cues, wordIndex) : -1;
}

export function Zoom({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement | null>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} className="rd-zoom" onClose={onClose} aria-label={alt}>
      <button type="button" className="rd-zoom-close" onClick={() => ref.current?.close()} aria-label="Close">
        <X size={20} />
      </button>
      <div className="rd-zoom-scroll" onClick={(e) => e.target === e.currentTarget && ref.current?.close()}>
        <img src={src} alt={alt} />
      </div>
    </dialog>
  );
}
