import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { ShownPlayer } from '../../lib/playback/PaperPlayer';
import { captionText, type ReaderBlock } from '../../lib/reader/document';
import { blockAt, blocksOn } from './useFollowScroll';

/** Told to the window when equations were made smaller, before the page is shown with them */
export const EQUATIONS_FITTED = 'smartpaper:equations';

/** How long drawing one part of the paper may take. Taps and the voice's highlight get their turn in between. */
const STEP_MS = 50;
/** But at least so many heights of the window are drawn, because every step has the page laid out and painted again */
const LEAST = 3;
/** The page is still when it hasn't moved for so long */
const STILL_MS = 150;
/** Shares of the window's height that are drawn at once above and below a place the page goes to */
const ABOVE = 0.6;
const BELOW = 1.5;
/** What may come into view next, in heights of the window */
const NEAR = 1.5;

/** Letters of the paper's font are about so wide, in lengths of the text size. A little too much, see `slack` below. */
const LETTER = 0.52;
/** The widest the text gets, as in reader.css */
const WIDEST = 43.5;

/** How high a block will be at most, more or less, in lengths of its text size. Headings are short, so they don't wait and have none. */
function heightOf(block: ReaderBlock, width: number): number {
  if (block.kind === 'heading' || (block.kind === 'unread' && block.block.kind === 'heading')) return 0;
  // Not quite a whole number of lines, so the page always changes its height when the block is drawn, and what is
  // laid out by the page, such as the notes in the margin, is laid out again
  const lines = (text: string) => Math.max(1, Math.ceil((text.replace(/\\[a-z]+|[\\{}$^_]/gi, '').length * LETTER) / width)) * 1.5 - 0.03;
  if (block.kind === 'unread') return lines(block.block.text);
  if (block.kind === 'paragraph') return lines(block.segments.map((s) => s.segment.displayText).join(' '));
  if (block.kind === 'equation') return 4;
  return 22 + lines(captionText(block.placed.segment));
}

/** Where the page is read and how large its text is, for a paper that is drawn in steps */
export interface DrawnIn {
  scroller: RefObject<HTMLElement | null>;
  textSize: number;
}

/**
 * A long paper takes seconds to draw on an older phone, so what the reader sees is drawn first. The rest follows
 * in short steps, the nearest first, and after a few seconds the whole paper is on the page as if it had been
 * drawn at once. Until then a block that waits stands there empty, about as high as it will be.
 *
 * Nothing the reader sees moves for it. When a block above the view gets its real height, a margin above the
 * paper takes up the difference. The margin goes, and the scroll position with it, once all above the view is
 * drawn and the page is still: a phone whose page is set to a position while it glides stops there, and Safari
 * doesn't correct the position by itself.
 *
 * `wanted` are the blocks the page is about to go to. Answers the height of a block that waits.
 */
