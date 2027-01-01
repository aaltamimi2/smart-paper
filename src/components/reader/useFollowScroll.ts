import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { ShownPlayer } from '../../lib/playback/PaperPlayer';
import { placeOn } from '../../lib/reader/lines';
import type { PagePlace } from '../../types/paper';
import { BAR_RESIZED } from '../playbar/useBarHeight';

// The line being read stays between the buttons and BOTTOM. Past the lower end, the page moves up so that
// the line sits near the top again: a few calm moves a minute, like turning a page.
// Both are shares of the room that the play bar leaves free.
const BOTTOM = 0.72;
const REST = 0.2;
// Readers look here, rather than at the very top of the page
const EYES = 0.3;
// The floating buttons cover the top of the page (--rd-bar)
export const BAR = 64;

type Away = 'above' | 'below' | null;

/** Decides where the page goes when the voice moves, and takes it there. */
export interface Camera {
  /** `cut` goes there at once, as when the page was laid out again. `force` goes there even if the line is in view. */
  frame: (box: HTMLElement, line: HTMLElement, block: HTMLElement | null | undefined, how: { force: boolean; cut: boolean }) => void;
  /** Whether a line stays where it is on the screen when what is above it changes its height */
  holdsLine?: boolean;
  /** Lets go of the page, because the reader took hold of it */
  release?: () => void;
  /** Turns to where a part of the paper stands, before the page is scrolled to it */
  turnTo?: (el: HTMLElement) => void;
}

/** How a place on the page is read, and shown again. The pages of a PDF have their own way. */
export interface PlaceReader {
  /** What is at the top of the view, or so many pixels lower */
  read: (box: HTMLElement, down?: number) => PagePlace | null;
  /** Answers whether the paper has that place */
  show: (box: HTMLElement, place: PagePlace) => boolean;
  /** Shows the place where the page already is, after everything changed its size */
  keep: (box: HTMLElement, place: PagePlace) => boolean;
}

/** The part of the scroller that isn't behind the play bar. Its scroll padding says how much is. */
export function freeView(box: HTMLElement) {
  const { top, bottom } = box.getBoundingClientRect();
  const style = getComputedStyle(box);
  const from = top + (parseFloat(style.scrollPaddingTop) || 0);
  const to = bottom - (parseFloat(style.scrollPaddingBottom) || 0);
  return { top: from, bottom: to, height: to - from };
}

/** How far the page has to go for a line, or for the figure it is about */
export function pageTurn(view: ReturnType<typeof freeView>, line: DOMRect, block: DOMRect | undefined, force: boolean): number {
  const top = line.top - view.top;
  const bottom = line.bottom - view.top;
  let target = 0;
  if (block) {
    // A figure and its caption are shown together, or as much of the figure as fits
    const room = view.height - BAR;
    const inView = block.top >= view.top + BAR && block.bottom <= view.bottom;
    if (block.height <= room) {
      if (!inView || force) target = block.top - view.top - BAR - (room - block.height) / 2;
    } else if (force || top < BAR || bottom > view.height) target = bottom - view.height * 0.94;
  } else if (force || top < BAR || bottom > view.height * BOTTOM) {
    target = top - Math.max(BAR + 8, view.height * REST);
  }
  return Math.abs(target) < 2 ? 0 : target;
}

/** Whether the page glides there or is simply there, as it is for readers who asked for less motion */
export function glideOver(view: ReturnType<typeof freeView>, by: number): ScrollBehavior {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  return calm || Math.abs(by) > view.height * 2 ? 'auto' : 'smooth';
}

const pageTurner: Camera = {
  holdsLine: true,
  frame(box, spoken, figure, { force }) {
    const view = freeView(box);
    const by = pageTurn(view, spoken.getBoundingClientRect(), figure?.getBoundingClientRect(), force);
    if (by) box.scrollTo({ top: box.scrollTop + by, behavior: glideOver(view, by) });
  },
};

/** The blocks of the paper, in order */
export const blocksOn = (box: HTMLElement) => [...box.querySelectorAll<HTMLElement>('[data-block]')];

