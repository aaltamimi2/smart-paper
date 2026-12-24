import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ZoomIn } from 'lucide-react';
import type { PaperDocument, PaperSegment } from '../../types/paper';
import { captionText, type PlacedSegment } from '../../lib/reader/document';
import { textHtml } from '../../lib/reader/render';
import { mapSpokenToDisplay, spokenWords, tokenizeDisplay } from '../../lib/reader/wordMap';
import { figuresBeside, figureScenes } from '../../lib/video/figures';
import { subtitleLines } from '../../lib/video/subtitles';
import { formatListenTime } from '../../lib/paperView';
import type { PageNote } from '../../lib/annotate/useAnnotations';
import type { PaperPictures } from '../../lib/usePaperPictures';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { useCurrentWord, usePlaybackPosition } from '../../lib/playback/usePaperPlayer';
import type { NotesOnPage } from '../annotate/PaperNotes';
import { PaperArticle, useCue, Zoom } from '../reader/ReaderView';
import type { ReaderLook } from '../reader/ReaderToolbar';
import { useFollowScroll, type OnAway } from '../reader/useFollowScroll';
import { FigureScene } from './FigureScene';
import { createGlide } from './glide';
import { TheaterControls, type TheaterExtra } from './TheaterControls';
import { useControls } from './useControls';
import './video.css';

interface VideoViewProps {
  paper: PaperDocument;
  pictures: PaperPictures;
  player: PaperPlayer;
  look: ReaderLook;
  subtitles: boolean;
  /** The reader's notes, and what can be done with them. The downloaded film has none. */
  notes?: PageNote[];
  page?: NotesOnPage;
  /** Whether the contents are open, which may cover the lower half */
  panelOpen?: boolean;
  /** Full screen: the page lies on a dark stage, and figures take its place while the text is about them */
  onStage?: boolean;
  /** A phone in full screen, with controls of its own instead of the play bar */
  isTheater?: boolean;
  extras?: (TheaterExtra | undefined)[];
  onAway?: OnAway;
}

/**
 * The paper as a film: the whole text glides past with the sentence being read lit, and a figure the
 * text talks about comes up beside it.
 */