export function useDrawnBlocks(blocks: ReaderBlock[], paperId: string, player: ShownPlayer, wanted: (string | undefined)[], drawnIn?: DrawnIn): (block: ReaderBlock) => number | undefined {
  const [, drawAgain] = useReducer((n: number) => n + 1, 0);
  const state = useRef({ paperId: '', isWhole: false, drawn: new Set<string>(), goal: '' });
  const isNew = state.current.paperId !== paperId;
  if (isNew) state.current = { paperId, isWhole: !drawnIn, drawn: new Set(), goal: '' };
  const { isWhole, drawn } = state.current;

  const textSize = drawnIn?.textSize ?? 1;
  const width = Math.min(WIDEST, window.innerWidth / textSize - 2.5);
  const heights = useMemo(() => new Map(isWhole ? [] : blocks.map((b) => [b.key, heightOf(b, width)])), [blocks, isWhole, width]);
  const latest = useRef(heights);
  latest.current = heights;

  // Around a new goal, the blocks are there before the page goes to it
  const goal = wanted.join();
  if (!isWhole && state.current.goal !== goal) {
    state.current.goal = goal;
    const view = window.innerHeight / textSize;
    for (const key of isNew ? [...wanted, player.getSnapshot().page?.block] : wanted) {
      const at = blocks.findIndex((b) => b.key === key);
      if (at < 0) continue;
      const add = ({ key }: ReaderBlock) => (drawn.add(key), heights.get(key)!);
      add(blocks[at]);
      for (let i = at - 1, room = view * ABOVE; i >= 0 && room > 0; i--) room -= add(blocks[i]);
      for (let i = at + 1, room = view * BELOW; i < blocks.length && room > 0; i++) room -= add(blocks[i]);
    }
  }
  const hold = useRef<{ steady: () => void; keep: () => void } | null>(null);
  useLayoutEffect(() => {
    // The page may have gone elsewhere by now, and what was in view before is nothing to keep
    hold.current?.keep();
    // Runs when the blocks around the next goal are there, and before the page goes to it
    return () => hold.current?.steady();
  }, [goal]);

  const scroller = drawnIn?.scroller;
  useEffect(() => {
    const box = scroller?.current;
    const page = box?.querySelector<HTMLElement>('.rd-page');
    if (!box || !page || state.current.isWhole) return;

    /** A block that the reader sees and that has its height already, and where it stands on the page */
    let kept: { block: HTMLElement; at: number; scrolled: number } | null = null;
    /** The margin above the paper. Blocks that wait are rather too high than too low, because with a margin below 0 the start of the paper is out of reach. */
    let slack = 0;
    let isTouched = false;
    let movedAt = 0;
    let putAt = -1;
    /** How much is drawn in one step, in lengths of the text size */
    const least = (box.clientHeight / textSize) * LEAST;
    let portion = least;
    let timer = 0;

    const isStill = () => !isTouched && performance.now() - movedAt > STILL_MS;
    const placeOf = (block: HTMLElement) => block.getBoundingClientRect().top + box.scrollTop;
    const waits = (block: HTMLElement) => block.dataset.waits !== undefined;
    let all = blocksOn(box);
    const seen = () => {
      // Another reading of the paper has other blocks
      if (!all.at(-1)?.isConnected) all = blocksOn(box);
      const { top, bottom } = box.getBoundingClientRect();
      return { first: blockAt(all, top), last: blockAt(all, bottom) };
    };
    const keep = () => {
      const { first, last } = seen();
      const inView = all.slice(first, last + 1);
      // The one that is read aloud, and rather not one that begins above the view: all below a block moves when a picture arrives in it
      const block = inView.find((b) => b.querySelector('.is-now')) ?? [...inView.slice(1), inView[0]].find((b) => !waits(b)) ?? inView[0];
      kept = block ? { block, at: placeOf(block), scrolled: box.scrollTop } : null;
    };
    const setSlack = (to: number) => {
      slack = to;
      page.style.marginTop = to ? `${to}px` : '';
    };
    /** Turns the margin into a scroll position. Only whole pixels, so nothing is lost by rounding. */
    const settle = () => {
      const whole = Math.trunc(slack);
      const to = box.scrollTop - whole;
      setSlack(slack - whole);
      box.scrollTop = to;
      putAt = box.scrollTop;
      keep();
    };
    /** Makes up for what changed its height above the view */
    const steady = () => {
      if (kept?.block.isConnected) {
        const moved = placeOf(kept.block) - kept.at;
        // Near its end, a paper that gets shorter has the browser scroll it back, before the margin makes it as long again
        const isPushed = moved < 0 && box.scrollTop < kept.scrolled && box.scrollTop > box.scrollHeight - box.clientHeight - 2;
        if (moved) setSlack(slack - moved);
        if (isPushed) box.scrollTop = putAt = kept.scrolled;
      }
      if (Math.abs(slack) < 1 || !isStill()) return;
      if (slack < 0 || box.scrollTop < slack + box.clientHeight || !all.slice(0, seen().first).some(waits)) settle();
    };
    /** What changed since the last look counts before a new block is kept, or it would be lost */
    const keepOn = () => {
      steady();
      keep();
    };
    const draw = (these: HTMLElement[]) => {
      keepOn();
      for (const block of these) state.current.drawn.add(block.dataset.block!);
      flushSync(drawAgain);
      steady();
    };

    const isWithin = (reach: number) => {
      const { top, bottom, height } = box.getBoundingClientRect();
      return (block: HTMLElement) => {
        const at = block.getBoundingClientRect();
        return at.bottom > top - height * reach && at.top < bottom + height * reach;
      };
    };
    /** The blocks that wait, in the order they are drawn: what is in view and close to it, then all above and then all below */
    const waiting = () => {
      const { first, last } = seen();
      const above = all.slice(0, first).filter(waits).reverse();
      const below = all.slice(last + 1).filter(waits);
      const isNear = isWithin(NEAR);
      return [...all.slice(first, last + 1).filter(waits), ...below.filter(isNear), ...above, ...below.filter((b) => !isNear(b))];
    };
    const step = () => {
      const left = waiting();
      // While the page moves, only what may come into view next
      const next = isStill() ? left : left.filter(isWithin(NEAR));
      if (next.length) {
        const start = performance.now();
        let end = 0;
        let room = portion;
        for (; end < next.length && room > 0; end++) room -= latest.current.get(next[end].dataset.block!) ?? 0;
        draw(next.slice(0, end));
        // The time says something about the portion only when all of it was used
        if (room <= 0) portion = Math.max(least, portion * Math.min(2, STEP_MS / (performance.now() - start)));
      } else steady();
      if (!left.length && Math.abs(slack) < 1) return finish();
      timer = window.setTimeout(step, next.length ? 0 : STILL_MS);
    };
    const drawAll = () => draw(waiting());
    const onScroll = () => {
      if (box.scrollTop !== putAt) movedAt = performance.now();
      // A jump to a part that waits. This comes before the page is shown there.
      const { first, last } = seen();
      const blank = all.slice(first, last + 1).filter(waits);
      if (blank.length) draw(blank);
      else keepOn();
      // At the top there would be nothing but the margin
      if (slack > box.scrollTop && !isTouched) settle();
    };
    const onLift = (e: Event) => (isTouched = (e as TouchEvent).touches.length > 0);
    const onTouch = (e: TouchEvent) => {
      isTouched = true;
      // On what was touched, because the voice may take that off the page in the meantime
      for (const kind of ['touchend', 'touchcancel']) e.target!.addEventListener(kind, onLift);
    };
    /** Before the browser selects everything or looks for words */
    const onKey = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && ['a', 'f'].includes(e.key) && drawAll();

    // Equations that are fitted, and pictures and fonts that arrive, change heights a little later. In Safari
    // the page is told of its new height only in the next frame when that comes from fitting an equation.
    const resized = new ResizeObserver(steady);
    const stop = () => {
      window.clearTimeout(timer);
      resized.disconnect();
      setSlack(0);
      hold.current = null;
      box.style.overflowAnchor = '';
      box.removeEventListener('scroll', onScroll);
      box.removeEventListener('touchstart', onTouch);
      window.removeEventListener('beforeprint', drawAll);
      window.removeEventListener(EQUATIONS_FITTED, steady);
      window.removeEventListener('keydown', onKey);
    };
    const finish = () => {
      state.current.isWhole = true;
      stop();
    };
    // Two that keep the page in its place would do it twice
    box.style.overflowAnchor = 'none';
    box.addEventListener('scroll', onScroll, { passive: true });
    box.addEventListener('touchstart', onTouch, { passive: true });
    window.addEventListener('beforeprint', drawAll);
    window.addEventListener(EQUATIONS_FITTED, steady);
    window.addEventListener('keydown', onKey);
    resized.observe(page);
    hold.current = { steady, keep };
    keep();
    // After the first part is on the screen
    timer = window.setTimeout(step, 50);
    return stop;
    // The text size only says how much to draw at a time
  }, [paperId, scroller]);

  return (block) => (state.current.isWhole || drawn.has(block.key) ? undefined : heights.get(block.key) || undefined);
}
