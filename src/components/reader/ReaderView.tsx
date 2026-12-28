import { createContext, Fragment, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Undo2, X } from 'lucide-react';
import type { Exchange, PaperAssetRecord, PaperDocument, PaperNote, PaperSegment } from '../../types/paper';
import { buildReaderBlocks, captionText, equationNumber, figureName, type PlacedSegment, type ReaderBlock } from '../../lib/reader/document';
import { marksOf, notesByBlock, type Mark, type Marks } from '../../lib/reader/notes';
import { equationHtml, sentencesHtml, textHtml } from '../../lib/reader/render';
import type { PaperLinks } from '../../lib/references/cited';
import { linkText, linkTokens } from '../../lib/references/linkHtml';
import { activeCue, mapSpokenToDisplay, spokenWords, tokenizeDisplay, type DisplayToken } from '../../lib/reader/wordMap';
import type { Annotations, PageNote } from '../../lib/annotate/useAnnotations';
import { threadsAsked, type AskedThread } from '../../lib/reader/asked';
import type { ChatDoor } from '../../lib/useChatDoor';
import type { NoteDraft } from '../../lib/useNotebook';
import type { PaperPictures } from '../../lib/usePaperPictures';
import type { ShownPlayer } from '../../lib/playback/PaperPlayer';
import { useCurrentPassage, useCurrentWord, useIsPlaying, useWordIn } from '../../lib/playback/usePaperPlayer';
import { AskedCards } from '../annotate/AskedCards';
import { MarginPen } from '../annotate/MarginPen';
import { isInSight } from '../annotate/NoteStrip';
import { PaperNotes, type NotesOnPage } from '../annotate/PaperNotes';
import { useNoteLayout } from '../annotate/useNoteLayout';
import { CitedCard } from '../references/CitedCard';
import type { ReferencesHome } from '../references/SourceDetails';
import { useCited } from '../references/useCited';
import { StarsInText } from '../references/Stars';
import { FinishButton } from '../site/FinishButton';
import { ReturnButton } from './ReturnButton';
import { SelectionBar } from './SelectionBar';
import { EQUATIONS_FITTED, useDrawnBlocks, type DrawnIn } from './useDrawnBlocks';
import { useFollowScroll } from './useFollowScroll';
import { useMargin } from './useMargin';
import { useAskedLines, useChatInSight, useMarginChat } from './useMarginChat';
import { Zoom } from './Zoom';
import type { ReaderLook } from './ReaderToolbar';
import '../../lib/reader/copyFormulas';
import 'katex/dist/katex.min.css';
import './reader.css';
import '../annotate/notes.css';
import './margin.css';

interface ReaderViewProps {
  paper: PaperDocument;
  pictures: PaperPictures;
  player: ShownPlayer;
  look: ReaderLook;
  annotations: Annotations;
  /** The margin for notes is there from the start, as a new paper takes notes only once the library has it. Else every line would move then. */
  keepsMargin: boolean;
  page: NotesOnPage;
  /** A passage to show without moving the voice. A new object shows it again. With `ref`, where it names that source. */
  visit: { at: string; ref?: number } | null;
  /** Set while the visit is only to look something up, from the film: the words to mark. The page keeps no trace of it. */
  lookedUp?: PaperNote | null;
  chat: ChatDoor;
  /** Typed questions and what was said in calls */
  conversation: Exchange[];
  /** Opens the chat about words of the paper */
  onAsk: (about: NoteDraft) => void;
  /** The works that the paper cites, and what can be done with them */
  sources: ReferencesHome;
  /** The words of an AI lab's note were tapped, and the note can't be read where the page is now */
  onLabNote: (id: string) => void;
}

/** Marks the words that were looked up, in place of a note's id */
export const LOOKED_UP = 'film-source';
const NOTE = 'note:';
/** A place to visit: a note's own card, which stands below its paragraph where there is no margin */
export const noteLink = (id: string) => NOTE + id;