/** The last of them that starts above a height of the window */
export function blockAt(blocks: HTMLElement[], top: number): number {
  let low = 0;
  let high = blocks.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (blocks[middle].getBoundingClientRect().top <= top) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** What is at the top of the view, or lower down: the last block that starts above it, and how far down that block. */
function readPlace(box: HTMLElement, down = 0): PagePlace | null {
  const blocks = blocksOn(box);
  if (!blocks.length) return null;
  const top = box.getBoundingClientRect().top + BAR + down;
  const block = blocks[blockAt(blocks, top)];
  const rect = block.getBoundingClientRect();
  return { block: block.dataset.block!, offset: (top - rect.top) / Math.max(1, rect.height) };
}

/** Puts the page back at a place read earlier, whatever the text size or the width is now. */
function showPlace(box: HTMLElement, { block, offset }: PagePlace): boolean {
  const el = box.querySelector<HTMLElement>(`[data-block="${CSS.escape(block)}"]`);
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  const by = rect.top + offset * rect.height - box.getBoundingClientRect().top - BAR;
  // Setting the position, even to what it is, stops a page that is still gliding from a flick
  if (Math.abs(by) >= 1) box.scrollTo({ top: box.scrollTop + by, behavior: 'auto' });
  return true;
}

/** Where a block stands, as a place that can be shown again. One that has gone off the top is taken to its start. */
function placeOf(box: HTMLElement, block: HTMLElement): PagePlace {
  const top = box.getBoundingClientRect().top + BAR;
  const rect = block.getBoundingClientRect();
  const offset = rect.bottom > top ? (top - rect.top) / Math.max(1, rect.height) : 0;
  return { block: block.dataset.block!, offset };
}

const inText: PlaceReader = { read: readPlace, show: showPlace, keep: showPlace };

const topIn = (box: HTMLElement, line: HTMLElement) => placeOn(line).top - box.getBoundingClientRect().top;

/**
 * Puts the page back so that a line stands where it was seen, when a picture has come in above it. Safari doesn't do
 * that by itself. A page that was only scrolled is left alone.
 */
function holdLine(box: HTMLElement, { line, top, scrolled }: { line: HTMLElement; top: number; scrolled: number }): void {
  if (!line.isConnected) return;
  const by = topIn(box, line) - top;
  const isMoved = Math.abs(by + box.scrollTop - scrolled) >= 1;
  if (isMoved && Math.abs(by) >= 1) box.scrollTo({ top: box.scrollTop + by, behavior: 'auto' });
}

/**
 * Keeps the voice in view, until the reader scrolls away to look at something else. Then the page
 * stays where they put it until they ask to go back, also when they leave the paper and return.
 */
export function useFollowScroll(
  scroller: RefObject<HTMLDivElement | null>,
  player: ShownPlayer,
  /** The passage being read */
  segmentIndex: number,
  { camera = pageTurner, places = inText, isVisit = false }: { camera?: Camera; places?: PlaceReader; /** The page only looks something up, so where it is put is not kept */ isVisit?: boolean } = {}
) {
  const following = useRef(true);
  const spoken = useRef<{ line: HTMLElement; block?: HTMLElement | null } | null>(null);
  /** Where the spoken line was last seen, and how far the page was scrolled then */
  const seen = useRef<{ line: HTMLElement; top: number; scrolled: number } | null>(null);
  const [away, setAway] = useState<Away>(null);
  /** Where the reader put the page, while it doesn't follow the voice */
  const held = useRef<PagePlace | null>(null);
  /** The page was put back there by itself, and the reader has not touched it since */
  const isRestored = useRef(false);
  const keepsNothing = useRef(isVisit);
  keepsNothing.current = isVisit;
  /** The chat that stands open in the text, where its paragraph stood before, and whether the top of the view is in the chat */
  const inserted = useRef<{ chat: HTMLElement; before: PagePlace; isInside: boolean } | null>(null);
  /** How many things on the page want it to stay where it is */
  const holding = useRef(0);
  /** The player's page when last looked at, so that only a new one moves the page */
  const seenPage = useRef<PagePlace | null>(null);
  /** The passage the voice moved to together with a place on the page */
  const arrivedAt = useRef(-1);

  const seeLine = useCallback(() => {
    const [box, line] = [scroller.current, spoken.current?.line];
    seen.current = box && camera.holdsLine && line?.isConnected ? { line, top: topIn(box, line), scrolled: box.scrollTop } : null;
  }, [camera, scroller]);

  const place = useCallback(
    (force: boolean, cut = false) => {
      const box = scroller.current;
      const now = spoken.current;
      if (box && seen.current && !force) holdLine(box, seen.current);
      if (box && now?.line.isConnected) camera.frame(box, now.line, now.block, { force, cut });
      seeLine();
    },
    [camera, scroller, seeLine]
  );

  const updateAway = useCallback(() => {
    const box = scroller.current;
    if (following.current || !box) {
      setAway(null);
      player.sees(null);
      // Not where it was before the reader scrolled away
      seeLine();
      return;
    }
    const line = spoken.current?.line;
    // In a paper that hasn't been played there is no word yet, but still a passage where the voice would start
    const voice = line?.isConnected ? line : box.querySelector(`[data-segment="${player.getSnapshot().segmentIndex}"]`);
    const view = box.getBoundingClientRect();
    const at = voice && placeOn(voice);
    const now = !at ? null : at.bottom < view.top + BAR ? 'above' : at.top > view.bottom ? 'below' : null;
    setAway(voice === line ? now : null);
    player.sees(now && places.read(box, freeView(box).height * EYES));
  }, [places, player, scroller, seeLine]);
  useEffect(() => () => player.sees(null), [player]);

  const follow = useCallback(
    (line: HTMLElement, block?: HTMLElement | null) => {
      spoken.current = { line, block };
      if (following.current) place(false);
      else updateAway();
    },
    [place, updateAway]
  );

  const resume = useCallback(() => {
    following.current = true;
    held.current = null;
    player.lookAt(null);
    updateAway();
  }, [player, updateAway]);

  const isVoiceInView = useCallback(() => {
    const line = spoken.current && placeOn(spoken.current.line);
    const view = scroller.current?.getBoundingClientRect();
    return Boolean(line && view && line.top >= view.top && line.bottom <= view.bottom);
  }, [scroller]);

  const returnToVoice = useCallback(() => {
    resume();
    place(true);
  }, [place, resume]);

  /** After a jump of the voice. A place that came with the jump, from another device, goes first. */
  const voiceJumped = useCallback(() => {
    const cameWithPlace = arrivedAt.current === player.getSnapshot().segmentIndex;
    arrivedAt.current = -1;
    if (!cameWithPlace) returnToVoice();
  }, [player, returnToVoice]);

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

  /** Shows a passage the reader asked to see. The voice keeps its place, and so does what is saved of it. */
  const visit = useCallback(
    (passage: HTMLElement) => {
      const box = scroller.current;
      if (!box) return;
      camera.release?.();
      following.current = false;
      isRestored.current = true;
      camera.turnTo?.(passage);
      const view = box.getBoundingClientRect();
      const top = placeOn(passage).top - view.top;
      box.scrollTo({ top: box.scrollTop + top - Math.max(BAR + 12, view.height * REST), behavior: 'auto' });
      held.current = places.read(box);
      updateAway();
    },
    [camera, places, scroller, updateAway]
  );

  /** Shows a passage like `visit`, and gives the way back to where the reader was, with the voice or without it */
  const detour = useCallback(
    (passage: HTMLElement) => {
      const box = scroller.current;
      const wasFollowing = following.current;
      const was = box && places.read(box);
      visit(passage);
      return () => {
        if (!box || !was || !places.show(box, was)) return;
        held.current = was;
        isRestored.current = true;
        // The voice may have gone on meanwhile
        if (wasFollowing) returnToVoice();
        else updateAway();
      };
    },
    [places, returnToVoice, scroller, updateAway, visit]
  );

  /** Keeps the page still, as while a note is being typed. The function it gives lets the page go on. */
  const hold = useCallback(() => {
    holding.current++;
    const wasFollowing = following.current;
    if (wasFollowing) {
      camera.release?.();
      following.current = false;
      isRestored.current = true;
    }
    return () => {
      holding.current--;
      if (following.current || holding.current) return;
      if (wasFollowing && isRestored.current) {
        following.current = true;
        updateAway();
        place(false);
      } else if (!isRestored.current && isVoiceInView()) resume();
      // Someone who scrolled off in the meantime stays where they are
    };
  }, [camera, isVoiceInView, place, resume, updateAway]);

  /**
   * Call it when a chat opens below its paragraph, before the page moves to show it. The function it gives is for when
   * the chat has gone: a reader who was in it is back at the paragraph, which stands where it stood.
   */
  const makeRoom = useCallback(
    (chat: HTMLElement) => {
      const box = scroller.current;
      const block = blocksOn(box!).filter((b) => b.compareDocumentPosition(chat) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1);
      if (!box || !block) return () => {};
      const own = { chat, before: placeOf(box, block), isInside: false };
      inserted.current = own;
      return () => {
        if (inserted.current === own) inserted.current = null;
        // Another chat has opened in its place, or the page goes back to the voice by itself
        if (box.querySelector('.rd-chat.is-under') || !own.isInside || following.current || isRestored.current) return;
        held.current = own.before;
        showPlace(box, own.before);
        player.lookAt(own.before);
      };
    },
    [player, scroller]
  );

  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    let wasPlaying = player.getSnapshot().isPlaying;
    const restore = (page: PagePlace) => {
      if (!places.show(box, page)) return;
      camera.release?.();
      following.current = false;
      held.current = page;
      isRestored.current = true;
      updateAway();
    };
    const { page } = player.getSnapshot();
    seenPage.current = page;
    if (page && !wasPlaying) restore(page);
    else resume();
    return player.subscribe(() => {
      const now = player.getSnapshot();
      const isNew = now.page !== seenPage.current && now.page !== held.current && now.page !== inserted.current?.before;
      seenPage.current = now.page;
      if (now.page && isNew && !now.isPlaying) {
        arrivedAt.current = now.segmentIndex;
        restore(now.page);
      }
      // Pressing play means listening on from the voice's place, so the page goes there
      if (now.isPlaying && !wasPlaying) {
        resume();
        place(false);
      }
      wasPlaying = now.isPlaying;
    });
  }, [camera, place, places, player, resume, scroller, updateAway]);

  // Only a person's own scrolling stops the page from following. The page's own moves don't.
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const leave = (e?: Event) => {
      // Scrolling an answer in the margin isn't leaving the voice
      const list = e && (e.target as Element).closest?.('.rd-chat:not(.is-under) .pb-messages');
      if (list && list.scrollHeight > list.clientHeight) return;
      following.current = false;
      isRestored.current = false;
      camera.release?.();
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element).closest('textarea')) return;
      if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(e.key)) leave();
    };
    const onPointer = (e: PointerEvent) => {
      // A press on the box itself, outside its content, is the scroll bar
      if (e.target === box && e.offsetX > box.clientWidth) leave();
    };
    let settled = 0;
    let reading = 0;
    // Where the page was last put back. That is told a moment later as a scroll, and by then another note may
    // have come in above, so the place that is read then would be a wrong one.
    let putAt = -1;
    const onScroll = () => {
      if (following.current) {
        // A picture can have come in since the page was scrolled
        if (seen.current) holdLine(box, seen.current);
        return seeLine();
      }
      updateAway();
      // Read at every step: where the page was a moment ago is far from here in a fast scroll, and a
      // block that changes its height just then would take the page back there
      if (!isRestored.current && box.scrollTop !== putAt) held.current = places.read(box);
      const chat = inserted.current?.chat.getBoundingClientRect();
      const top = box.getBoundingClientRect().top + BAR;
      if (chat) inserted.current!.isInside = chat.top < top && chat.bottom > top;
      reading ||= window.setTimeout(() => {
        reading = 0;
        if (following.current || isRestored.current || keepsNothing.current) return;
        // The chat isn't there when the paper is opened again
        player.lookAt(inserted.current?.isInside ? inserted.current.before : held.current);
      }, 100);
      // A small nudge that leaves the voice on screen isn't leaving
      window.clearTimeout(settled);
      settled = window.setTimeout(() => {
        if (!isRestored.current && !holding.current && !keepsNothing.current && isVoiceInView()) resume();
      }, 1500);
    };
    // Turning the phone, changing the text size and pictures that arrive late move every line
    let isFilling = false;
    const resized = new ResizeObserver((entries) => {
      // A paper that is drawn in steps keeps what is in view where it is
      const isKept = isFilling && isVoiceInView() && !entries.some((e) => e.target === box);
      isFilling = Boolean(box.querySelector('[data-waits]'));
      if (following.current) {
        if (!isKept) place(false, true);
      } else if (held.current) {
        places.keep(box, held.current);
        putAt = box.scrollTop;
      }
    });
    // The video goes on behind the play bar, which grows with the chat
    const covered = () => following.current && place(false, true);
    const workspace = box.closest('.watch-workspace');
    workspace?.addEventListener(BAR_RESIZED, covered);
    resized.observe(box);
    const page = box.querySelector('.rd-page');
    if (page) resized.observe(page);
    box.addEventListener('wheel', leave, { passive: true });
    box.addEventListener('touchmove', leave, { passive: true });
    box.addEventListener('pointerdown', onPointer);
    box.addEventListener('keydown', onKey);
    box.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(settled);
      window.clearTimeout(reading);
      camera.release?.();
      workspace?.removeEventListener(BAR_RESIZED, covered);
      resized.disconnect();
      box.removeEventListener('wheel', leave);
      box.removeEventListener('touchmove', leave);
      box.removeEventListener('pointerdown', onPointer);
      box.removeEventListener('keydown', onKey);
      box.removeEventListener('scroll', onScroll);
    };
  }, [camera, isVoiceInView, place, places, player, resume, scroller, seeLine, updateAway]);

  return { away, returnToVoice, playFrom, follow, visit, detour, hold, makeRoom };
}
