import type { PagePlace } from '../../types/paper';
import { placeOn } from '../../lib/reader/lines';
import { breadthOf, fragmentAt, fragmentOf, groundOf, laneOf, placeAt, type Ground, type SheetSpot } from '../../lib/sheets/ground';
import type { Sheets } from '../../lib/sheets/openSheets';
import { BAR, freeView, glideOver, pageTurn, type Camera, type PlaceReader } from './useFollowScroll';

/** Below this width the page of a journal can't be read as a whole, so its column fills the screen */
const NARROW = 700;
/** On a large screen, pages don't grow wider than this by themselves */
const WIDEST = 1100;
/** Beside a page, and beside a column that fills the screen */
const SIDE = 16;
const COLUMN_SIDE = 10;
/** Lines on a phone are no higher than this, in pixels, however narrow the column is */
const HIGHEST_LINE = 24;
/** Pages are at most this wide, and no narrower than this share of the view */
const MOST = 4000;
const LEAST = 0.5;
/** A column has to be this much wider or narrower before the page changes its size for it */
const CHANGE = 0.12;
/** The lines of a phone's canvas take memory, and it gives a page only so much */
const INK_PHONE = 2000;
const INK = 2800;

export interface SheetSize {
  /** Of a page, in pixels */
  width: number;
  /** Whether there is room for notes beside the page */
  hasRoom: boolean;
}

/** A part of a page, and of which block, where that is known */
interface Part {
  block?: number;
  page: number;
  x0: number;
  x1: number;
}

/** Where the pages of a PDF are on the screen and how large, and the way to a place on them. */
export class SheetView {
  readonly ground: Ground;
  private box: HTMLElement | null = null;
  private stack: HTMLElement | null = null;
  private width = 0;
  private zoom = 1;
  /** What fits on a narrow screen now: from its left to its right edge, in widths of the page */
  private lane: [number, number];
  /** What the notes under the pages add above each one, in pixels */
  private rooms: number[] = [];
  private toDraw: { page: HTMLElement; draw: () => Promise<void> }[] = [];
  private drawing = new Set<HTMLElement>();
  private wasNarrow = false;
  private onPinch: (zoom: number) => void = () => {};
  private glide: Animation | null = null;
  private size: SheetSize = { width: 0, hasRoom: false };
  private listeners = new Set<() => void>();
  private sheets: Sheets;
  private canNote: boolean;