/** The whole paper as one page. The part being read is highlighted where it stands. */
export function ReaderView({ paper, pictures, player, look, annotations, keepsMargin, page: notesPage, visit, lookedUp = null, chat, conversation, onAsk, sources, onLabNote }: ReaderViewProps) {
  const segmentIndex = useCurrentPassage(player);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [zoomed, setZoomed] = useState<{ src: string; alt: string } | null>(null);
  const { away, returnToVoice, playFrom, follow, visit: goTo, detour, hold, makeRoom } = useFollowScroll(scrollRef, player, segmentIndex, { isVisit: lookedUp !== null });

  /** Leads back to where the reader was before they looked at a figure or a source elsewhere in the paper */
  const [wayBack, setWayBack] = useState<{ go: () => void } | null>(null);
  const showAside = useCallback(
    (target: HTMLElement) => {
      const back = detour(target);
      // Of several steps away, the first knows where the reader was
      setWayBack((now) => now ?? { go: back });
      pointOut(target);
    },
    [detour]
  );

  useEffect(() => {
    const box = scrollRef.current;
    if (!visit || !box) return;
    const at = CSS.escape(visit.at);
    const passage = visit.at.startsWith(NOTE)
      ? box.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(visit.at.slice(NOTE.length))}"]`)
      : box.querySelector<HTMLElement>(/^\d+$/.test(visit.at) ? `[data-segment="${at}"]` : `[data-block="${at}"]`);
    const words = box.querySelector<HTMLElement>(`[data-note="${LOOKED_UP}"]`);
    // A figure is shown with its picture, and a long paragraph at the words themselves
    const target = words?.closest<HTMLElement>('figure') ?? words ?? passage;
    if (!target) return;
    if (visit.ref !== undefined) return showAside(target.querySelector<HTMLElement>(`[data-refs~="${visit.ref}"]`) ?? target);
    goTo(target);
    // The words have a colour of their own
    if (!words) pointOut(target);
  }, [goTo, showAside, visit]);

  const { enabled: canNote, notes, write } = annotations;
  const [chosen, setChosen] = useState<string | null>(null);
  const leaveChosen = useCallback(() => setChosen(null), []);
  const latestNotes = useRef(notes);
  latestNotes.current = notes;

  const { hasMargin, fitsChat } = useMargin(scrollRef);
  /** The note whose words were tapped, open at its own line in the margin */
  const [shownNote, setShownNote] = useState<{ id: string } | null>(null);
  const page = useMemo(() => (shownNote ? { ...notesPage, opened: shownNote } : notesPage), [notesPage, shownNote]);
  useEffect(() => setShownNote(null), [notesPage.opened]);
  useEffect(() => {
    const card = shownNote && document.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(shownNote.id)}"]`);
    if (card) pointOut(card);
  }, [shownNote]);

  /**
   * A tap on a highlight: its words open for a change, and one without words offers what can be done with it.
   * What an AI lab wrote is shown.
   */
  const openNote = useCallback(
    (id: string) => {
      const note = latestNotes.current.find((n) => n.id === id);
      if (note?.lab) {
        const card = readableCard(id);
        if (card) pointOut(card);
        else if (hasMargin) setShownNote({ id });
        else onLabNote(id);
      } else if (note?.note) write(note);
      else if (note) setChosen(id);
    },
    [hasMargin, onLabNote, write]
  );

  // In the margin beside their words, or like notes under the paragraph where there is none
  const threads = useMemo(() => (canNote ? threadsAsked(conversation, paper.segments) : []), [canNote, conversation, paper.segments]);
  const lineOf = useAskedLines(threads, paper.segments);
  useNoteLayout(scrollRef, notes, { lineOf, hasMargin, shown: shownNote?.id });
  const [marginPlace, setMarginPlace] = useState<HTMLDivElement | null>(null);
  const [textPlace, setTextPlace] = useState<HTMLDivElement | null>(null);
  const { setPlace, close: closeChat } = chat;
  useLayoutEffect(() => setPlace(canNote, fitsChat ? marginPlace : textPlace), [canNote, fitsChat, marginPlace, setPlace, textPlace]);
  const wasOnPage = useRef(false);
  wasOnPage.current = chat.isOnPage;
  // It is a part of this page, so it doesn't go on in the play bar when the page is left for the video
  useEffect(
    () => () => {
      setPlace(false, null);
      if (wasOnPage.current) closeChat();
    },
    [closeChat, setPlace]
  );
  useMarginChat(scrollRef, paper.segments, chat, fitsChat, segmentIndex);
  const openTopic = chat.isOpen ? chat.topic : null;
  const isInText = canNote && !fitsChat;
  const chatInText = isInText && chat.isOpen ? chat.place : null;
  useLayoutEffect(() => (chatInText ? makeRoom(chatInText) : undefined), [chatInText, makeRoom]);
  useChatInSight(scrollRef, chat, isInText);
  // It stands in the text, so the page can't go on with the voice while it is open
  const holdsPage = isInText && Boolean(openTopic);
  useLayoutEffect(() => (holdsPage ? hold() : undefined), [hold, holdsPage]);

  const { cited, close: closeCited, choose } = useCited(scrollRef, !lookedUp);
  // Over the page, the line it is about has to stay in sight
  const coversPage = cited !== null && !fitsChat;
  useLayoutEffect(() => (coversPage ? hold() : undefined), [coversPage, hold]);
  const showFloat = (index: number) => {
    const figure = scrollRef.current?.querySelector<HTMLElement>(`[data-segment="${index}"]`);
    closeCited();
    // Once the card lets go of the page, so that the way back knows whether it followed the voice
    if (figure) requestAnimationFrame(() => showAside(figure));
  };
  const isPlaying = useIsPlaying(player);
  // Whoever goes on listening has arrived somewhere
  useEffect(() => {
    if (isPlaying && !away) setWayBack(null);
  }, [away, isPlaying]);

  useLinkedMarks(scrollRef);
  const drawnIn = useMemo(() => ({ scroller: scrollRef, textSize: look.size }), [look.size]);

  // The page doesn't run off with the voice while someone writes on it
  const isWriting = notes.some((n) => n.state === 'writing');
  useLayoutEffect(() => (isWriting ? hold() : undefined), [hold, isWriting]);
  // One thing at a time
  const isNoting = isWriting || notes.some((n) => n.state === 'listening');
  useLayoutEffect(() => {
    if (isNoting && wasOnPage.current) closeChat();
  }, [closeChat, isNoting]);

  const cardsOf = (threads: AskedThread[]) => <AskedCards threads={threads} open={openTopic} figureAt={page.figureAt} onOpen={chat.openAt} onOpenSource={page.onOpenSource} />;
  const under = (block: ReaderBlock) => {
    const here = hasMargin ? [] : threads.filter((t) => holds(block, t.topic.segmentIndex));
    const hasChat = isInText && openTopic && holds(block, openTopic.segmentIndex);
    if (!here.length && !hasChat) return null;
    return (
      <div className="rd-notes">
        {hasChat && <div ref={setTextPlace} className="rd-chat is-under" />}
        {cardsOf(here)}
      </div>
    );
  };

  const citedCard = cited && (
    <CitedCard
      {...{ paper, cited }}
      home={sources}
      isInMargin={fitsChat}
      pictureOf={(s) => (s.assetKey ? pictures.pictures[s.assetKey] : undefined)}
      onZoom={setZoomed}
      onChoose={choose}
      onShow={showFloat}
      onClose={closeCited}
    />
  );

  return (
    <div className="rd-frame" data-theme={look.theme} style={{ '--rd-size': `${look.size}px` } as React.CSSProperties}>
      <StarsInText references={sources.references} />
      <div className={`rd-scroll${canNote || keepsMargin ? ' can-note' : ''}`} ref={scrollRef} tabIndex={0} aria-label={`Full text of ${paper.title}`}>
        <div className="rd-chat-rail">
          <div ref={setMarginPlace} className="rd-chat" />
          {cited && fitsChat && <div className="rd-chat rf-rail">{citedCard}</div>}
        </div>
        <LinksContext value={sources.references.links}>
          <PaperArticle {...{ paper, pictures, player, segmentIndex }} onPlayFrom={playFrom} onZoom={setZoomed} onMove={follow} notes={notes} lookedUp={lookedUp} page={page} onOpenNote={openNote} under={under} end={<FinishButton paper={paper} />} drawnIn={drawnIn} goesTo={visit?.at}>
            {hasMargin && cardsOf(threads)}
          </PaperArticle>
        </LinksContext>
        {canNote && <MarginPen scroller={scrollRef} paper={paper} onWrite={write} />}
      </div>

      {/* An open chat stands under its paragraph where there is no margin, and has its field there */}
      {away && !lookedUp && !wayBack && !coversPage && (fitsChat || !chat.isOpen) && <ReturnButton away={away} onClick={returnToVoice} />}
      {wayBack && !coversPage && (
        <div className="fv-back-bar rf-back">
          <button
            type="button"
            onClick={() => {
              setWayBack(null);
              wayBack.go();
            }}
          >
            <Undo2 size={17} />
            Back to where you were
          </button>
          <button type="button" onClick={() => setWayBack(null)} aria-label="Stay here">
            <X size={18} />
          </button>
        </div>
      )}
      {coversPage && citedCard}
      {canNote && (
        <SelectionBar page={scrollRef} paper={paper} annotations={annotations} chosen={notes.find((n) => n.id === chosen)} onAsk={onAsk} onLeave={leaveChosen} />
      )}
      {zoomed && <Zoom {...zoomed} onClose={() => setZoomed(null)} />}
    </div>
  );
}

