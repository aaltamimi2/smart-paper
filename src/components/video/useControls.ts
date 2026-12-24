import { useEffect, type RefObject } from 'react';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';

const HIDE_AFTER_MS = 3200;
/** Something is open, or a key press has put the focus on a control. The play bar has no say while it is hidden. */
const IN_USE = [
  '[aria-expanded="true"]:not(.is-theater .transport-bar *)',
  '.watch-workspace:not(.is-theater) :is(.transport-notice:not(:has(.btn)), .pb-live)',
  '.companion-panel, .vd-notice, .timeline-track.dragging, .is-dragged',
  ':is(.rd-toolbar, .transport-bar, .vd-controls) :focus-visible',
].join();
/** What stays on the screen when the controls go works at the first tap */
const ALWAYS_THERE = '.vd-live, .vd-back.is-away, .rd-return';

/**
 * Fades the buttons and the playback bar out while the paper plays and nobody touches the screen.
 * Any movement, tap or key brings them back. The first tap only does that.
 */
export function useControls(view: RefObject<HTMLElement | null>, player: PaperPlayer): void {
  useEffect(() => {
    // The playback bar sits outside this view
    const screen = view.current?.closest<HTMLElement>('.watch-workspace');
    if (!screen) return;
    let timer = 0;
    const hide = () => {
      const isBusy = !player.getSnapshot().isPlaying || screen.querySelector(IN_USE) || document.querySelector('dialog[open]');
      if (isBusy) wake();
      else screen.classList.add('is-idle');
    };
    const wake = () => {
      screen.classList.remove('is-idle');
      window.clearTimeout(timer);
      timer = window.setTimeout(hide, HIDE_AFTER_MS);
    };
    let swallow = false;
    const onPointerDown = (e: PointerEvent) => {
      swallow = e.pointerType !== 'mouse' && screen.classList.contains('is-idle') && !(e.target as Element).closest(ALWAYS_THERE);
      wake();
    };
    const onClick = (e: MouseEvent) => {
      if (!swallow) return;
      swallow = false;
      e.preventDefault();
      e.stopPropagation();
    };
    let wasPlaying = player.getSnapshot().isPlaying;
    const unsubscribe = player.subscribe(() => {
      const { isPlaying } = player.getSnapshot();
      if (isPlaying !== wasPlaying) wake();
      wasPlaying = isPlaying;
    });
    const onMove = (e: PointerEvent) => {
      // The page moving under a still mouse also reports a move
      if (e.pointerType === 'mouse' && (e.movementX || e.movementY)) wake();
    };
    wake();
    screen.addEventListener('pointerdown', onPointerDown, true);
    screen.addEventListener('click', onClick, true);
    screen.addEventListener('pointermove', onMove);
    window.addEventListener('keydown', wake);
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
      screen.classList.remove('is-idle');
      screen.removeEventListener('pointerdown', onPointerDown, true);
      screen.removeEventListener('click', onClick, true);
      screen.removeEventListener('pointermove', onMove);
      window.removeEventListener('keydown', wake);
    };
  }, [player, view]);
}
