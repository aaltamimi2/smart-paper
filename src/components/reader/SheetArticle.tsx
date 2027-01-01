import { memo, useContext, useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react';
import type { PaperDocument, PaperNote } from '../../types/paper';
import type { PageNote } from '../../lib/annotate/useAnnotations';
import type { ShownPlayer } from '../../lib/playback/PaperPlayer';
import type { AskedThread } from '../../lib/reader/asked';
import { captionText, figureName, type PlacedSegment, type ReaderBlock } from '../../lib/reader/document';
import { marksOf, notesByBlock, type Mark, type Marks } from '../../lib/reader/notes';
import { equationHtml, textHtml } from '../../lib/reader/render';
import { tokenizeDisplay } from '../../lib/reader/wordMap';
import { linkTokens } from '../../lib/references/linkHtml';
import { laneOf, type Ground } from '../../lib/sheets/ground';
import { placedHtml, roomAbove, textBox, type Measure } from '../../lib/sheets/html';
import type { Sheets } from '../../lib/sheets/openSheets';
import type { Box } from '../../lib/sheets/place';
import type { PaperPictures } from '../../lib/usePaperPictures';
import { PaperNotes, type NotesOnPage } from '../annotate/PaperNotes';
import { Callout, LinksContext, PlacedWords, Run, useCue, type PagePlacer, type RunProps } from './Run';
import { SheetInk } from './SheetInk';
import type { SheetView } from './SheetView';
import './sheets.css';

const pen = document.createElement('canvas').getContext('2d');
/** In the letters of `.pl-b` */
const measure: Measure = (text) => {
  if (!pen) return text.length / 2;
  pen.font = "100px 'Times New Roman', Times, serif";
  return pen.measureText(text).width / 100;
};

/** The same place as `boxStyle` gives, for React */
function place({ tops }: Ground, page: number, x: number, y: number, w?: number, h?: number): CSSProperties {
  const u = (n: number) => `calc(var(--u) * ${Math.round(n * 1e5) / 100})`;
  return {
    left: u(x),
    top: `calc(var(--u) * ${Math.round((tops[page] + y * 1000) * 100) / 100} + ${roomAbove(page)})`,
    ...(w !== undefined && { width: u(w) }),
    ...(h !== undefined && { height: u(h) }),
  };
}

/** Where the page has a block in other words or not at all, its place is below what comes before it. */
function lostPlace(ground: Ground, block: number): CSSProperties {
  const before = ground.fragments.filter((f) => f.block <= block).at(-1) ?? { page: 1, bottom: 0.05, x0: 0.1, x1: 0.9 };
  const [x0, x1] = laneOf(ground, before);
  return place(ground, before.page, x0, before.bottom + 0.005, x1 - x0);
}

interface SheetArticleProps extends Pick<RunProps, 'player' | 'onPlayFrom' | 'onMove' | 'onOpenNote'> {
  paper: PaperDocument;
  pictures: PaperPictures;
  sheets: Sheets;
  view: SheetView;
  /** How much larger or smaller than by themselves the pages are */
  zoom: number;
  onPinch?: (zoom: number) => void;
  isDark: boolean;
  /** The passage being read */
  segmentIndex: number;
  notes: PageNote[];
  /** Those that are shown elsewhere */
  inHand: PageNote[];
  lookedUp?: PaperNote | null;
  page: NotesOnPage;
  /** Notes stand beside the pages. Otherwise they are under the page that they are about. */
  hasMargin: boolean;
  /** What was asked about the paper, and how it is shown */
  threads: AskedThread[];
  cardsOf: (threads: AskedThread[]) => ReactNode;
  onZoom: (image: { src: string; alt: string }) => void;
  /** Stands after the last page */
  end: ReactNode;
}

/**
 * The paper as its PDF shows it. The pages are pictures, and under them lie the words in boxes of their own, which
 * carry everything that the text has: the voice's place, highlights, sources, and what can be selected.
 */
export const SheetArticle = memo(function SheetArticle(props: SheetArticleProps) {
  const { paper, pictures, sheets, view, zoom, onPinch, isDark, segmentIndex, notes, inHand, lookedUp, page, hasMargin, threads, cardsOf, end, ...shared } = props;
  const { blocks, heights } = sheets;
  const { ground } = view;
  const stack = useRef<HTMLDivElement | null>(null);
  const pinched = useRef(onPinch);
  pinched.current = onPinch;
  const firstZoom = useRef(zoom);
  // Before anything else measures the page
  useLayoutEffect(() => view.attach(stack.current!.closest<HTMLElement>('.rd-scroll')!, stack.current!, firstZoom.current, (now) => pinched.current?.(now)), [view]);
  useLayoutEffect(() => view.setZoom(zoom), [view, zoom]);
  const marks = useMemo(() => marksOf(lookedUp ? [...notes, lookedUp] : notes), [lookedUp, notes]);
  const written = useMemo(() => notes.filter((n) => (n.note || n.state !== 'saved') && !inHand.includes(n)), [inHand, notes]);
  const beside = useMemo(() => (hasMargin ? [...notesByBlock(written, blocks)] : []), [blocks, hasMargin, written]);

  const placer = useMemo((): PagePlacer => {
    const { tops } = ground;
    return {
      html: (index, tokens, words, marks) => {
        const placed = sheets.texts.get(index);
        return placed ? placedHtml(tokens, placed, tops, measure, words, marks) : null;
      },
      lostStyle: (index) => lostPlace(ground, blocks.findIndex((b) => b.kind !== 'unread' && (b.kind === 'paragraph' ? b.segments.some((s) => s.index === index) : b.placed.index === index))),
    };
  }, [blocks, ground, sheets]);

  /** The notes and questions of each page, for its foot */
  const foot = useMemo(() => {
    const pages = new Map<number, { notes: PageNote[]; threads: AskedThread[] }>();
    if (hasMargin) return pages;
    const on = (page = 1) => pages.get(page) ?? pages.set(page, { notes: [], threads: [] }).get(page)!;
    const pageOf = (key: number | string, word?: number) => ground.spotOf(key, word)?.page;
    const roots = new Map(written.map((n) => [n.id, n]));
    for (const thread of threads) on(pageOf(thread.topic.segmentIndex, thread.words?.to[1])).threads.push(thread);
    for (const note of written) {
      const { place } = roots.get(note.replyTo ?? '') ?? note;
      on(!place ? 1 : 'from' in place ? pageOf(place.to[0], place.to[1]) : pageOf(place.block)).notes.push(note);
    }
    return pages;
  }, [ground, hasMargin, threads, written]);

  const cover = useMemo(() => sheets.cover.map((it) => textBox(ground.tops, measure, { page: 1, ...it }, `${it.text} `, `${textHtml(it.text.replaceAll('$', '＄'))} `)).join(''), [ground, sheets]);

  // Only blocks with a highlight are given them, so the others aren't drawn again when one is added
  const marksIn = (b: ReaderBlock) => {
    if (!marks.size) return undefined;
    if (b.kind === 'paragraph') return b.segments.some((s) => marks.has(s.index)) ? marks : undefined;
    return marks.has(b.kind === 'unread' ? b.key : b.placed.index) ? marks : undefined;
  };
  const activeIn = (b: ReaderBlock) => (b.kind !== 'unread' && (b.kind === 'paragraph' ? b.segments.some((s) => s.index === segmentIndex) : b.placed.index === segmentIndex) ? segmentIndex : -1);

  return (
    <article className="rd-page pl-page">
      <div className="rd-margin" aria-hidden="true" />
      <div ref={stack} className="pl-stack" style={{ height: `calc(var(--u) * ${Math.round(ground.height)} + ${roomAbove(heights.length + 1)})` }}>
        {heights.map((h, i) => (
          <div key={i} className="pl-sheet" data-page={i + 1} style={place(ground, i + 1, 0, 0, 1, h)} />
        ))}
        <PlacedWords value={placer}>
          <div className="pl-cover" dangerouslySetInnerHTML={{ __html: cover }} />
          {blocks.map((b) => (
            <SheetBlock key={b.key} block={b} active={activeIn(b)} marks={marksIn(b)} picture={b.kind === 'figure' || b.kind === 'table' ? pictures.pictures[b.placed.segment.assetKey ?? '']?.dataUrl : undefined} {...{ sheets, ground, ...shared }} />
          ))}
        </PlacedWords>
        {heights.map((h, i) => (
          <SheetInk key={i} page={i + 1} style={place(ground, i + 1, 0, 0, 1, h)} {...{ sheets, view, isDark }} />
        ))}
        <Feet view={view} heights={heights} pages={foot}>
          {(here) => (
            <>
              {cardsOf(here.threads)}
              <PaperNotes notes={here.notes} page={page} />
            </>
          )}
        </Feet>
      </div>
      {beside.map(([key, here]) => (
        <div key={key} data-at={key} className="pl-beside">
          <PaperNotes notes={here} page={page} />
        </div>
      ))}
      {hasMargin && cardsOf(threads)}
      <div className="rd-end">{end}</div>
    </article>
  );
});

/** What stands under the pages. It pushes down those that follow. */
function Feet<T>({ view, heights, pages, children }: { view: SheetView; heights: number[]; pages: Map<number, T>; children: (here: T) => ReactNode }) {
  const root = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const feet = [...root.current!.children] as HTMLElement[];
    const measure = () => {
      const rooms = [0, 0];
      for (let page = 1; page <= heights.length; page++) {
        const foot = feet.find((f) => Number(f.dataset.page) === page);
        rooms.push(rooms[page] + (foot?.offsetHeight ?? 0));
      }
      view.setRooms(rooms);
    };
    measure();
    const resized = new ResizeObserver(measure);
    feet.forEach((f) => resized.observe(f));
    return () => resized.disconnect();
  }, [heights, pages, view]);
  return (
    <div ref={root}>
      {[...pages].sort(([a], [b]) => a - b).map(([page, here]) => (
        <div key={page} className="pl-foot" data-page={page} style={place(view.ground, page, 0, heights[page - 1], 1)}>
          <div>{children(here)}</div>
        </div>
      ))}
    </div>
  );
}