  constructor(sheets: Sheets, canNote: boolean) {
    this.sheets = sheets;
    this.canNote = canNote;
    this.ground = groundOf(sheets.blocks, sheets, sheets.heights);
    // A paper begins with its title, which goes across the page
    this.lane = breadthOf(this.ground, 1);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getSize = (): SheetSize => this.size;

  /** Call before anything is shown. `onPinch` hears of a new size that the reader gave the pages with their fingers. */
  attach(box: HTMLElement, stack: HTMLElement, zoom: number, onPinch: (zoom: number) => void): () => void {
    this.box = box;
    this.stack = stack;
    this.zoom = zoom;
    this.onPinch = onPinch;
    this.rooms.forEach((room, page) => stack.style.setProperty(`--r${page}`, `${room}px`));
    this.width = 0;
    this.fit();
    const resized = new ResizeObserver(() => this.fit());
    resized.observe(box);
    const letGo = this.takePinches(box, stack);
    return () => {
      resized.disconnect();
      letGo();
      this.glide?.cancel();
      this.box = this.stack = null;
    };
  }

  /** How much larger or smaller the pages are than they would be by themselves */
  setZoom(zoom: number): void {
    if (Math.abs(zoom - this.zoom) < 1e-3 || !this.box) return;
    this.zoom = zoom;
    const view = freeView(this.box);
    const { left, width } = this.box.getBoundingClientRect();
    this.resize(this.wanted(), { x: left + width / 2, y: view.top + view.height * 0.3 });
  }

  setRooms(rooms: number[]): void {
    if (String(rooms) === String(this.rooms)) return;
    this.rooms = rooms;
    rooms.forEach((room, page) => this.stack?.style.setProperty(`--r${page}`, `${room}px`));
  }

  /** How many pixels a page is drawn with. On a phone always as many as it may need, so that it isn't drawn again for each column. */
  inkWidth(): number {
    const share = window.devicePixelRatio || 1;
    if (!this.isNarrow()) return Math.min(INK, this.width * share);
    return Math.min(INK_PHONE, Math.max(this.width, this.widthFor(this.ground.column)) * share);
  }

  /**
   * Draws a page when its turn has come: first the one that fills most of the view, since a page full of pictures can
   * take seconds. One that is in view waits only for another in view.
   */
  draw(page: HTMLElement, draw: () => Promise<void>): void {
    this.toDraw = [...this.toDraw.filter((d) => d.page !== page), { page, draw }];
    // Several pages come near in the same breath
    window.setTimeout(() => this.drawNext());
  }

  private drawNext(): void {
    const view = this.box?.getBoundingClientRect();
    if (!view || !this.toDraw.length) return;
    const shownOf = (page: HTMLElement) => {
      const { top, bottom } = page.getBoundingClientRect();
      return Math.max(0, Math.min(bottom, view.bottom) - Math.max(top, view.top));
    };
    const next = this.toDraw.map((d) => ({ ...d, shown: shownOf(d.page) })).reduce((a, b) => (b.shown > a.shown ? b : a));
    if (this.drawing.size && (!next.shown || [...this.drawing].some((page) => shownOf(page)))) return;
    this.toDraw = this.toDraw.filter((d) => d.page !== next.page);
    this.drawing.add(next.page);
    void next.draw().finally(() => {
      this.drawing.delete(next.page);
      this.drawNext();
    });
  }

  readonly camera: Camera = {
    frame: (box, spoken, figure, { force, cut }) => {
      if (this.glide) {
        // Nothing can be measured while the page changes its size
        if (!force && !cut) return;
        this.glide.finish();
      }
      const before = this.stack?.getBoundingClientRect();
      const isTurned = this.turnTo(figure ?? spoken, spoken);
      const view = freeView(box);
      const line = placeOn(spoken);
      const down = pageTurn(view, line, figure ? placeOn(figure) : undefined, force || isTurned);
      const aside = this.aside(box, line);
      if (!down && !aside) return;
      const to = { top: box.scrollTop + down, left: box.scrollLeft + aside };
      if (!isTurned || !before) return box.scrollTo({ ...to, behavior: cut && aside ? 'auto' : glideOver(view, down) });
      box.scrollTo({ ...to, behavior: 'auto' });
      if (!cut && glideOver(view, 0) === 'smooth') this.glideFrom(before);
    },
    turnTo: (el) => {
      this.glide?.finish();
      if (this.box && this.turnTo(el, el)) return;
      if (this.box) this.box.scrollLeft += this.aside(this.box, placeOn(el));
    },
  };

  readonly places: PlaceReader = {
    read: (box, down = 0) => {
      if (!this.stack) return null;
      this.glide?.finish();
      const stack = this.stack.getBoundingClientRect();
      const view = box.getBoundingClientRect();
      const spot = this.spotAt(view.top + BAR + down - stack.top);
      const [left, right] = [(view.left - stack.left) / this.width, (view.left + box.clientWidth - stack.left) / this.width];
      const place = placeAt(this.ground, this.sheets.blocks, spot, [Math.max(0, left), Math.min(1, right)]);
      const exact = (n: number) => Math.round(n * 1e4) / 1e4;
      return place && { ...place, sheet: [spot.page, exact(spot.y), exact(left)] };
    },
    show: (box, place) => {
      const found = fragmentOf(this.ground, this.sheets.blocks, place);
      if (!found || !this.stack) return false;
      this.glide?.finish();
      this.lane = this.laneFrom(found.fragment);
      this.resize(this.wanted());
      this.goTo(box, place, found.fragment.page, found.y);
      return true;
    },
    keep: (box, place) => {
      const found = fragmentOf(this.ground, this.sheets.blocks, place);
      if (!found || !this.stack || this.glide) return false;
      this.goTo(box, place, found.fragment.page, found.y);
      return true;
    },
  };

  private goTo(box: HTMLElement, { sheet }: PagePlace, page: number, y: number): void {
    const stack = this.stack!.getBoundingClientRect();
    const view = box.getBoundingClientRect();
    const isKnown = sheet && sheet[0] >= 1 && sheet[0] < this.ground.tops.length;
    const top = isKnown ? this.pixelOf({ page: sheet[0], y: sheet[1] }) : this.pixelOf({ page, y });
    // The exact place in the gap above a page, or the first line with a little air
    const down = stack.top + top - view.top - BAR - (isKnown ? 0 : 6);
    const left = isKnown && this.isNarrow() ? stack.left + sheet[2] * this.width - view.left : this.aside(box);
    if (Math.abs(down) >= 1 || Math.abs(left) >= 1) box.scrollTo({ top: box.scrollTop + down, left: box.scrollLeft + left, behavior: 'auto' });
  }

  private isNarrow = () => (this.box?.clientWidth ?? 0) < NARROW;

  /** The place on the pages at a height of the stack */
  private spotAt(px: number): SheetSpot {
    const { tops } = this.ground;
    let page = tops.length - 1;
    while (page > 1 && this.pixelOf({ page, y: 0 }) > px) page--;
    return { page, y: (px - this.pixelOf({ page, y: 0 })) / this.width };
  }

  private pixelOf({ page, y }: SheetSpot): number {
    return (this.ground.tops[page] / 1000 + y) * this.width + (this.rooms[page] ?? 0);
  }

  private laneFrom(part: Part): [number, number] {
    // A heading is as wide as what it stands above
    const at = part.block === undefined ? -1 : this.ground.fragments.findIndex((f) => f.block === part.block);
    const next = this.ground.fragments[at + 1];
    const isHeading = at >= 0 && this.sheets.blocks[part.block!].kind === 'heading' && next?.page === part.page;
    return laneOf(this.ground, isHeading ? next : part);
  }

  /** Where an element is on the pages */
  private partAt(el: HTMLElement): Part | undefined {
    if (!this.stack) return undefined;
    const stack = this.stack.getBoundingClientRect();
    const at = placeOn(el);
    if (!at.width) return undefined;
    const { page, y } = this.spotAt((at.top + at.bottom) / 2 - stack.top);
    const [x0, x1] = [(at.left - stack.left) / this.width, (at.right - stack.left) / this.width];
    return fragmentAt(this.ground, page, (x0 + x1) / 2, y) ?? { page, x0, x1 };
  }

  /** Makes room for the column of an element on a narrow screen. Answers whether the pages have another size now. */
  private turnTo(el: HTMLElement, spoken: HTMLElement): boolean {
    if (!this.isNarrow()) return false;
    const part = this.partAt(el);
    if (!part) return false;
    const was = this.wanted();
    const lane = this.lane;
    this.lane = this.laneFrom(part);
    const width = this.wanted();
    const isCut = (this.lane[1] - this.lane[0]) * this.width > this.box!.clientWidth && width < this.width;
    if (Math.abs(width / was - 1) < CHANGE && !isCut) {
      // Another column of the same width, give or take
      const middle = (this.lane[0] + this.lane[1]) / 2;
      const half = (lane[1] - lane[0]) / 2;
      this.lane = [middle - half, middle + half];
      return false;
    }
    const at = placeOn(spoken);
    this.resize(width, { x: at.left, y: at.top });
    return true;
  }

  /** How far the page has to go sideways for the lane, or for a line where that is wider than the view */
  private aside(box: HTMLElement, line?: DOMRect): number {
    const stack = this.stack!.getBoundingClientRect();
    const view = { left: box.getBoundingClientRect().left, width: box.clientWidth };
    if (stack.width + 2 * SIDE <= view.width) return 0;
    const most = box.scrollWidth - box.clientWidth - box.scrollLeft;
    const within = (by: number) => Math.round(Math.min(most, Math.max(-box.scrollLeft, by)));
    const laneWidth = (this.lane[1] - this.lane[0]) * this.width;
    if (this.isNarrow() && laneWidth <= view.width) {
      const by = within(stack.left + this.lane[0] * this.width - view.left - (view.width - laneWidth) / 2);
      return Math.abs(by) < 3 ? 0 : by;
    }
    if (!line) return 0;
    const [left, right] = [line.left - view.left, line.right - view.left];
    return left >= SIDE && right <= view.width - SIDE ? 0 : within(left - Math.max(SIDE, view.width * 0.15));
  }

  /** How wide a page is by itself, and whether notes fit beside it */
  private natural(): number {
    const box = this.box!;
    if (this.isNarrow()) return this.widthFor(this.lane[1] - this.lane[0]);
    const room = this.noteRoom();
    return Math.min(WIDEST, box.clientWidth - (room || 2 * SIDE));
  }

  private widthFor(lane: number): number {
    const view = this.box!.clientWidth;
    return Math.max(view, Math.min((view - 2 * COLUMN_SIDE) / lane, HIGHEST_LINE / this.ground.line));
  }

  /** What the margin for notes takes, as in notes.css. 0 where there is none. */
  private noteRoom(): number {
    const box = this.box!;
    const em = parseFloat(getComputedStyle(box).fontSize);
    if (!this.canNote || box.clientWidth < 44 * em) return 0;
    return Math.ceil(4.3 * em + Math.min(17 * em, Math.max(11 * em, 0.24 * box.clientWidth)));
  }

  private wanted(): number {
    const view = this.box!.clientWidth;
    const least = this.isNarrow() ? view : view * LEAST;
    return Math.round(Math.min(MOST, Math.max(Math.min(least, this.natural()), this.natural() * this.zoom)));
  }

  private fit(): void {
    const was = this.width;
    const isNarrow = this.isNarrow();
    if (was && isNarrow !== this.wasNarrow && this.zoom !== 1) {
      // The phone was turned, and what was made larger for one way is far too large for the other
      this.zoom = 1;
      this.onPinch(1);
    }
    this.wasNarrow = isNarrow;
    this.resize(this.wanted());
    if (this.box && this.width !== was && this.isNarrow()) this.box.scrollLeft += this.aside(this.box);
  }

  /** Gives the pages another size. What is at `anchor` in the window stays there. */
  private resize(width: number, anchor?: { x: number; y: number }): void {
    const { box, stack } = this;
    if (!box || !stack) return;
    const room = this.noteRoom();
    const hasRoom = room > 0 && width + room <= box.clientWidth + 1;
    if (width === this.width && hasRoom === this.size.hasRoom) return;
    this.glide?.finish();
    const before = stack.getBoundingClientRect();
    const spot = anchor && this.width && this.spotAt(anchor.y - before.top);
    const across = anchor && this.width ? (anchor.x - before.left) / this.width : 0;
    this.width = width;
    box.style.setProperty('--u', `${width / 1000}px`);
    box.dataset.room = hasRoom ? 'beside' : 'none';
    if (anchor && spot) {
      const after = stack.getBoundingClientRect();
      box.scrollTo({
        top: box.scrollTop + after.top + this.pixelOf(spot) - anchor.y,
        left: box.scrollLeft + after.left + across * width - anchor.x,
        behavior: 'auto',
      });
    }
    this.size = { width, hasRoom };
    for (const listener of this.listeners) listener();
  }

  /** Lets the pages grow or shrink from where they were to where they are */
  private glideFrom(before: DOMRect): void {
    const stack = this.stack!;
    const now = stack.getBoundingClientRect();
    const from = `translate(${before.left - now.left}px, ${before.top - now.top}px) scale(${before.width / now.width})`;
    const glide = stack.animate([{ transform: from, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: 320, easing: 'ease-in-out' });
    this.glide = glide;
    const end = () => {
      if (this.glide === glide) this.glide = null;
    };
    glide.onfinish = glide.oncancel = end;
    // `finish` tells it only later
    const finish = glide.finish.bind(glide);
    glide.finish = () => {
      finish();
      end();
    };
  }

  /** Two fingers, or the wheel with Ctrl as a trackpad sends it, make the pages larger or smaller around that place. */
  private takePinches(box: HTMLElement, stack: HTMLElement): () => void {
    let from: { distance: number; x: number; y: number } | null = null;
    let scale = 1;
    let timer = 0;
    const range = () => [Math.min(1, (this.isNarrow() ? box.clientWidth : box.clientWidth * LEAST) / this.width), MOST / this.width];
    const show = (x: number, y: number) => {
      const [least, most] = range();
      scale = Math.min(most, Math.max(least, scale));
      const at = stack.getBoundingClientRect();
      if (!stack.style.transform) stack.style.transformOrigin = `${x - at.left}px ${y - at.top}px`;
      stack.style.transform = `scale(${scale})`;
    };
    const settle = () => {
      if (!from) return;
      const { x, y } = from;
      from = null;
      stack.style.transform = stack.style.transformOrigin = '';
      const width = Math.round(this.width * scale);
      if (Math.abs(scale - 1) > 0.01) {
        this.zoom = width / this.natural();
        this.resize(width, { x, y });
        this.onPinch(this.zoom);
      }
      scale = 1;
    };
    const fingers = ([a, b]: TouchList) => ({ distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
    const onTouch = (e: TouchEvent) => {
      if (e.touches.length !== 2) return settle();
      if (e.type === 'touchstart') {
        this.glide?.finish();
        from = fingers(e.touches);
        scale = 1;
      } else if (from) {
        e.preventDefault();
        scale = fingers(e.touches).distance / from.distance;
        show(from.x, from.y);
      }
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      this.glide?.finish();
      from ??= { distance: 1, x: e.clientX, y: e.clientY };
      scale *= Math.exp(-Math.max(-40, Math.min(40, e.deltaY)) / 120);
      show(from.x, from.y);
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, 160);
    };
    box.addEventListener('touchstart', onTouch, { passive: true });
    box.addEventListener('touchmove', onTouch, { passive: false });
    box.addEventListener('touchend', onTouch);
    box.addEventListener('touchcancel', onTouch);
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      window.clearTimeout(timer);
      box.removeEventListener('touchstart', onTouch);
      box.removeEventListener('touchmove', onTouch);
      box.removeEventListener('touchend', onTouch);
      box.removeEventListener('touchcancel', onTouch);
      box.removeEventListener('wheel', onWheel);
    };
  }
}
