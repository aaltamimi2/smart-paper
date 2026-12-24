import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { coverOf, HOME, isWide, settle, step, type BarPlace, type Spot } from '../../lib/barPlace';

const PLACES_KEY = 'smart_paper_bar_place_v1';
/** A press that moves less than this is a tap */
const DRAG_FROM = 6;
/** Parts of the bar with a drag or a text selection of their own */
const OWN_DRAG = 'input, textarea, .timeline-track, .pb-messages, [data-own-drag]';

/** Full screen has a place of its own, since the bar is often wanted somewhere else there. */
type Mode = 'window' | 'full';
const START: Record<Mode, BarPlace> = { window: { ...HOME, small: false }, full: { ...HOME, small: false } };

function loadPlaces(): Record<Mode, BarPlace> {
  try {
    const saved = JSON.parse(localStorage.getItem(PLACES_KEY) ?? '{}');
    return { window: { ...START.window, ...saved.window }, full: { ...START.full, ...saved.full } };
  } catch {
    return START;
  }
}

export interface Dock {
  place: BarPlace;
  isDragging: boolean;
  /** Where the bar would come to rest if it were let go now */
  landing: Spot | null;
  setSmall: (small: boolean) => void;
  /** Moves the bar one place over, for the arrow keys */
  nudge: (x: number, y: number) => void;
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
}

/**
 * Lets the bar be dragged anywhere inside `area`, and remembers where it was left on this device. Its place
 * is kept as a share of the free room, so a corner stays a corner when the window or the bar changes size.
 */
export function useDock(area: RefObject<HTMLElement | null>, bar: RefObject<HTMLElement | null>): Dock {
  const [places, setPlaces] = useState(loadPlaces);
  const [mode, setMode] = useState<Mode>(() => (document.fullscreenElement ? 'full' : 'window'));
  const [landing, setLanding] = useState<Spot | null>(null);
  const [isDragging, setDragging] = useState(false);
  const place = places[mode];

  useEffect(() => {
    const onChange = () => setMode(document.fullscreenElement ? 'full' : 'window');
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const change = useCallback(
    (patch: Partial<BarPlace>) =>
      setPlaces((all) => {
        const next = { ...all, [mode]: { ...all[mode], ...patch } };
        try {
          localStorage.setItem(PLACES_KEY, JSON.stringify(next));
        } catch {
          // Private browsing: the place lasts until the page closes
        }
        return next;
      }),
    [mode]
  );

  const latest = useRef(place);
  latest.current = place;

  const stopDrag = useRef<() => void>(() => {});
  useEffect(() => () => stopDrag.current(), []);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const el = bar.current;
      const room = area.current;
      if (e.button !== 0 || !e.isPrimary || !el || !room || (e.target as HTMLElement).closest(OWN_DRAG)) return;
      const { pointerId, clientX: fromX, clientY: fromY } = e;
      const grabbed = el.getBoundingClientRect();
      // The bar may change its width as it leaves its home, so the grip is kept as a share of it
      const grip = { x: (fromX - grabbed.left) / grabbed.width, y: (fromY - grabbed.top) / grabbed.height };
      let moving = false;
      let pointer = { x: fromX, y: fromY };
      let trail = [{ x: fromX, y: fromY, at: e.timeStamp }];

      /** Where the bar stands with the pointer at this point */
      const spotAt = (x: number, y: number): Spot => {
        const box = room.getBoundingClientRect();
        const freeX = box.width - el.offsetWidth;
        const freeY = box.height - el.offsetHeight;
        const share = (at: number, free: number, now: number) => (free < 24 ? now : Math.max(0, Math.min(1, at / free)));
        return {
          x: share(x - grip.x * el.offsetWidth - box.left, freeX, 0.5),
          y: share(y - grip.y * el.offsetHeight - box.top, freeY, latest.current.y),
        };
      };
      const freeRoom = () => ({ x: room.clientWidth - el.offsetWidth, y: room.clientHeight - el.offsetHeight });
      const draw = () => {
        const spot = spotAt(pointer.x, pointer.y);
        el.style.setProperty('--x', String(spot.x));
        el.style.setProperty('--y', String(spot.y));
        const rest = settle(spot, freeRoom());
        setLanding((now) => (now?.x === rest.x && now.y === rest.y ? now : rest));
      };
      const resized = new ResizeObserver(draw);

      const onMove = (move: PointerEvent) => {
        if (move.pointerId !== pointerId) return;
        pointer = { x: move.clientX, y: move.clientY };
        if (!moving) {
          if (Math.hypot(pointer.x - fromX, pointer.y - fromY) < DRAG_FROM) return;
          moving = true;
          el.setPointerCapture(pointerId);
          el.classList.add('is-dragged');
          setDragging(true);
          resized.observe(el);
        }
        trail = [...trail.filter((p) => move.timeStamp - p.at < 90), { ...pointer, at: move.timeStamp }];
        draw();
      };
      const finish = () => {
        stopDrag.current = () => {};
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        resized.disconnect();
        el.classList.remove('is-dragged');
        setDragging(false);
        setLanding(null);
      };
      const onUp = (up: PointerEvent) => {
        if (up.pointerId !== pointerId) return;
        if (moving) {
          // The button the drag began on must not be pressed by it
          const swallow = (click: MouseEvent) => {
            click.preventDefault();
            click.stopPropagation();
          };
          window.addEventListener('click', swallow, { capture: true, once: true });
          window.setTimeout(() => window.removeEventListener('click', swallow, true), 0);
          // A flick carries the bar on a little, so a corner can be reached with a short throw
          const first = trail[0];
          const time = Math.max(16, up.timeStamp - first.at);
          const carry = up.timeStamp - trail[trail.length - 1].at > 60 ? 0 : 160 / time;
          const thrown = spotAt(up.clientX + (up.clientX - first.x) * carry, up.clientY + (up.clientY - first.y) * carry);
          const rest = settle(thrown, freeRoom());
          el.style.setProperty('--x', String(rest.x));
          el.style.setProperty('--y', String(rest.y));
          change(rest);
        }
        finish();
      };
      const onCancel = (cancel: PointerEvent) => {
        if (cancel.pointerId !== pointerId) return;
        el.style.setProperty('--x', String(latest.current.x));
        el.style.setProperty('--y', String(latest.current.y));
        finish();
      };
      stopDrag.current = finish;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    },
    [area, bar, change]
  );

  const setSmall = useCallback((small: boolean) => change({ small }), [change]);
  const nudge = useCallback((x: number, y: number) => change(step(latest.current, x, y)), [change]);

  return { place, isDragging, landing, setSmall, nudge, onPointerDown };
}

