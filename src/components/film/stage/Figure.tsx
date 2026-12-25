import { useEffect, useMemo, useRef, useState } from 'react';
import type { Box, FilmScene } from '../../../types/film';
import type { PaperAssetRecord, PaperSegment } from '../../../types/paper';
import type { Shown } from '../../../lib/film/state';
import { fitToInk, lookAt, placeLabel, placeOf, sound, tour, union, type Ink, type Size } from './camera';
import { moveTo, type Rect, type StageLayout } from './layout';
import { useWhenStill } from './useWhenStill';

interface FigureProps {
  scene: Extract<FilmScene, { kind: 'figure' }>;
  shown: Shown;
  segment?: PaperSegment;
  picture?: PaperAssetRecord;
  layout: StageLayout;
  isDocked: boolean;
  /** The word of the beat and how many it has, for the camera's own way through a figure on a phone */
  word: number;
  words: number;
}

/** White paper left around the picture, as a share of its width */
const PAPER = 0.018;
/** A picture may be drawn this much larger than it is before it looks blurred */
const MOST = 2.4;

/** A figure on its white sheet, and the camera that goes over it. */
export function Figure({ scene, shown, segment, picture, layout, isDocked, word, words }: FigureProps) {
  const size = usePictureSize(picture);
  const ink = useInk(picture);
  const { window: room, em } = layout;
  // The sheet as the camera sees it. Boxes are fractions of the picture, which has white paper around it.
  const pad = size.w * PAPER;
  const sheet: Size = { w: size.w + pad * 2, h: size.h + pad * 2 };
  const onSheet = ([x, y, w, h]: number[]): [number, number, number, number] => [(pad + x * size.w) / sheet.w, (pad + y * size.h) / sheet.h, (w * size.w) / sheet.w, (h * size.h) / sheet.h];

  const panels = useMemo(() => {
    const boxes = scene.panels.map((p) => sound(p.box));
    return scene.panels.map((p, i) => ({ id: p.id, box: fitToInk(boxes[i], ink, boxes.filter((_, k) => k !== i)) }));
  }, [scene.panels, ink]);
  // A new figure is seen whole for a moment before the camera goes in
  const [isSeen, setSeen] = useState(false);
  const wait = useRef<HTMLElement | null>(null);
  useWhenStill(wait, !isSeen, () => setSeen(true));
  const lit = isSeen ? panels.filter((p) => shown.panels.includes(p.id)) : [];
  const stop = isSeen && !lit.length && !isDocked ? tour(panels, sheet, room, word, words) : null;
  const boxes = lit.map((p) => p.box);
  const target = isDocked || (!lit.length && !stop) ? null : union(stop ? [stop] : boxes);
  const most = Math.max(MOST, 1.2 * em * 0.1);
  // Around a panel there is a little white, and room for it
  const mat = 0.5 * em;
  const inner = { w: room.w - mat * 2, h: room.h - mat * 2 };
  const close = target && lookAt(onSheet(target), sheet, inner, most);
  const view = close ? { ...close, x: close.x + mat, y: close.y + mat } : lookAt([0, 0, 1, 1], sheet, room, most);

  // Laid out about as large as its own pixels, so the phone keeps all of them when the camera comes close
  const laidOut = Math.max(room.w, Math.min(sheet.w, (sheet.w * 1.2) / Math.min(3, globalThis.devicePixelRatio || 1)));
  const whole = placeOf([0, 0, 1, 1], sheet, lookAt([0, 0, 1, 1], sheet, room, most));
  const origin: Rect = { ...whole, x: room.x + whole.x, y: room.y + whole.y };

  const spots = useMemo(() => {
    const taken: Rect[] = shown.points.map((p) => grown(placeOf(onSheet(sound(p.box)), sheet, view), em));
    return shown.points.map((point, i) => {
      const ring = taken[i];
      const label = point.label?.trim();
      if (!label) return { ring };
      const wide = Math.min(label.length * 0.59 + 2, 15);
      const lines = Math.ceil((label.length * 0.58) / 13.3);
      const box = placeLabel(ring, { w: wide * em, h: (lines * 1.3 + 0.9) * em }, em, room, sheet, view, ink, taken.filter((_, k) => k !== i));
      taken.push(box);
      return { ring, label, box };
    });
    // The view is made of the numbers below
  }, [shown.points, view.scale, view.x, view.y, room.w, room.h, em, ink]);

  const isDim = lit.length > 0 && !isDocked;
  // Spots that come together with a move of the camera wait until it has arrived
  const last = useRef({ shot: '', spots: 0 });
  const shot = lit.map((p) => p.id).join();
  if (last.current.shot !== shot) last.current = { shot, spots: shown.points.length };
  const cover: React.CSSProperties = { left: `${(pad / sheet.w) * 100}%`, top: `${(pad / sheet.h) * 100}%`, width: `${(size.w / sheet.w) * 100}%`, height: `${(size.h / sheet.h) * 100}%` };
  // In the sheet's own size, which the camera shrinks or enlarges
  const matWidth = ((close ? mat / close.scale : 0) * laidOut) / sheet.w;
  const label = segment?.figureLabel || 'Figure';
  return (
    <div className="fs-place fs-figure" style={{ ...boxStyle(room), transform: isDocked ? moveTo(origin, layout.dock, room) : 'none' }}>
      {!isSeen && <i className="fs-wait" ref={wait} />}
      <div className={`fs-clip-x${isDocked ? ' is-docked' : ''}`}>
        <div className="fs-clip-y">
          <div className="fs-drift">
            <div
              className={`fs-sheet${isDim ? ' is-dim' : ''}`}
              style={{ width: laidOut, height: (laidOut * sheet.h) / sheet.w, transform: `translate(${view.x.toFixed(2)}px, ${view.y.toFixed(2)}px) scale(${((view.scale * sheet.w) / laidOut).toFixed(5)})` }}
            >
              {picture ? (
                <>
                  <img className="fs-picture" src={picture.dataUrl} alt={label} style={cover} draggable={false} />
                  <div className="fs-shade" />
                  <div className="fs-panels" style={cover} aria-hidden="true">
                    {panels.map(({ box }, i) => (
                      <div key={`mat${i}`} className={`fs-mat${isDim && lit.includes(panels[i]) ? ' is-lit' : ''}`} style={{ ...share(box), padding: matWidth, margin: -matWidth }} />
                    ))}
                    {panels.map((panel, i) => (
                      <Panel key={i} box={panel.box} src={picture.dataUrl} isLit={!isDim || lit.includes(panel)} />
                    ))}
                  </div>
                </>
              ) : (
                <p className="fs-missing" style={{ fontSize: laidOut / 34 }}>
                  <strong>{label}</strong> {segment?.figureCaption?.slice(0, 420)}
                </p>
              )}
            </div>
            {!isDocked &&
              isSeen &&
              spots.map(({ ring, label: text, box }, i) => (
                <Spot key={`${shown.panels.join()}:${i}:${text}`} ring={ring} text={text} box={box} em={em} isEarly={i < last.current.spots} />
              ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A second, cut-out copy of a panel that stays bright over the darkened sheet. It needs no memory of its own. */
function Panel({ box, src, isLit }: { box: Box; src: string; isLit: boolean }) {
  const [x, y, w, h] = box;
  return (
    <div className={`fs-panel${isLit ? ' is-lit' : ''}`} style={share(box)}>
      <img src={src} alt="" draggable={false} style={{ width: `${100 / w}%`, height: `${100 / h}%`, left: `${(-x / w) * 100}%`, top: `${(-y / h) * 100}%` }} />
    </div>
  );
}

function Spot({ ring, text, box, em, isEarly }: { ring: Rect; text?: string; box?: Rect; em: number; isEarly: boolean }) {
  const isRound = Math.max(ring.w, ring.h) < Math.min(ring.w, ring.h) * 2.2;
  return (
    <div style={isEarly ? ({ '--fs-wait': '650ms' } as React.CSSProperties) : undefined}>
        <div className="fs-ring" style={{ ...boxStyle(ring), borderRadius: isRound ? '50%' : Math.min(ring.w, ring.h) / 2 }}>
          <i />
        </div>
        {box && <Leader ring={ring} box={box} isRound={isRound} em={em} />}
        {box && (
          <div className="fs-label" style={{ ...boxStyle(box) }}>
            <span>{text}</span>
          </div>
        )}
    </div>
  );
}

/** The line from a ring to its label, where they don't touch */
function Leader({ ring, box, isRound, em }: { ring: Rect; box: Rect; isRound: boolean; em: number }) {
  const cx = ring.x + ring.w / 2;
  const cy = ring.y + ring.h / 2;
  const tx = Math.max(box.x + 0.6 * em, Math.min(box.x + box.w - 0.6 * em, cx));
  const ty = Math.max(box.y + 0.4 * em, Math.min(box.y + box.h - 0.4 * em, cy));
  const angle = Math.atan2(ty - cy, tx - cx);
  const along = [Math.abs(Math.cos(angle)) / (ring.w / 2), Math.abs(Math.sin(angle)) / (ring.h / 2)];
  const start = 1 / (isRound ? Math.hypot(...along) : Math.max(...along));
  const length = Math.hypot(tx - cx, ty - cy) - start;
  if (length < 0.3 * em) return null;
  return <div className="fs-leader" style={{ left: cx + Math.cos(angle) * start, top: cy + Math.sin(angle) * start, width: length, transform: `rotate(${angle}rad)` }} />;
}

const share = ([x, y, w, h]: Box): React.CSSProperties => ({ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
const boxStyle = ({ x, y, w, h }: Rect): React.CSSProperties => ({ left: x, top: y, width: w, height: h });

/** A ring stands a little off what it circles, and is never too small to see */
function grown({ x, y, w, h }: Rect, em: number): Rect {
  const gw = Math.max(w + 0.7 * em, 2 * em);
  const gh = Math.max(h + 0.7 * em, 2 * em);
  return { x: x + (w - gw) / 2, y: y + (h - gh) / 2, w: gw, h: gh };
}

/** Pictures of older papers have no size of their own, until they are loaded */
function usePictureSize(picture?: PaperAssetRecord): Size {
  const [loaded, setLoaded] = useState<{ src: string } & Size>();
  const src = picture?.dataUrl;
  const isKnown = Boolean(picture?.width && picture.height);
  useEffect(() => {
    if (!src || isKnown) return;
    const img = new Image();
    img.onload = () => setLoaded({ src, w: img.naturalWidth, h: img.naturalHeight });
    img.src = src;
    return () => void (img.onload = null);
  }, [src, isKnown]);
  if (isKnown) return { w: picture!.width!, h: picture!.height! };
  return loaded && loaded.src === src ? loaded : { w: 1200, h: 800 };
}

const inks = new WeakMap<PaperAssetRecord, Ink>();
const INK_COLS = 360;

/** Where a picture is white, so that labels can stand there */
function useInk(picture?: PaperAssetRecord): Ink | null {
  const [, setCount] = useState(0);
  useEffect(() => {
    if (!picture || inks.has(picture)) return;
    const img = new Image();
    img.onload = () => {
      try {
        const rows = Math.max(1, Math.round((INK_COLS * img.naturalHeight) / img.naturalWidth));
        const canvas = document.createElement('canvas');
        canvas.width = INK_COLS;
        canvas.height = rows;
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(img, 0, 0, INK_COLS, rows);
        const { data } = ctx.getImageData(0, 0, INK_COLS, rows);
        const at = new Float32Array(INK_COLS * rows);
        // A thin line covers little of a cell, but is still in the way
        for (let i = 0; i < at.length; i++) at[i] = Math.min(1, (1 - Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) / 255) * 2.5);
        const busy = at.map((_, i) => {
          const change = (to: number) => Math.max(...[0, 1, 2].map((c) => Math.abs(data[i * 4 + c] - (data[to * 4 + c] ?? data[i * 4 + c]))));
          return Math.max(change(i + 1), change(i + INK_COLS)) > 14 ? 1 : at[i] * 0.25;
        });
        inks.set(picture, { cols: INK_COLS, rows, at, busy });
        setCount((n) => n + 1);
      } catch {
        // A picture that can't be read back only makes the labels less well placed
      }
    };
    img.src = picture.dataUrl;
    return () => void (img.onload = null);
  }, [picture]);
  return (picture && inks.get(picture)) || null;
}