interface SheetBlockProps extends Pick<SheetArticleProps, 'player' | 'onPlayFrom' | 'onMove' | 'onOpenNote' | 'onZoom' | 'sheets'> {
  block: ReaderBlock;
  ground: Ground;
  /** The segment being read if it is in this block, else -1 */
  active: number;
  /** Of a figure, to see it on the whole screen */
  picture?: string;
  /** Given only when the block has a highlight */
  marks?: Marks;
}

/** Only the blocks the voice enters or leaves are drawn again. */
const SheetBlock = memo(function SheetBlock({ block, ground, sheets, active, picture, marks, player, onPlayFrom, onMove, onOpenNote, onZoom }: SheetBlockProps) {
  const run = (placed: PlacedSegment, text: string) => (
    <Run key={placed.segment.id} text={text} placed={placed} isActive={active === placed.index} marks={marks?.get(placed.index)} {...{ player, onPlayFrom, onMove, onOpenNote }} />
  );
  if (block.kind === 'paragraph') return <p data-block={block.key}>{block.segments.map((s) => run(s, s.segment.displayText))}</p>;
  if (block.kind === 'unread') return <Unread block={block} ground={ground} sheets={sheets} mark={marks?.get(block.key)?.at(-1)} onOpenNote={onOpenNote} />;
  const { segment, index } = block.placed;
  if (block.kind === 'heading') {
    const Tag = block.isTitle ? 'h1' : (['h2', 'h3', 'h4'] as const)[block.level - 1];
    return (
      <Tag data-segment={index} data-block={block.key}>
        {run(block.placed, segment.displayText)}
      </Tag>
    );
  }
  const box = sheets.boxes.get(index);
  if (block.kind === 'equation') return <SheetEquation blockKey={block.key} placed={block.placed} isActive={active === index} mark={marks?.get(index)?.at(-1)} {...{ box, ground, player, onPlayFrom, onMove, onOpenNote }} />;

  const label = figureName(segment);
  const parts = ground.fragments.filter((f) => f.page === (box?.page ?? f.page) && sheets.blocks[f.block] === block);
  const whole = parts.length && { page: parts[0].page, x0: Math.min(...parts.map((f) => f.x0)), x1: Math.max(...parts.map((f) => f.x1)), top: Math.min(...parts.map((f) => f.top)), bottom: Math.max(...parts.map((f) => f.bottom)) };
  return (
    <figure className={active === index ? 'is-active' : undefined} data-segment={index} data-block={block.key}>
      {whole && <i className="pl-box pl-ring" style={place(ground, whole.page, whole.x0, whole.top, whole.x1 - whole.x0, whole.bottom - whole.top)} />}
      {box && (
        <button type="button" className="pl-picture" style={place(ground, box.page, box.x, box.y, box.w, box.h)} disabled={!picture} onClick={() => picture && onZoom({ src: picture, alt: label })} aria-label={`Enlarge ${label}`}>
          {active === index && <Callout segment={segment} index={index} player={player} />}
        </button>
      )}
      <figcaption>{run(block.placed, captionText(segment))}</figcaption>
    </figure>
  );
});

