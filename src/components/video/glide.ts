import type { Camera } from '../reader/useFollowScroll';

/** How quickly the page catches up with the voice. It settles in about a second. */
const PULL = 4.2;
/** Where the line being read rests in the open part of the screen */
const REST = 0.42;
/** Words on one line differ this much in height, such as those with a superscript */
const SAME_LINE = 12;

/**
 * Glides the page like a camera that follows the voice, line by line, without stops and starts.
 * The scroller's scroll padding says how much of it lies behind the controls.
 */
export function createGlide(): Camera & { release: () => void } {
  let raf = 0;
  let target: number | null = null;
  let at = 0;
  let speed = 0;
  let last = 0;

  const release = () => {
    cancelAnimationFrame(raf);
    raf = 0;
    speed = 0;
  };

  const step = (box: HTMLElement, now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const off = at - target!;
    const push = (speed + PULL * off) * dt;
    const decay = Math.exp(-PULL * dt);
    at = target! + (off + push) * decay;
    speed = (speed - PULL * push) * decay;
    const arrived = Math.abs(at - target!) < 0.4 && Math.abs(speed) < 4;
    box.scrollTop = arrived ? target! : at;
    if (arrived) release();
    else raf = requestAnimationFrame((t) => step(box, t));
  };

  return {
    release,
    frame(box, line, block, { force, cut }) {
      const style = getComputedStyle(box);
      const top = parseFloat(style.scrollPaddingTop) || 0;
      const room = box.clientHeight - top - (parseFloat(style.scrollPaddingBottom) || 0);
      const view = box.getBoundingClientRect();
      // The first line of it, where the mark is too
      const spoken = line.getClientRects()[0] ?? line.getBoundingClientRect();
      const figure = block?.getBoundingClientRect();
      const fits = figure && figure.height <= room;
      const shown = fits ? figure : spoken;
      // Under a figure too tall for the screen, the caption being read keeps to the lower end
      const rest = fits ? 0.5 : figure ? 0.86 : REST;
      const wanted = box.scrollTop + (shown.top + shown.bottom) / 2 - view.top - top - room * rest;
      const next = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, wanted));

      const first = target === null;
      const isThere = !first && Math.abs(next - target!) < SAME_LINE && (raf || Math.abs(box.scrollTop - target!) < SAME_LINE);
      if (isThere && !force && !cut) return;
      target = next;
      if (first || cut || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        release();
        box.scrollTop = next;
        return;
      }
      if (!raf) at = box.scrollTop;
      // A long way is cut short, so a jump takes no longer than a step
      const far = view.height * 0.7;
      if (Math.abs(next - at) > view.height * 1.4) at = next - Math.sign(next - at) * far;
      if (raf) return;
      last = performance.now();
      raf = requestAnimationFrame((t) => step(box, t));
    },
  };
}
