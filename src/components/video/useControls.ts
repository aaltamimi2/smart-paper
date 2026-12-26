import { useEffect, type RefObject } from 'react';
import type { ShownPlayer } from '../../lib/playback/PaperPlayer';
import { hasClosedMenu } from '../useDismiss';

const HIDE_AFTER_MS = 3200;
/** Something is open, or a key press has put the focus on a control. The play bar has no say while it is hidden. */
const IN_USE = [
  '[aria-expanded="true"]:not(.is-theater .transport-bar *)',
  '.watch-workspace:not(.is-theater) :is(.transport-notice:not(:has(.btn)), .pb-said:not(:empty), .pb-live)',
  '.companion-panel, .vd-notice, .timeline-track.dragging',
  ':is(.rd-toolbar, .transport-bar, .vd-controls) :focus-visible',
].join();
/** What has a use of its own when it is pressed */
const CONTROL = 'button, a, input, label, dialog, .vd-controls, .vd-notice, .vd-live, .vd-back, .fv-cover, [data-note]';
/** Text that plays from where it is pressed, while the reader has stopped or scrolled off */
const TEXT_BY_EYE = '.vd.is-browsing :is(.rd-run, .rd-equation)';
/** Farther than this, in pixels, it was a drag */
const STILL = 10;

/**
 * Fades the buttons and the playback bar out while the paper plays and nobody touches the screen.
 * Any movement, tap or key brings them back.
 *
 * A press on the picture pauses and plays, unless all it did was to close a menu. The text of a stopped or scrolled page
 * plays from the sentence that is pressed, but not right after a press that stopped it: that goes on from the same word.
 */
export function useControls(view: RefObject<HTMLElement | null>, player: ShownPlayer): void {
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
    /** Asked when it goes down: by the time of the click the film has drawn new words, and the buttons that come back may lie there. */
    let press: { by: PointerEvent; isOnText: boolean } | null = null;
    let stoppedByPress = false;
    const lookAround = () => {
      stoppedByPress = false;
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element;
      const isOnPicture = target.closest('.vd') && !target.closest(CONTROL);
      press = isOnPicture ? { by: e, isOnText: Boolean(target.closest(TEXT_BY_EYE)) } : null;
      if (target.matches('.vd-scroll') && e.offsetX > target.clientWidth) lookAround();
      wake();
    };
    const onClick = (e: MouseEvent) => {
      if (!press) return;
      const { by, isOnText } = press;
      press = null;
      if (Math.hypot(e.clientX - by.clientX, e.clientY - by.clientY) > STILL) return;
      const closedMenu = hasClosedMenu(by);
      if (isOnText && !stoppedByPress && !closedMenu) return;
      e.preventDefault();
      e.stopPropagation();
      if (closedMenu) return;
      const { isPlaying } = player.getSnapshot();
      player.toggle();
      stoppedByPress = isPlaying;
    };
    let wasPlaying = player.getSnapshot().isPlaying;
    const unsubscribe = player.subscribe(() => {
      const { isPlaying } = player.getSnapshot();
      if (isPlaying !== wasPlaying) wake();
      if (isPlaying) lookAround();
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
    screen.addEventListener('wheel', lookAround, { passive: true });
    screen.addEventListener('touchmove', lookAround, { passive: true });
    window.addEventListener('keydown', wake);
    return () => {
      window.clearTimeout(timer);
      unsubscribe();
      screen.classList.remove('is-idle');
      screen.removeEventListener('pointerdown', onPointerDown, true);
      screen.removeEventListener('click', onClick, true);
      screen.removeEventListener('pointermove', onMove);
      screen.removeEventListener('wheel', lookAround);
      screen.removeEventListener('touchmove', lookAround);
      window.removeEventListener('keydown', wake);
    };
  }, [player, view]);
}
