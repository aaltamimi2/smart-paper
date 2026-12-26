import { useRef, type PointerEvent, type RefObject } from 'react';
import { NARROW_SCREEN } from '../reader/ReaderToolbar';

const FAR_ENOUGH = 70;

/** Lets a sheet be pulled down by the element that gets these handlers, on the screens where it stands at the lower edge. Its buttons go on working. */
export function useSwipeDown(sheet: RefObject<HTMLElement | null>, onClose: () => void, onScreen = NARROW_SCREEN) {
  const startY = useRef<number | null>(null);
  const pulled = (e: PointerEvent) => (startY.current === null ? 0 : Math.max(0, e.clientY - startY.current));
  const move = (to: number, transition = '') => {
    if (!sheet.current) return;
    sheet.current.style.transition = transition;
    sheet.current.style.transform = to ? `translateY(${to}px)` : '';
  };
  const letGo = () => {
    startY.current = null;
    move(0, 'transform 200ms ease');
  };
  return {
    onPointerDown: (e: PointerEvent) => {
      if (e.isPrimary && e.button === 0 && window.matchMedia(onScreen).matches) startY.current = e.clientY;
    },
    onPointerMove: (e: PointerEvent) => {
      const by = pulled(e);
      // Taking the pointer only now leaves taps to the buttons
      if (by > 6) e.currentTarget.setPointerCapture(e.pointerId);
      if (by > 6 || sheet.current?.style.transform) move(by);
    },
    onPointerUp: (e: PointerEvent) => {
      if (pulled(e) > FAR_ENOUGH) onClose();
      else letGo();
    },
    onPointerCancel: letGo,
  };
}