/** Draws the eye to something on the page, with a tint that fades */
function pointOut(el: HTMLElement) {
  // The tint reaches a little past the lines, where a closed-off paragraph shows nothing
  const paragraph = el.closest('.rd-p');
  paragraph?.classList.add('is-open');
  const tint = 'color-mix(in srgb, var(--accent) 22%, transparent)';
  // Around the lines of a run of words, it would lie over the lines beside them
  const reach = getComputedStyle(el).display === 'inline' ? '0' : '0.4em';
  const from = { backgroundColor: tint, boxShadow: `0 0 0 ${reach} ${tint}`, borderRadius: '4px' };
  el.animate([from, { ...from, offset: 0.35 }, { borderRadius: '4px' }], { duration: 2400, easing: 'ease-in' }).onfinish = () => paragraph?.classList.remove('is-open');
}

/** A note's card, if it is on the screen with all its words */
function readableCard(id: string): HTMLElement | null {
  const card = document.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(id)}"]`);
  const words = card?.querySelector('.rd-note-words');
  return card && words && words.scrollHeight <= words.clientHeight + 2 && isInSight(id) ? card : null;
}

const NO_NOTES: PageNote[] = [];

interface PaperArticleProps extends Pick<BlockProps, 'player' | 'onPlayFrom' | 'onZoom' | 'onMove'> {
  paper: PaperDocument;
  pictures: PaperPictures;
  /** The passage being read */
  segmentIndex: number;
  notes?: PageNote[];
  lookedUp?: PaperNote | null;
  page?: NotesOnPage;
  onOpenNote?: (id: string) => void;
  /** Stands below a block, before its notes */
  under?: (block: ReaderBlock) => ReactNode;
  /** Stands below the last part that is read aloud, above the references */
  end?: ReactNode;
  /** Stands in the margin */
  children?: ReactNode;
  /** Given where the paper may be drawn in steps. Otherwise all of it is drawn at once. */
  drawnIn?: DrawnIn;
  /** The passage, block or note that the page is about to show */
  goesTo?: string;
}