/** References, footnotes and other parts that aren't read aloud */
function Unread({ block, ground, sheets, mark, onOpenNote }: { block: Extract<ReaderBlock, { kind: 'unread' }>; ground: Ground; sheets: Sheets; mark?: Mark; onOpenNote?: (id: string) => void }) {
  const links = useContext(LinksContext);
  const { kind, text } = block.block;
  const html = useMemo(() => {
    const placed = sheets.texts.get(block.key);
    if (!placed) return textHtml(text);
    const linked = linkTokens(text, tokenizeDisplay(text), links && (kind === 'prose' || kind === 'footnote') ? links.spansIn(text) : []);
    return linked.finish(placedHtml(linked.tokens, placed, ground.tops, measure, false));
  }, [block.key, ground, kind, links, sheets, text]);
  const isLost = !sheets.texts.has(block.key);
  const entry = kind === 'reference' ? links?.references.find((r) => r.block === block.key || r.more?.includes(block.key))?.index : undefined;
  return (
    <p
      className={`${isLost ? 'pl-lost' : 'pl-unread'}${mark ? ' rd-mark' : ''}`}
      style={isLost ? lostPlace(ground, sheets.blocks.indexOf(block)) : undefined}
      data-block={block.key}
      data-note={mark?.id}
      data-lab={mark?.lab}
      data-entry={entry}
      onClick={mark ? () => window.getSelection()?.isCollapsed !== false && onOpenNote?.(mark.id) : undefined}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

interface SheetEquationProps extends Pick<RunProps, 'onPlayFrom' | 'onMove' | 'onOpenNote'> {
  blockKey: string;
  placed: PlacedSegment;
  ground: Ground;
  box?: Box;
  isActive: boolean;
  player: ShownPlayer;
  mark?: Mark;
}

function SheetEquation({ blockKey, placed: { segment, index }, ground, box, isActive, player, mark, onPlayFrom, onMove, onOpenNote }: SheetEquationProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const placer = useContext(PlacedWords);
  const tex = segment.latex ?? '';
  useLayoutEffect(() => {
    if (isActive && ref.current) onMove(ref.current);
  }, [isActive, onMove]);
  const onClick = () => {
    if (window.getSelection()?.isCollapsed === false) return;
    if (mark && onOpenNote) onOpenNote(mark.id);
    else onPlayFrom(index, 0, Infinity);
  };
  const data = { 'data-segment': index, 'data-block': blockKey, 'data-note': mark?.id, 'data-lab': mark?.lab };
  if (!box) {
    return (
      <div ref={ref} className={`pl-lost${isActive ? ' is-read' : ''}`} style={placer?.lostStyle(index)} onClick={onClick} {...data}>
        <span dangerouslySetInnerHTML={{ __html: equationHtml(tex) ?? textHtml(segment.displayText) }} />
      </div>
    );
  }
  return (
    <>
      <div ref={ref} className={`pl-equation pl-box${isActive ? ' is-active' : ''}${mark ? ' rd-mark' : ''}`} style={place(ground, box.page, box.x, box.y, box.w, box.h)} onClick={onClick} {...data}>
        <i data-tex={tex ? `$$${tex}$$` : segment.displayText}>{tex || segment.displayText}</i>
      </div>
      {isActive && tex && segment.equationTerms?.length ? <Term {...{ segment, index, player }} style={place(ground, box.page, box.x, box.y + box.h)} /> : null}
    </>
  );
}

/** The part of an equation that is being said, set below it. The picture of the page can't be coloured there. */
function Term({ segment, index, player, style }: { segment: PlacedSegment['segment']; index: number; player: ShownPlayer; style: CSSProperties }) {
  const latex = segment.equationTerms?.[useCue(segment.equationTerms, segment, index, player)]?.latex;
  const html = latex && equationHtml(latex, latex);
  return html ? <span className="pl-term rd-math" style={style} aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} /> : null;
}
