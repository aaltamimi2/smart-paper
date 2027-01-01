import { createContext, useContext, useLayoutEffect, useMemo, useRef, type CSSProperties } from 'react';
import type { PaperSegment } from '../../types/paper';
import type { PlacedSegment } from '../../lib/reader/document';
import type { Mark } from '../../lib/reader/notes';
import { sentencesHtml } from '../../lib/reader/render';
import type { PaperLinks } from '../../lib/references/cited';
import { linkTokens } from '../../lib/references/linkHtml';
import { activeCue, mapSpokenToDisplay, spokenWords, tokenizeDisplay, type DisplayToken } from '../../lib/reader/wordMap';
import type { ShownPlayer } from '../../lib/playback/PaperPlayer';
import { useWordIn } from '../../lib/playback/usePaperPlayer';

/** What the paper's text leads to: its sources and figures. Null where a tap has another meaning, as in the video. */
export const LinksContext = createContext<PaperLinks | null>(null);

/** Sets the words of a passage where the page of a PDF prints them. */
export interface PagePlacer {
  /** Null for a passage that isn't there */
  html: (index: number, tokens: DisplayToken[], words: boolean, marks?: Mark[]) => string | null;
  /** Where such a passage is shown while it is read */
  lostStyle: (index: number) => CSSProperties;
}
/** Null where the paper is set as a text */
export const PlacedWords = createContext<PagePlacer | null>(null);

/** The voice always reads this, also where it leaves out so many citations that few printed words are said. */
const isBodyText = (segment: PaperSegment) => segment.type === 'prose' || segment.type === 'heading';

export interface RunProps {
  text: string;
  placed: PlacedSegment;
  isActive: boolean;
  player: ShownPlayer;
  /** Plays the words from `word` up to `end`, and on from there */
  onPlayFrom: (index: number, word: number, end: number) => void;
  onMove: (spoken: HTMLElement, block?: HTMLElement | null) => void;
  marks?: Mark[];
  onOpenNote?: (id: string) => void;
}

/** One segment's text. A tap plays from the sentence that was tapped, or opens the highlight there. */
export function Run({ text, placed, isActive, player, onPlayFrom, onMove, marks, onOpenNote }: RunProps) {
  const { segment, index } = placed;
  const links = useContext(LinksContext);
  const tokens = useMemo(() => tokenizeDisplay(text), [text]);
  const linked = useMemo(() => linkTokens(text, tokens, links && segment.type !== 'heading' ? links.spansIn(text, index) : []), [index, links, segment.type, text, tokens]);
  const placer = useContext(PlacedWords);
  const onPage = useMemo(() => placer?.html(index, linked.tokens, isActive, marks) ?? null, [index, isActive, linked, marks, placer]);
  const html = useMemo(() => linked.finish(onPage ?? sentencesHtml(linked.tokens, isActive, marks)), [linked, isActive, marks, onPage]);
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

  const isLost = placer !== null && onPage === null;
  const look = isLost ? ` pl-lost${isActive ? ' is-read' : ''}` : placer ? ' pl-run' : '';
  return (
    <>
      <span ref={ref} className={`rd-run${look}`} style={isLost ? placer.lostStyle(index) : undefined} data-segment={index} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />{' '}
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
  onMove: RunProps['onMove'];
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
    // A PDF can lack a word that is said, and then the page stays where it is
    const hasPlace = !token || !root.matches('.pl-run') || token.querySelector('.pl-b') !== null;
    // Before the first word, the page stays at the title
    if ((index > 0 || word >= 0) && hasPlace) onMove(token ?? lit[0] ?? root, figure);
  }, [container, html, index, map, onMove, segment, word]);

  return null;
}

export function Callout({ segment, index, player }: { segment: PaperSegment; index: number; player: ShownPlayer }) {
  const callout = segment.callouts?.[useCue(segment.callouts, segment, index, player)];
  if (!callout) return null;
  const [left, top, width, height] = callout.box.map((v) => `${v * 100}%`);
  return <span className="rd-callout" style={{ left, top, width, height }} />;
}

export function useCue(cues: { spokenCue?: string }[] | undefined, segment: PaperSegment, index: number, player: ShownPlayer): number {
  const spoken = useMemo(() => spokenWords(segment.spokenText), [segment.spokenText]);
  return activeCue(spoken, cues, useWordIn(player, index));
}