/** The paper's title, text, equations and figures in order, with the passage being read marked. */
export const PaperArticle = memo(function PaperArticle({ paper, pictures, segmentIndex, notes = NO_NOTES, lookedUp, page, under, end, children, drawnIn, goesTo, ...shared }: PaperArticleProps) {
  const blocks = useMemo(() => buildReaderBlocks(paper), [paper]);
  const marks = useMemo(() => marksOf(lookedUp ? [...notes, lookedUp] : notes), [lookedUp, notes]);
  const written = useMemo(() => notesByBlock(notes.filter((n) => n.note || n.state !== 'saved'), blocks), [blocks, notes]);
  const blockOf = (at: string) => {
    if (at.startsWith(NOTE)) return [...written].find(([, here]) => here.some((n) => n.id === at.slice(NOTE.length)))?.[0];
    return /^\d+$/.test(at) ? blocks.find((b) => holds(b, Number(at)))?.key : at;
  };
  const waits = useDrawnBlocks(blocks, paper.id, shared.player, [blockOf(String(segmentIndex)), goesTo && blockOf(goesTo)], drawnIn);
  const lastRead = end ? blocks.filter((b) => b.kind !== 'unread').at(-1)?.key : undefined;
  const title = blocks.find((b) => b.kind === 'heading' && b.isTitle);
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

  // Only blocks with a highlight are given them, so the others aren't drawn again when one is added
  const marksIn = (b: ReaderBlock) => {
    if (!marks.size) return undefined;
    if (b.kind === 'paragraph') return b.segments.some((s) => marks.has(s.index)) ? marks : undefined;
    return marks.has(b.kind === 'unread' ? b.key : b.placed.index) ? marks : undefined;
  };

  return (
    <article className="rd-page">
      {page && <div className="rd-margin" aria-hidden="true" />}
      <header className="rd-front">
        {title ? <Block block={title} active={holds(title, segmentIndex) ? segmentIndex : -1} marks={marksIn(title)} {...shared} /> : <h1 className="rd-title">{paper.title}</h1>}
        {paper.authors && <p className="rd-authors">{paper.authors}</p>}
        {paper.venue && <p className="rd-venue">{paper.venue}</p>}
      </header>
      {title && under?.(title)}
      {title && <PaperNotes notes={written.get(title.key)} page={page} />}
      <PaperNotes notes={written.get('')} page={page} />
      {!readsAbstract && paper.abstract && (
        <>
          <h2 className="rd-h rd-abstract-title">Abstract</h2>
          <p className="rd-p rd-abstract" dangerouslySetInnerHTML={{ __html: textHtml(paper.abstract) }} />
        </>
      )}
      {blocks.map((b) =>
        b === title ? null : (
          <Fragment key={b.key}>
            <Block block={b} active={holds(b, segmentIndex) ? segmentIndex : -1} waits={waits(b)} marks={marksIn(b)} {...pictureOf(b)} {...shared} />
            {under?.(b)}
            <PaperNotes notes={written.get(b.key)} page={page} />
            {b.key === lastRead && <div className="rd-end">{end}</div>}
          </Fragment>
        )
      )}
      {children}
    </article>
  );
});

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
  player: ShownPlayer;
  /** Plays the words from `word` up to `end`, and on from there */
  onPlayFrom: (index: number, word: number, end: number) => void;
  onZoom: (image: { src: string; alt: string }) => void;
  onMove: (spoken: HTMLElement, block?: HTMLElement | null) => void;
  /** Given only when the block has a highlight */
  marks?: Marks;
  onOpenNote?: (id: string) => void;
  /** Not drawn yet. The room that is kept for it, in lengths of its text size. */
  waits?: number;
}