/** The height of the floating buttons above the page, which the bar never covers (--rd-bar) */
const TOP_BUTTONS = 64;

/**
 * Tells the page which part of it lies behind the bar, so that the line being read never does.
 * In the middle of an edge the bar is a border of the page, which ends there. Elsewhere the page goes on
 * behind the bar, and only the reading line keeps clear of it. It also does behind the small line on phones.
 */
export function useCover(area: RefObject<HTMLElement | null>, bar: RefObject<HTMLElement | null>, place: BarPlace, isDragging: boolean, isLine: boolean) {
  const { x, y } = place;
  useLayoutEffect(() => {
    const el = bar.current;
    const room = area.current;
    const workspace = room?.closest<HTMLElement>('.watch-workspace');
    if (isDragging || !el || !room || !workspace) return;
    let last = '';
    const measure = () => {
      const layout = workspace.querySelector('.reader-layout')?.getBoundingClientRect();
      if (!layout) return;
      const isHidden = !el.offsetHeight;
      const box = room.getBoundingClientRect();
      // Where the bar is going, also while it is still on its way
      const left = box.left + x * (box.width - el.offsetWidth);
      const top = box.top + y * (box.height - el.offsetHeight);
      const barBox = { left, right: left + el.offsetWidth, top, bottom: top + el.offsetHeight };
      const view = { top: layout.top + TOP_BUTTONS, bottom: layout.bottom };
      const { text, figure } = regionsOf(workspace);

      const overText = coverOf(barBox, view, isHidden ? null : text);
      const overFigure = coverOf(barBox, view, isHidden ? null : figure);
      const atEdge = isWide(place);
      const endsPage = atEdge && !(isLine && workspace.querySelector('.rd-page') && !workspace.querySelector('.vd'));
      const values: Record<string, number> = {
        '--transport-height': atEdge ? overText.bottom : 0,
        '--transport-top': atEdge ? overText.top : 0,
        '--page-bottom': endsPage ? overText.bottom : 0,
        '--page-top': endsPage ? overText.top : 0,
        '--float-bottom': endsPage ? 0 : overText.bottom,
        '--float-top': endsPage ? 0 : overText.top,
        '--beside-bottom': overFigure.bottom,
        '--beside-top': overFigure.top,
      };
      const key = Object.values(values).join();
      if (key === last) return;
      last = key;
      for (const [name, value] of Object.entries(values)) workspace.style.setProperty(name, `${Math.ceil(value)}px`);
      workspace.dispatchEvent(new CustomEvent(COVER_CHANGED));
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    resized.observe(room);
    const page = workspace.querySelector('.rd-page');
    if (page) resized.observe(page);
    // Read and video lay their text out differently
    const swapped = new MutationObserver(measure);
    const layout = workspace.querySelector('.reader-layout');
    if (layout) swapped.observe(layout, { childList: true });
    return () => {
      resized.disconnect();
      swapped.disconnect();
    };
    // `place` is a new object whenever it changes
  }, [area, bar, isDragging, isLine, place, x, y]);
}

/** Sent to the workspace when another part of the page lies behind the bar */
export const COVER_CHANGED = 'smartpaper:cover';

/** The columns that hold the text and, in the video, the figure beside it. */
function regionsOf(workspace: HTMLElement): { text: Region; figure: Region | null } {
  const video = workspace.querySelector('.reader-layout > .vd');
  if (!video) {
    const page = workspace.querySelector('.rd-page');
    const box = page?.getBoundingClientRect();
    if (!page || !box) return { text: null, figure: null };
    const style = getComputedStyle(page);
    return {
      text: { left: box.left + parseFloat(style.paddingLeft), right: box.right - parseFloat(style.paddingRight) },
      figure: null,
    };
  }
  const box = video.getBoundingClientRect();
  if (box.width <= box.height) return { text: { left: box.left, right: box.right }, figure: null };
  const gap = Math.max(20, Math.min(64, box.width * 0.04));
  const column = video.querySelector<HTMLElement>('.vd-column')?.offsetWidth ?? box.width / 2;
  // The text stands in the middle, and moves to the left when a figure comes up
  return {
    text: { left: box.left + gap, right: box.left + (box.width + column) / 2 },
    figure: { left: box.left + column + gap * 2, right: box.right - gap },
  };
}
type Region = { left: number; right: number } | null;
