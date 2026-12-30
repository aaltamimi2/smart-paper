import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { FileText, Minus, Plus } from 'lucide-react';
import { layOutMap, linesToDraw, nearest, placeNames, type MapPoint } from '../../lib/references/layout';

/** The size of names on the screen, and how far from a work a tap still means it */
const NAME_PX = 13;
const FINGER_PX = 24;
const DEEPEST = 6;
/** A finger that moved less has tapped */
const STILL_PX = 6;

interface View {
  /** How much larger than the whole map */
  zoom: number;
  /** What is in the middle of the picture */
  x: number;
  y: number;
}
const WHOLE: View = { zoom: 1, x: 0, y: 0 };

interface ReferenceMapProps {
  /** How many works matter more, by the place of each in the list */
  ranks: number[];
  links: [citing: number, cited: number][];
  isPicked: (index: number) => boolean;
  isDone: (index: number) => boolean;
  /** Whether the library has it */
  isOwned: (index: number) => boolean;
  chosen: number | null;
  /** The names to show, the chosen one's first */
  names: { at: number; text: string }[];
  /** What stands for the paper: its number on a roadmap */
  number?: number;
  label: string;
  onChoose: (index: number) => void;
}

/** A line between two works, bent a little around the paper in the middle */
function pathOf(a: MapPoint, b: MapPoint): string {
  const [x, y] = [((a.x + b.x) / 2) * 0.75, ((a.y + b.y) / 2) * 0.75];
  return `M${a.x.toFixed(1)} ${a.y.toFixed(1)}Q${x.toFixed(1)} ${y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
}

/**
 * The works that a paper cites, around it. The list beside it has the same works for the keyboard and for readers who
 * can't see it, so this is one picture to them.
 */
export function ReferenceMap({ ranks, links, isPicked, isDone, isOwned, chosen, names, number, label, onChoose }: ReferenceMapProps) {
  const layout = useMemo(() => layOutMap(ranks), [ranks]);
  const { points, reach, middle } = layout;
  const svg = useRef<SVGSVGElement | null>(null);
  const [box, setBox] = useState({ width: 360, height: 360 });
  const [view, setView] = useState<View>(WHOLE);

  useLayoutEffect(() => {
    const el = svg.current;
    if (!el) return;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width && height) setBox({ width, height });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  /** The map's own units in one pixel of the screen */
  const unitsAt = (zoom: number) => (2 * reach) / Math.min(box.width, box.height) / zoom;
  const unit = unitsAt(view.zoom);
  const [across, down] = [box.width * unit, box.height * unit];

  /** Changes the zoom and keeps what is under a point of the screen there */
  const zoomTo = (wanted: number, px = box.width / 2, py = box.height / 2) =>
    setView((now) => {
      const zoom = Math.min(DEEPEST, Math.max(1, wanted));
      if (zoom === 1) return WHOLE;
      const by = unitsAt(now.zoom) - unitsAt(zoom);
      return keptIn({ zoom, x: now.x + (px - box.width / 2) * by, y: now.y + (py - box.height / 2) * by });
    });
  const keptIn = ({ zoom, x, y }: View): View => {
    const most = reach * (1 - 1 / zoom);
    return { zoom, x: Math.min(most, Math.max(-most, x)), y: Math.min(most, Math.max(-most, y)) };
  };

  // A work that was chosen in the list or by the arrows can be outside of what is shown
  useEffect(() => {
    if (chosen === null) return;
    const { x, y } = points[chosen];
    setView((now) => {
      const [halfAcross, halfDown] = [(box.width * unitsAt(now.zoom)) / 2, (box.height * unitsAt(now.zoom)) / 2];
      const isInSight = Math.abs(x - now.x) < halfAcross * 0.85 && Math.abs(y - now.y) < halfDown * 0.85;
      return now.zoom === 1 || isInSight ? now : keptIn({ ...now, x, y });
    });
    // Moving the map by hand may well leave it behind
  }, [chosen, points]);

  const zoomNow = useRef({ zoomTo, zoom: view.zoom });
  zoomNow.current = { zoomTo, zoom: view.zoom };
  useEffect(() => {
    const el = svg.current;
    if (!el) return;
    // Two fingers on a trackpad come as a wheel with Ctrl. The plain wheel scrolls the page.
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const { left, top } = el.getBoundingClientRect();
      zoomNow.current.zoomTo(zoomNow.current.zoom * Math.exp(-e.deltaY / 200), e.clientX - left, e.clientY - top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(0);
  const placeOf = (e: ReactPointerEvent) => {
    const { left, top } = svg.current!.getBoundingClientRect();
    return { x: e.clientX - left, y: e.clientY - top };
  };
  const onPointerDown = (e: ReactPointerEvent) => {
    if (!fingers.current.size) moved.current = 0;
    fingers.current.set(e.pointerId, placeOf(e));
    svg.current?.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const before = fingers.current.get(e.pointerId);
    if (!before) return;
    const now = placeOf(e);
    const other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1];
    fingers.current.set(e.pointerId, now);
    moved.current += Math.hypot(now.x - before.x, now.y - before.y);
    if (other) {
      const wider = Math.hypot(now.x - other.x, now.y - other.y) / (Math.hypot(before.x - other.x, before.y - other.y) || 1);
      zoomTo(view.zoom * wider, (now.x + other.x) / 2, (now.y + other.y) / 2);
    } else if (view.zoom > 1 && moved.current > STILL_PX) {
      setView((v) => keptIn({ ...v, x: v.x - (now.x - before.x) * unitsAt(v.zoom), y: v.y - (now.y - before.y) * unitsAt(v.zoom) }));
    }
  };
  const onPointerUp = (e: ReactPointerEvent) => {
    const isTap = fingers.current.delete(e.pointerId) && !fingers.current.size && moved.current <= STILL_PX;
    if (!isTap) return;
    const { x, y } = placeOf(e);
    const hit = nearest(points, view.x + (x - box.width / 2) * unit, view.y + (y - box.height / 2) * unit, FINGER_PX * unit);
    if (hit !== null) onChoose(hit);
  };

  const near = useMemo(() => new Set(links.flatMap((l) => (chosen !== null && l.includes(chosen) ? l : []))), [chosen, links]);
  const em = NAME_PX * unit;
  const placed = placeNames(layout, names, em, Math.max(reach, (box.width * unitsAt(1)) / 2));
  const others = useMemo(() => linesToDraw(links, ranks).map(([a, b]) => pathOf(points[a], points[b])).join(''), [links, points, ranks]);
  const own = links.filter((l) => chosen !== null && l.includes(chosen)).map(([a, b]) => pathOf(points[a], points[b]));

  return (
    <div className="rx-map">
      <svg
        ref={svg}
        role="img"
        aria-label={label}
        className={view.zoom > 1 ? 'is-zoomed' : undefined}
        viewBox={`${view.x - across / 2} ${view.y - down / 2} ${across} ${down}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(e) => fingers.current.delete(e.pointerId)}
      >
        <g className="rx-rings">
          {[0.42, 0.68, 0.94].map((part) => (
            <circle key={part} r={reach * part} />
          ))}
        </g>
        <path className="rx-link" d={others} />
        {own.length > 0 && <path className="rx-link is-own" d={own.join('')} />}
        {points.map(({ x, y, size }, i) => (
          <g key={i} data-ref={i} className={`rx-work${isDone(i) ? ' is-done' : isPicked(i) ? ' is-picked' : ''}${isOwned(i) ? ' is-owned' : ''}${near.has(i) ? ' is-near' : ''}${i === chosen ? ' is-chosen' : ''}`}>
            {i === chosen && <circle className="rx-halo" cx={x} cy={y} r={size + 4} />}
            <circle cx={x} cy={y} r={size} />
          </g>
        ))}
        <g className="rx-paper">
          <circle r={middle} />
          {number === undefined ? <FileText x={-9} y={-9} width={18} height={18} /> : <text y={6}>{number}</text>}
        </g>
        <g className="rx-names" style={{ fontSize: em, strokeWidth: em / 3 }}>
          {placed.map(({ at, x, y, text }) => (
            <text key={at} x={x} y={y} className={at === chosen ? 'is-chosen' : undefined}>
              {text}
            </text>
          ))}
        </g>
      </svg>
      <div className="rx-zoom">
        {view.zoom > 1 && (
          <button type="button" className="round-btn" aria-label="Zoom out" onClick={() => zoomTo(view.zoom / 1.8)}>
            <Minus size={18} />
          </button>
        )}
        <button type="button" className="round-btn" aria-label="Zoom in" disabled={view.zoom >= DEEPEST} onClick={() => zoomTo(view.zoom * 1.8)}>
          <Plus size={18} />
        </button>
      </div>
    </div>
  );
}