/** What stands on the page for a block that waits. `data-waits` has the passages that will be in it. */
const roomFor = (waits: number | undefined, passages: number[] = []) => (waits ? { style: { height: `${waits}em` }, 'data-waits': passages.join(' ') } : {});

/** What the paper's text leads to: its sources and figures. Null where a tap has another meaning, as in the video. */
export const LinksContext = createContext<PaperLinks | null>(null);

/** Only the blocks the voice enters or leaves are drawn again. */
const Block = memo(function Block({ block, active, image, missing, player, onPlayFrom, onZoom, onMove, marks, onOpenNote, waits }: BlockProps) {
  const links = useContext(LinksContext);
  const run = (placed: PlacedSegment, text: string) => (
    <Run
      key={placed.segment.id}
      text={text}
      placed={placed}
      isActive={active === placed.index}
      player={player}
      onPlayFrom={onPlayFrom}
      onMove={onMove}
      marks={marks?.get(placed.index)}
      onOpenNote={onOpenNote}
    />
  );

  if (block.kind === 'paragraph') {
    const cls = `rd-p${block.isAbstract ? ' rd-abstract' : ''}${block.isFootnote ? ' rd-footnote' : ''}${block.continues ? ' rd-continues' : ''}`;
    if (waits) return <p className={cls} data-block={block.key} {...roomFor(waits, block.segments.map((s) => s.index))} />;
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
    const spans = links && (kind === 'prose' || kind === 'footnote') ? links.spansIn(text) : [];
    const html = { __html: waits ? '' : linkText(text, spans, textHtml) };
    if (kind === 'heading') {
      const isAbstract = /^abstract$/i.test(text.trim());
      return <h2 className={`rd-h rd-h1${isAbstract ? ' rd-abstract-title' : ''}`} data-block={block.key} dangerouslySetInnerHTML={html} />;
    }
    const mark = marks?.get(block.key)?.at(-1);
    return (
      <p
        {...roomFor(waits)}
        className={`rd-p rd-${kind}${mark ? ' rd-marked' : ''}`}
        data-block={block.key}
        data-note={mark?.id}
        data-lab={mark?.lab}
        data-entry={kind === 'reference' ? links?.references.find((r) => r.block === block.key || r.more?.includes(block.key))?.index : undefined}
        onClick={mark ? (() => window.getSelection()?.isCollapsed !== false && onOpenNote?.(mark.id)) : undefined}
        dangerouslySetInnerHTML={html}
      />
    );
  }
  if (block.kind === 'equation') {
    return <Equation blockKey={block.key} placed={block.placed} {...{ active, image, missing, player, onPlayFrom, onMove, marks, onOpenNote, waits }} />;
  }

  const { segment, index } = block.placed;
  if (waits) return <figure className="rd-figure" data-segment={index} data-block={block.key} {...roomFor(waits, [index])} />;
  const label = figureName(segment);
  return (
    <figure className={`rd-figure${active === index ? ' is-active' : ''}`} data-segment={index} data-block={block.key}>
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

/** The voice always reads this, also where it leaves out so many citations that few printed words are said. */
const isBodyText = (segment: PaperSegment) => segment.type === 'prose' || segment.type === 'heading';

interface RunProps {
  text: string;
  placed: PlacedSegment;
  isActive: boolean;
  player: ShownPlayer;
  onPlayFrom: BlockProps['onPlayFrom'];
  onMove: BlockProps['onMove'];
  marks?: Mark[];
  onOpenNote: BlockProps['onOpenNote'];
}

/** Lights the text a note is about while the pointer is on either of them. */
function useLinkedMarks(scroller: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    let linked = '';
    const light = (id: string) => {
      if (id === linked) return;
      box.querySelectorAll('.is-linked').forEach((el) => el.classList.remove('is-linked'));
      linked = id;
      if (!id) return;
      box.querySelectorAll(`[data-note="${CSS.escape(id)}"]`).forEach((el) => el.classList.add('is-linked'));
    };
    const over = (e: PointerEvent) => {
      const el = (e.target as Element).closest<HTMLElement>('[data-note], [data-note-id]');
      light(el?.dataset.note ?? el?.dataset.noteId ?? '');
    };
    const out = () => light('');
    box.addEventListener('pointerover', over);
    box.addEventListener('pointerleave', out);
    return () => {
      box.removeEventListener('pointerover', over);
      box.removeEventListener('pointerleave', out);
    };
  }, [scroller]);
}

/** One segment's text. A tap plays from the sentence that was tapped, or opens the highlight there. */
function Run({ text, placed, isActive, player, onPlayFrom, onMove, marks, onOpenNote }: RunProps) {
  const { segment, index } = placed;
  const links = useContext(LinksContext);
  const tokens = useMemo(() => tokenizeDisplay(text), [text]);
  const linked = useMemo(() => linkTokens(text, tokens, links && segment.type !== 'heading' ? links.spansIn(text, index) : []), [index, links, segment.type, text, tokens]);
  const html = useMemo(() => linked.finish(sentencesHtml(linked.tokens, isActive, marks)), [linked, isActive, marks]);
  const ref = useRef<HTMLSpanElement | null>(null);

  const onClick = (e: React.MouseEvent) => {
    if (window.getSelection()?.isCollapsed === false) return;
    const noteId = (e.target as Element).closest<HTMLElement>('[data-note]')?.dataset.note;
    if (noteId && onOpenNote) return onOpenNote(noteId);
    const first = Number((e.target as Element).closest<HTMLElement>('[data-s]')?.dataset.s ?? 0);
    const { tokenOf, isReading } = mapSpokenToDisplay(spokenWords(segment.spokenText), tokens);
    if (!isReading && !isBodyText(segment)) return onPlayFrom(index, 0, Infinity);
    const next = tokens.findIndex((t, i) => i > first && t.startsSentence);
    const end = next < 0 ? -1 : tokenOf.findIndex((t) => t >= next);
    onPlayFrom(index, Math.max(0, tokenOf.findIndex((t) => t >= first)), end < 0 ? Infinity : end);
  };

  return (
    <>
      <span ref={ref} className="rd-run" data-segment={index} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />{' '}
      {isActive && <Highlight container={ref} html={html} segment={segment} index={index} tokens={tokens} player={player} onMove={onMove} />}
    </>
  );
}

/** Moves the highlight by changing classes on the page, so nothing is laid out again. */
function Highlight(props: {
  container: React.RefObject<HTMLSpanElement | null>;
  /** What the container shows. New HTML has to be marked again. */
  html: string;
  segment: PaperSegment;
  index: number;
  tokens: DisplayToken[];
  player: ShownPlayer;
  onMove: BlockProps['onMove'];
}) {
  const { container, html, segment, index, tokens, player, onMove } = props;
  const word = useWordIn(player, index);
  const map = useMemo(() => mapSpokenToDisplay(spokenWords(segment.spokenText), tokens), [segment.spokenText, tokens]);
  const shown = useRef<{ lit: HTMLElement[]; token: HTMLElement | null }>({ lit: [], token: null });

  /** Leaves alone what stays lit, since taking a class off and on again styles the whole sentence anew. */
  const show = (lit: HTMLElement[], token: HTMLElement | null) => {
    const old = shown.current;
    shown.current = { lit, token };
    old.lit.forEach((s) => !lit.includes(s) && s.classList.remove('is-now'));
    if (old.token !== token) old.token?.classList.remove('is-word');
    lit.forEach((s) => s.classList.add('is-now'));
    token?.classList.add('is-word');
  };
  useLayoutEffect(() => () => show([], null), []);

  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    const figure = root.closest<HTMLElement>('figure');
    // A voice that comments on a figure has no word of the caption to point at
    const token = (map.isReading || isBodyText(segment)) && word >= 0 ? root.querySelector<HTMLElement>(`[data-w="${map.tokenOf[word] ?? 0}"]`) : null;
    const sentence = token?.closest<HTMLElement>('.rd-sentence');
    const lit = sentence ? [sentence] : [...root.querySelectorAll<HTMLElement>('.rd-sentence')];
    show(lit, token);
    // Before the first word, the page stays at the title
    if (index > 0 || word >= 0) onMove(token ?? lit[0] ?? root, figure);
  }, [container, html, index, map, onMove, segment, word]);

  return null;
}