export function VideoView({ paper, pictures, player, look, subtitles, notes, page, panelOpen = false, onStage = false, isTheater = false, extras, onAway }: VideoViewProps) {
  const { segmentIndex, wordIndex } = useCurrentWord(player);
  const isPlaying = usePlaying(player);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [camera] = useState(createGlide);
  const [zoomed, setZoomed] = useState<{ src: string; alt: string } | null>(null);
  const { away, returnToVoice, voiceJumped, resume, follow } = useFollowScroll(scrollRef, player, { camera, onAway });
  const { markerRef, mark } = useMarker(scrollRef);
  useControls(rootRef, player);

  const onMove = useCallback(
    (spoken: HTMLElement, block?: HTMLElement | null) => {
      follow(spoken, block);
      mark(spoken);
    },
    [follow, mark]
  );
  const playFrom = useCallback(
    (index: number, word: number, end: number) => {
      // Must stay inside the tap: phones only let sound start from one
      player.playFrom(index, word, end);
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

  // The figure beside the text, unless it can be seen in the text itself
  const beside = useMemo(() => figuresBeside(paper), [paper]);
  const [figure, setFigure] = useState<PlacedSegment>();
  useLayoutEffect(() => {
    const next = beside[segmentIndex];
    setFigure((now) => (next && !onStage && (now?.index === next.index || !isInView(scrollRef.current, next.index)) ? next : undefined));
  }, [beside, onStage, segmentIndex]);

  // On the stage the figure comes instead of the text, until the reader wants to see the text
  const scenes = useMemo(() => (onStage ? figureScenes(paper) : []), [onStage, paper]);
  const scene = scenes[segmentIndex]?.find(({ from, to }) => Math.max(0, wordIndex) >= from && Math.max(0, wordIndex) < to);
  const sceneId = scene && `${segmentIndex}:${scene.from}`;
  const [leftScene, setLeftScene] = useState<string>();
  const staged = scene && sceneId !== leftScene && !away && pictures.pictures[scene.figure.segment.assetKey!] ? scene.figure : undefined;

  // On a phone the figure takes the upper part of the screen, and the contents the lower half
  useEffect(() => {
    if (!away && !player.getSnapshot().page) returnToVoice();
    // Only when one of them comes or goes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(figure), panelOpen]);

  const write = page?.write;
  const openNote = useCallback(
    (id: string) => {
      const note = notes?.find((n) => n.id === id);
      if (note) write?.(note);
    },
    [notes, write]
  );

  const segment = paper.segments[segmentIndex];
  return (
    <div
      ref={rootRef}
      className={`vd${figure ? ' has-figure' : ''}${onStage ? ' on-stage' : ''}${staged ? ' shows-figure' : ''}${away || !isPlaying ? ' is-browsing' : ''}`}
      data-theme={look.theme}
      style={{ '--rd-size': `${look.size}px` } as React.CSSProperties}
    >
      <div className="vd-scroll" ref={scrollRef} tabIndex={0} aria-label={`Full text of ${paper.title}`}>
        <div className="vd-column">
          <span ref={markerRef} className="vd-marker" aria-hidden="true" />
          <PaperArticle {...{ paper, pictures, player, segmentIndex }} onPlayFrom={playFrom} onZoom={setZoomed} onMove={onMove} notes={notes} page={page} onOpenNote={openNote} />
        </div>
      </div>

      {isTheater && <div className="vd-catch" onClick={passOn} />}

      <FigureBeside figure={figure} pictures={pictures} onZoom={setZoomed} />
      {onStage && <FigureScene figure={staged} pictures={pictures} onZoom={setZoomed} onLeave={() => setLeftScene(sceneId)} />}
      {(subtitles || staged) && segment && <Subtitles key={segment.id} segment={segment} index={segmentIndex} player={player} range={staged && scene} />}
      <Whereabouts paper={paper} player={player} />

      {isTheater && <TheaterControls {...{ player, paper, away, extras }} onReturn={returnToVoice} />}
      {away && !isTheater && (
        <button type="button" className="rd-return" onClick={returnToVoice}>
          {away === 'below' ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
          Back to the voice
        </button>
      )}
      {zoomed && <Zoom {...zoomed} onClose={() => setZoomed(null)} />}
    </div>
  );
}

/** A tap on the layer that catches swipes is meant for what lies under it. */
function passOn({ currentTarget: layer, clientX, clientY }: React.MouseEvent<HTMLElement>) {
  const under = document.elementsFromPoint(clientX, clientY).find((el) => el !== layer);
  under?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX, clientY }));
}

function usePlaying(player: PaperPlayer): boolean {
  const [isPlaying, setPlaying] = useState(player.getSnapshot().isPlaying);
  useEffect(() => {
    const read = () => setPlaying(player.getSnapshot().isPlaying);
    read();
    return player.subscribe(read);
  }, [player]);
  return isPlaying;
}

/** Whether most of a figure's picture is on screen where it stands in the text. */
function isInView(box: HTMLElement | null, index: number): boolean {
  const picture = box?.querySelector(`figure[data-segment="${index}"] .rd-image`)?.getBoundingClientRect();
  if (!box || !picture?.height) return false;
  const view = box.getBoundingClientRect();
  const shown = Math.min(picture.bottom, view.bottom) - Math.max(picture.top, view.top);
  return shown / picture.height > 0.7;
}

/** One mark that slides from word to word, in place of a highlight that jumps. */
function useMarker(scroller: React.RefObject<HTMLElement | null>) {
  const markerRef = useRef<HTMLSpanElement | null>(null);
  const word = useRef<HTMLElement | null>(null);
  const line = useRef(NaN);

  const place = useCallback((slide: boolean) => {
    const marker = markerRef.current;
    if (!marker) return;
    const target = word.current?.isConnected ? word.current : null;
    marker.classList.toggle('is-on', Boolean(target));
    if (!target) {
      line.current = NaN;
      return;
    }
    const from = marker.offsetParent!.getBoundingClientRect();
    // A word broken over two lines is marked where it starts
    const box = target.getClientRects()[0] ?? target.getBoundingClientRect();
    const middle = box.top - from.top + box.height / 2;
    const sameLine = Math.abs(middle - line.current) < box.height * 0.6;
    marker.classList.toggle('is-sliding', slide && sameLine);
    line.current = middle;
    marker.style.width = `${box.width}px`;
    marker.style.height = `${box.height}px`;
    marker.style.transform = `translate(${box.left - from.left}px, ${box.top - from.top}px)`;
  }, []);

  const mark = useCallback(
    (spoken: HTMLElement) => {
      word.current = spoken.dataset.w === undefined ? null : spoken;
      place(true);
    },
    [place]
  );

  useEffect(() => {
    const column = scroller.current?.firstElementChild;
    if (!column) return;
    const resized = new ResizeObserver(() => place(false));
    resized.observe(column);
    return () => resized.disconnect();
  }, [place, scroller]);

  return { markerRef, mark };
}

function FigureBeside({ figure, pictures, onZoom }: { figure?: PlacedSegment; pictures: PaperPictures; onZoom: (image: { src: string; alt: string }) => void }) {
  // The last figure stays drawn while its place fades away
  const last = useRef(figure);
  if (figure) last.current = figure;
  const segment = last.current?.segment;
  const image = segment?.assetKey ? pictures.pictures[segment.assetKey] : undefined;
  if (!segment || !image) return null;
  const label = segment.figureLabel || (segment.type === 'table' ? 'Table' : 'Figure');
  return (
    <aside className="vd-beside" inert={!figure} aria-label={label}>
      <figure key={segment.id}>
        <button type="button" onClick={() => onZoom({ src: image.dataUrl, alt: label })} aria-label={`Enlarge ${label}`}>
          <img src={image.dataUrl} alt={label} width={image.width || undefined} height={image.height || undefined} />
          <ZoomIn size={16} aria-hidden="true" />
        </button>
        <figcaption dangerouslySetInnerHTML={{ __html: textHtml(captionText(segment)) }} />
      </figure>
    </aside>
  );
}

/** What the voice says when it isn't printed on the page, such as an equation in words, and all it says in a `range` of words. */
function Subtitles({ segment, index, player, range }: { segment: PaperSegment; index: number; player: PaperPlayer; range?: { from: number; to: number } }) {
  const { segmentIndex, wordIndex } = useCurrentWord(player);
  const words = useMemo(() => spokenWords(segment.spokenText), [segment.spokenText]);
  const cue = useCue(segment.equationTerms, segment, index, player);
  const isNeeded = useMemo(() => {
    if (segment.type === 'equation') return true;
    if (segment.type !== 'figure' && segment.type !== 'table') return false;
    return !mapSpokenToDisplay(words, tokenizeDisplay(captionText(segment))).isReading;
  }, [segment, words]);
  const [most] = useState(() => (window.matchMedia('(max-width: 720px), (max-height: 500px)').matches ? 9 : 14));
  const { from = 0, to = Infinity } = range ?? {};
  const lines = useMemo(() => subtitleLines(words.slice(from, to), most).map(([a, b]): [number, number] => [a + from, b + from]), [from, most, to, words]);
  if ((!isNeeded && !range) || segmentIndex !== index) return null;
  const line = lines.find(([, to]) => wordIndex < to) ?? lines[lines.length - 1];
  if (!line) return null;
  return (
    <div className="vd-subtitles" aria-hidden="true">
      {segment.equationTerms?.[cue] && <strong>{segment.equationTerms[cue].label}</strong>}
      <p key={line[0]}>
        {words.slice(...line).map((word, i) => (
          <span key={i} className={line[0] + i <= wordIndex ? 'is-said' : undefined}>
            {word}{' '}
          </span>
        ))}
      </p>
    </div>
  );
}

/** The section and the time left, shown while the controls are hidden. */
function Whereabouts({ paper, player }: { paper: PaperDocument; player: PaperPlayer }) {
  const { segmentIndex } = usePlaybackPosition(player);
  const { currentMs, totalMs } = player.getTimeline();
  return (
    <div className="vd-where" aria-hidden="true">
      <span>{paper.segments[segmentIndex]?.chapterTitle}</span>
      <span>{formatListenTime((totalMs - currentMs) / player.rate)} left</span>
      <i style={{ transform: `scaleX(${totalMs ? currentMs / totalMs : 0})` }} />
    </div>
  );
}
