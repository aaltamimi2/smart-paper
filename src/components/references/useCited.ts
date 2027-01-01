import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { linesOf } from '../../lib/reader/lines';

/** What the reader tapped in the text, open in a card */
export interface Cited {
  /** The entries of the reference list that stand together there, and the one that is shown */
  group: number[];
  ref: number;
  /** A figure or table in their place, by its passage */
  float?: number;
  /** The tapped line on the screen, which the card leaves in sight */
  line: { top: number; bottom: number; left: number; right: number };
}

const CITE = '.rd-cite';
const numbers = (list = '') => list.split(' ').filter(Boolean).map(Number);

/** The line of a mention that was tapped, since one can go over two lines */
function lineOf(el: HTMLElement, y?: number): Cited['line'] {
  const lines = linesOf(el);
  const { top, bottom, left, right } = lines.find((l) => y !== undefined && y >= l.top - 4 && y <= l.bottom + 4) ?? lines[0] ?? el.getBoundingClientRect();
  return { top, bottom, left, right };
}

/**
 * Opens what a source number or a figure's name in the text leads to. The page stays where it is, and the voice
 * doesn't hear of the tap, nor of the one that closes the card.
 */
export function useCited(scroller: RefObject<HTMLElement | null>, isOn: boolean) {
  const [cited, setCited] = useState<Cited | null>(null);
  const isOpen = useRef(false);
  isOpen.current = cited !== null;
  const cameFrom = useRef<HTMLElement | null>(null);
  const close = useCallback(() => {
    setCited(null);
    // Back to the word for those who came by keyboard
    if (cameFrom.current?.isConnected) cameFrom.current.focus({ preventScroll: true });
    cameFrom.current = null;
  }, []);

  useEffect(() => {
    const box = scroller.current;
    if (!box || !isOn) return;
    const open = (el: HTMLElement, y?: number) => {
      const { refs, group, float, entry } = el.dataset;
      const [ref] = numbers(refs ?? entry);
      setCited({ group: numbers(group ?? refs ?? entry), ref: ref ?? -1, ...(float !== undefined && { float: Number(float) }), line: lineOf(el, y) });
    };
    const onClick = (e: MouseEvent) => {
      const target = e.target as Element;
      if (window.getSelection()?.isCollapsed === false || target.closest('.rf-card')) return;
      const el = target.closest<HTMLElement>(`${CITE}, [data-entry]`);
      if (el) open(el, e.clientY);
      else if (isOpen.current && !target.closest('button, a, input, textarea, select')) close();
      else return;
      e.stopPropagation();
      e.preventDefault();
    };
    const onKey = (e: KeyboardEvent) => {
      const el = (e.target as Element).closest<HTMLElement>(CITE);
      if (e.key !== 'Enter' || !el) return;
      e.preventDefault();
      open(el);
      cameFrom.current = el;
    };
    box.addEventListener('click', onClick, true);
    box.addEventListener('keydown', onKey);
    return () => {
      box.removeEventListener('click', onClick, true);
      box.removeEventListener('keydown', onKey);
    };
  }, [close, isOn, scroller]);

  useEffect(() => {
    if (!cited) return;
    const onKey = (e: KeyboardEvent) => {
      // The big picture closes first
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [cited, close]);

  const choose = useCallback((ref: number) => setCited((now) => now && { ...now, ref }), []);
  return { cited, close, choose };
}