type EquationProps = Omit<BlockProps, 'block' | 'onZoom'> & { placed: PlacedSegment; blockKey: string };

function Equation({ blockKey, placed, active, image, missing, player, onPlayFrom, onMove, marks, onOpenNote, waits }: EquationProps) {
  const { segment, index } = placed;
  const ref = useRef<HTMLDivElement | null>(null);
  const isActive = active === index;
  const mark = marks?.get(index)?.at(-1);
  const number = equationNumber(segment);

  useLayoutEffect(() => {
    if (isActive && ref.current) onMove(ref.current);
  }, [isActive, onMove]);

  if (waits) return <div className="rd-equation" data-segment={index} data-block={blockKey} {...roomFor(waits, [index])} />;

  const onClick = () => {
    if (window.getSelection()?.isCollapsed === false) return;
    if (mark && onOpenNote) onOpenNote(mark.id);
    else onPlayFrom(index, 0, Infinity);
  };
  return (
    <div ref={ref} className={`rd-equation${isActive ? ' is-active' : ''}${mark ? ' rd-marked' : ''}`} data-segment={index} data-block={blockKey} data-note={mark?.id} data-lab={mark?.lab} onClick={onClick}>
      <div className="rd-math">
        {segment.latex ? (
          <EquationTex segment={segment} index={index} isActive={isActive} player={player} />
        ) : image ? (
          <EquationPicture image={image} alt={segment.spokenText} />
        ) : (
          (missing ?? <span>{segment.displayText}</span>)
        )}
      </div>
      {number && <span>({number})</span>}
    </div>
  );
}

