import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

// The line being read stays between the buttons and BOTTOM. Past the lower end, the page moves up so that
// the line sits near the top again: a few calm moves a minute, like turning a page.
const BOTTOM = 0.72;
const REST = 0.2;
// The floating buttons cover the top of the page (--rd-bar)
const BAR = 64;

type Away = 'above' | 'below' | null;

/** Decides where the page goes when the voice moves, and takes it there. */
export interface Camera {
  /** `cut` goes there at once, as when the page was laid out again. `force` goes there even if the line is in view. */
  frame: (box: HTMLElement, line: HTMLElement, block: HTMLElement | null | undefined, how: { force: boolean; cut: boolean }) => void;
  /** Lets go of the page, because the reader took hold of it */
  release?: () => void;
}

const pageTurner: Camera = {
  frame(box, spoken, figure, { force }) {
    const view = box.getBoundingClientRect();
    const line = spoken.getBoundingClientRect();
    const block = figure?.getBoundingClientRect();
    const top = line.top - view.top;
    const bottom = line.bottom - view.top;

    let target: number | null = null;
    if (block) {
      // A figure and its caption are shown together, or as much of the figure as fits
      const room = view.height - BAR;
      const inView = block.top >= view.top + BAR && block.bottom <= view.bottom;
      if (block.height <= room) {
        if (!inView || force) target = block.top - view.top - BAR - (room - block.height) / 2;
      } else if (force || top < BAR || bottom > view.height) target = bottom - view.height * 0.94;
    } else if (force || top < BAR || bottom > view.height * BOTTOM) {
      target = top - view.height * REST;
    }
    if (target === null || Math.abs(target) < 2) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const far = Math.abs(target) > view.height * 2;
    box.scrollTo({ top: box.scrollTop + target, behavior: calm || far ? 'auto' : 'smooth' });
  },
};

/**
 * Keeps the voice in view, until the reader scrolls away to look at something else. Then the page
 * stays where they put it until they ask to go back.
 */
export function useFollowScroll(scroller: RefObject<HTMLDivElement | null>, paperId: string, camera: Camera = pageTurner) {
  const following = useRef(true);
  const spoken = useRef<{ line: HTMLElement; block?: HTMLElement | null } | null>(null);
  const [away, setAway] = useState<Away>(null);

  const place = useCallback(
    (force: boolean, cut = false) => {
      const box = scroller.current;
      const now = spoken.current;
      if (box && now?.line.isConnected) camera.frame(box, now.line, now.block, { force, cut });
    },
    [camera, scroller]
  );

  const updateAway = useCallback(() => {
    const box = scroller.current;
    const line = spoken.current?.line;
    if (following.current || !box || !line?.isConnected) return setAway(null);
    const view = box.getBoundingClientRect();
    const at = line.getBoundingClientRect();
    setAway(at.bottom < view.top + BAR ? 'above' : at.top > view.bottom ? 'below' : null);
  }, [scroller]);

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
    setAway(null);
  }, []);

  const returnToVoice = useCallback(() => {
    resume();
    place(true);
  }, [place, resume]);

  useEffect(resume, [paperId, resume]);

  // Only a person's own scrolling stops the page from following. The page's own moves don't.
  useEffect(() => {
    const box = scroller.current;
    if (!box) return;
    const leave = () => {
      following.current = false;
      camera.release?.();
    };
    const onKey = (e: KeyboardEvent) => {
      if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(e.key)) leave();
    };
    const onPointer = (e: PointerEvent) => {
      // A press on the box itself, outside its content, is the scroll bar
      if (e.target === box && e.offsetX > box.clientWidth) leave();
    };
    let settled = 0;
    const onScroll = () => {
      if (following.current) return;
      updateAway();
      // A small nudge that leaves the voice on screen isn't leaving
      window.clearTimeout(settled);
      settled = window.setTimeout(() => {
        const line = spoken.current?.line.getBoundingClientRect();
        const view = box.getBoundingClientRect();
        if (line && line.top >= view.top && line.bottom <= view.bottom) resume();
      }, 1500);
    };
    // Turning the phone or changing the text size moves every line
    const resized = new ResizeObserver(() => following.current && place(false, true));
    resized.observe(box);
    if (box.firstElementChild) resized.observe(box.firstElementChild);
    box.addEventListener('wheel', leave, { passive: true });
    box.addEventListener('touchmove', leave, { passive: true });
    box.addEventListener('pointerdown', onPointer);
    box.addEventListener('keydown', onKey);
    box.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.clearTimeout(settled);
      camera.release?.();
      resized.disconnect();
      box.removeEventListener('wheel', leave);
      box.removeEventListener('touchmove', leave);
      box.removeEventListener('pointerdown', onPointer);
      box.removeEventListener('keydown', onKey);
      box.removeEventListener('scroll', onScroll);
    };
  }, [camera, place, resume, scroller, updateAway]);

  return { away, returnToVoice, resume, follow };
}
