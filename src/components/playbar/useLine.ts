import { useCallback, useEffect, useState, useSyncExternalStore, type RefObject } from 'react';

/** Phones, held either way */
const LINE_SCREEN = '(max-width: 600px), (max-height: 500px)';
const FOLD_AFTER_MS = 6000;

const query = () => window.matchMedia(LINE_SCREEN);
const watch = (onChange: () => void) => {
  const screen = query();
  screen.addEventListener('change', onChange);
  return () => screen.removeEventListener('change', onChange);
};

/**
 * On a phone the bar is one small line, which unfolds to all controls. It folds again when the page is
 * touched, and by itself when `foldsAlone` and nobody has touched it for a while. The tap that folds it
 * does nothing else, because a tap on a sentence would move the voice there.
 */
export function useLine(bar: RefObject<HTMLElement | null>, foldsAlone: boolean) {
  const isPhone = useSyncExternalStore(watch, () => query().matches);
  const [isUnfolded, setUnfolded] = useState(false);
  const unfold = useCallback(() => setUnfolded(true), []);
  const fold = useCallback(() => setUnfolded(false), []);

  useEffect(() => {
    if (!isPhone || !isUnfolded) return;
    let timer = 0;
    const wait = () => {
      window.clearTimeout(timer);
      if (foldsAlone) timer = window.setTimeout(fold, FOLD_AFTER_MS);
    };
    const onPointer = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      // The queue and other dialogs opened from the bar lie outside it
      if (bar.current?.contains(target) || target.closest('dialog')) return wait();
      fold();
      if (!target.closest('.rd-scroll, .vd-scroll')) return;
      const swallow = (click: MouseEvent) => {
        click.preventDefault();
        click.stopPropagation();
      };
      window.addEventListener('click', swallow, { capture: true, once: true });
      // The click comes right after the finger is lifted. After a scroll there is none.
      const stop = () => window.setTimeout(() => window.removeEventListener('click', swallow, true), 50);
      window.addEventListener('pointerup', stop, { once: true });
      window.addEventListener('pointercancel', stop, { once: true });
    };
    wait();
    document.addEventListener('pointerdown', onPointer, true);
    document.addEventListener('pointerup', wait, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('pointerup', wait, true);
    };
  }, [bar, fold, foldsAlone, isPhone, isUnfolded]);

  return { isLine: isPhone && !isUnfolded, unfold, fold: isPhone && isUnfolded ? fold : null };
}