function EquationTex({ segment, index, isActive, player }: { segment: PaperSegment; index: number; isActive: boolean; player: ShownPlayer }) {
  const cue = useCue(segment.equationTerms, segment, index, player);
  const html = equationHtml(segment.latex ?? '', isActive ? segment.equationTerms?.[cue]?.latex : undefined);
  const ref = useRef<HTMLDivElement | null>(null);

  // A wide equation shrinks to fit a narrow screen, down to a size that can still be read
  useLayoutEffect(() => {
    const math = ref.current;
    if (!math) return;
    equationsResized.observe(math);
    return () => equationsResized.unobserve(math);
  }, []);

  return html ? (
    <div ref={ref} className="rd-tex" onScroll={(e) => markCut(e.currentTarget)}>
      {isActive && <PanWithVoice target={ref} segment={segment} index={index} player={player} />}
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  ) : (
    <code>{segment.latex}</code>
  );
}

/** A picture of an equation, which shrinks to the page as far as it can still be read */
function EquationPicture({ image, alt }: { image: PaperAssetRecord; alt: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const resized = new ResizeObserver(() => markCut(box));
    resized.observe(box);
    return () => resized.disconnect();
  }, []);
  return (
    <div ref={ref} className="rd-drawn" onScroll={(e) => markCut(e.currentTarget)} style={{ '--least': `${Math.round((image.width || 0) * MIN_PICTURE_SCALE)}px` } as React.CSSProperties}>
      <Picture image={image} alt={alt} />
    </div>
  );
}

/** Says at which ends an equation goes on past its edge, so that the page can fade it there */
function markCut(box: HTMLElement) {
  const more = box.scrollWidth - box.clientWidth;
  const sides = more < 3 ? '' : [box.scrollLeft > 2 && 'start', box.scrollLeft < more - 2 && 'end'].filter(Boolean).join(' ');
  if ((box.dataset.cut ?? '') !== sides) box.dataset.cut = sides;
}

/** KaTeX sets formulas a fifth larger than the text, so at this size their letters are two thirds of the text's */
const MIN_EQUATION_SCALE = 0.55;
const CUT_EQUATION_SCALE = 0.7;
const sizeOf = ({ width, height }: DOMRectReadOnly) => `${width} ${height}`;
/** The size that the last fit gave an equation. Being told of that one is no reason to fit it again. */
const fitted = new WeakMap<Element, string>();
/** Makes all of them fit together, so that the page is laid out once and not once for each */
function fitEquations(all: HTMLElement[]) {
  for (const math of all) math.style.fontSize = '';
  const ratios = all.map((math) => math.clientWidth / math.scrollWidth);
  all.forEach((math, i) => {
    if (ratios[i] >= 1) return;
    // One that has to be pushed sideways in any case is easier to read a little larger
    const fits = ratios[i] * 0.98;
    math.style.fontSize = `${fits < MIN_EQUATION_SCALE ? CUT_EQUATION_SCALE : fits}em`;
  });
  for (const math of all) fitted.set(math, sizeOf(math.getBoundingClientRect()));
  all.forEach((math, i) => (ratios[i] < 1 || math.dataset.cut) && markCut(math));
  if (ratios.some((ratio) => ratio < 1)) window.dispatchEvent(new Event(EQUATIONS_FITTED));
}
const equationsResized = new ResizeObserver((entries) => {
  fitEquations(entries.filter((e) => fitted.get(e.target) !== sizeOf(e.contentRect)).map((e) => e.target as HTMLElement));
});
// The signs of a formula arrive after its text, and make it wider without a change to its box
document.fonts?.addEventListener('loadingdone', ({ fontfaces }) => {
  if (fontfaces.some((font) => font.family.includes('KaTeX'))) fitEquations([...document.querySelectorAll<HTMLElement>('.rd-tex')]);
});
/** Letters in a picture of an equation are about 29 pixels high, and can still be read at 12 */
const MIN_PICTURE_SCALE = 0.42;

/** Slides an equation that is still too wide, so the part being said is on screen. */
function PanWithVoice({ target, segment, index, player }: { target: React.RefObject<HTMLDivElement | null>; segment: PaperSegment; index: number; player: ShownPlayer }) {
  const { segmentIndex, wordIndex } = useCurrentWord(player);
  const count = useMemo(() => spokenWords(segment.spokenText).length, [segment.spokenText]);
  const progress = segmentIndex === index ? Math.max(0, wordIndex) / Math.max(1, count - 1) : 0;
  useEffect(() => {
    const el = target.current;
    if (el) el.scrollTo({ left: progress * (el.scrollWidth - el.clientWidth), behavior: 'smooth' });
  }, [progress, target]);
  return null;
}

function Callout({ segment, index, player }: { segment: PaperSegment; index: number; player: ShownPlayer }) {
  const callout = segment.callouts?.[useCue(segment.callouts, segment, index, player)];
  if (!callout) return null;
  const [left, top, width, height] = callout.box.map((v) => `${v * 100}%`);
  return <span className="rd-callout" style={{ left, top, width, height }} />;
}

export function useCue(cues: { spokenCue?: string }[] | undefined, segment: PaperSegment, index: number, player: ShownPlayer): number {
  const spoken = useMemo(() => spokenWords(segment.spokenText), [segment.spokenText]);
  return activeCue(spoken, cues, useWordIn(player, index));
}
