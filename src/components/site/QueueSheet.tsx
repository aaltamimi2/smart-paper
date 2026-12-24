import { useEffect, useRef, useState } from 'react';
import { CircleAlert, CircleMinus, Loader2, Menu, Sparkles } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { formatListenTime, plural, shortAuthors } from '../../lib/paperView';
import { listenMs } from '../../lib/queue';
import type { UpNextPick } from '../../lib/recommend/upNext';
import { Prose } from '../Prose';
import { useFigure } from './ArticleCard';
import { Cover } from './Cover';
import { usePaperPlayback } from './nowPlaying';
import { PlayIcon } from './PaperCard';
import { useQueue, type QueueItem } from './queue';
import { Sheet } from './Sheet';

/** What is playing and what plays after it, in an order the reader can change. */
export function QueueSheet({ current, onClose }: { current: PaperDocument | null; onClose: () => void }) {
  const { papers, own, recommended, clear } = useQueue();
  const [editing, setEditing] = useState(false);
  const totalMs = papers.reduce((sum, p) => sum + listenMs(p), 0);

  return (
    <Sheet
      title="Queue"
      onClose={onClose}
      action={
        own.length + recommended.length > 0 && (
          <button type="button" className="btn btn-sm" aria-pressed={editing} onClick={() => setEditing(!editing)}>
            {editing ? 'Done' : 'Edit'}
          </button>
        )
      }
    >
      {current && <CurrentRow paper={current} />}

      {own.length > 0 && (
        <div className="queue-label">
          <h3>Next up</h3>
          <span className="quiet">
            {plural(own.length, 'paper')}
            {totalMs > 0 && `, ${formatListenTime(totalMs)}`}
          </span>
        </div>
      )}
      <QueueList editing={editing} />
      <RecommendationsNote />

      {editing && own.length > 0 && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            clear();
            setEditing(false);
          }}
        >
          Clear your picks
        </button>
      )}
    </Sheet>
  );
}

/** Says why no recommendations are shown. */
function RecommendationsNote() {
  const { recommended, recommendations } = useQueue();
  if (recommended.length > 0) return null;
  if (recommendations.status === 'loading') {
    return (
      <p className="quiet queue-note" role="status">
        <Loader2 size={18} className="spin" /> Looking for new papers like the ones on your shelves…
      </p>
    );
  }
  if (recommendations.status === 'error') {
    return (
      <div className="queue-note" role="status">
        <p className="quiet">Recommendations could not be loaded.</p>
        <button type="button" className="btn btn-sm" onClick={recommendations.retry}>
          Try again
        </button>
      </div>
    );
  }
  return <p className="quiet queue-note">No new papers match your shelves today.</p>;
}

function CurrentRow({ paper }: { paper: PaperDocument }) {
  const playback = usePaperPlayback(paper);
  return (
    <div className="queue-row queue-current">
      <Cover paper={paper} />
      <span className="queue-text">
        <strong className="one-line">{paper.title}</strong>
        <span className="quiet one-line">
          {playback.isPlaying ? 'Playing' : 'Paused'}, {formatListenTime(playback.leftMs)} left
        </span>
      </span>
      <button
        type="button"
        className="round-btn round-accent"
        onClick={() => playback.onListen(paper)}
        aria-label={playback.isPlaying ? 'Pause' : 'Play'}
      >
        <PlayIcon playing={playback.isPlaying} size={20} />
      </button>
    </div>
  );
}

interface Drag {
  key: string;
  from: number;
  to: number;
  /** How far the row has been carried */
  dy: number;
  rowHeight: number;
}

/** How close to the sheet's edge a carried row starts scrolling it */
const EDGE = 64;

function QueueList({ editing }: { editing: boolean }) {
  const { own, recommended, move } = useQueue();
  const [drag, setDrag] = useState<Drag | null>(null);
  const list = useRef<HTMLUListElement | null>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  // The dividing row is `null`
  const rows = [...own, null, ...recommended];
  // Without own picks, recommendations stay below the divider.
  const first = own.length ? 0 : 1;
  // Read when a row is let go, since the next paper may have started meanwhile
  const drop = useRef((_: Drag) => {});
  drop.current = ({ key, from, to }) => {
    if (rows[from]?.key === key && from !== to) move(key, to);
  };

  const startDrag = (e: React.PointerEvent<HTMLButtonElement>, key: string, from: number) => {
    const scroller = e.currentTarget.closest('dialog');
    if (!list.current || !scroller || e.button !== 0) return;
    const handle = e.currentTarget;
    const { pointerId } = e;
    handle.setPointerCapture(pointerId);
    const startAt = e.clientY + scroller.scrollTop;
    const boxes = [...list.current.children].map((row) => {
      const { offsetTop: top, offsetHeight: height } = row as HTMLElement;
      return { top, height, middle: top + height / 2 };
    });
    const last = boxes.length - 1;
    const { top, height } = boxes[from];
    const highest = boxes[first].top - top;
    const lowest = boxes[last].top + boxes[last].height - top - height;
    const now: Drag = { key, from, to: from, dy: 0, rowHeight: height };
    let pointerY = e.clientY;
    let frame = 0;

    const follow = () => {
      if (!handle.isConnected) {
        stop();
        return;
      }
      const box = scroller.getBoundingClientRect();
      if (pointerY < box.top + EDGE) scroller.scrollTop -= 8;
      else if (pointerY > box.bottom - EDGE) scroller.scrollTop += 8;
      now.dy = Math.max(highest, Math.min(lowest, pointerY + scroller.scrollTop - startAt));
      now.to = from;
      while (now.to < last && top + now.dy + height > boxes[now.to + 1].middle) now.to += 1;
      while (now.to > first && top + now.dy < boxes[now.to - 1].middle) now.to -= 1;
      setDrag({ ...now });
      frame = requestAnimationFrame(follow);
    };
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) pointerY = ev.clientY;
    };
    const finish = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      stop();
      if (ev.type === 'pointerup') drop.current(now);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', finish);
      handle.removeEventListener('pointercancel', finish);
      stopDrag.current = null;
      setDrag(null);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    stopDrag.current = stop;
    follow();
  };

  const step = (key: string, from: number, by: number) => {
    // An own pick going down passes the divider and the recommendation below it in one step.
    const to = from + by + (by > 0 && rows[from + by] === null ? 1 : 0);
    if (to >= first && to < rows.length) move(key, to);
  };

  return (
    <ul ref={list} className={`queue-list ${drag ? 'is-dragging' : ''}`}>
      {rows.map((item, i) => {
        const offset = drag ? offsetOf(i, drag) : 0;
        if (!item) {
          return (
            <li key="divider" className="queue-divider" style={shifted(offset)}>
              <h3>Recommended for you</h3>
              <span className="quiet">
                {own.length > 0 ? 'These play by themselves after your own picks.' : 'These play next by themselves. Anything you add goes first.'}
              </span>
            </li>
          );
        }
        return (
          <QueueRow
            key={item.key}
            item={item}
            editing={editing}
            carried={drag?.key === item.key}
            offset={offset}
            onGrab={(e) => startDrag(e, item.key, i)}
            onStep={(by) => step(item.key, i, by)}
          />
        );
      })}
    </ul>
  );
}

/** Rows make room for the one being carried. */
function offsetOf(index: number, drag: Drag): number {
  if (index === drag.from) return drag.dy;
  if (index > drag.from && index <= drag.to) return -drag.rowHeight;
  if (index < drag.from && index >= drag.to) return drag.rowHeight;
  return 0;
}

const shifted = (offset: number) => (offset ? { transform: `translateY(${offset}px)` } : undefined);

interface QueueRowProps {
  item: QueueItem;
  editing: boolean;
  carried: boolean;
  offset: number;
  onGrab: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onStep: (by: number) => void;
}

function QueueRow({ item, editing, carried, offset, onGrab, onStep }: QueueRowProps) {
  const { play, remove, retry, awaited } = useQueue();
  const { paper, pick, adding, isHeld } = item;
  const title = paper?.title ?? pick?.title ?? adding?.title ?? '';
  const facts = [paper ? formatListenTime(listenMs(paper)) : pick?.venue, shortAuthors((paper ?? pick)?.authors ?? '', 1)]
    .filter(Boolean)
    .join(', ');
  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const by = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    onStep(by);
    // Moving the row takes the focus away.
    const handle = e.currentTarget;
    requestAnimationFrame(() => handle.focus());
  };
  return (
    <li className={`queue-row ${carried ? 'is-carried' : ''}`} style={shifted(offset)}>
      {paper && !isHeld ? <Cover paper={paper} /> : <PickCover pick={pick} failed={adding?.failed} busy={Boolean(adding && !adding.failed)} />}
      <span className="queue-text">
        <button type="button" className="cover-link one-line" aria-label={`Play ${title} now`} onClick={() => play(item)}>
          <Prose text={title} />
        </button>
        <span className="quiet one-line" aria-live={adding ? 'polite' : undefined}>
          {adding && !adding.failed && adding.ref === awaited ? `Plays when it’s ready. ${adding.label}…` : (adding?.label ?? facts)}
        </span>
      </span>
      {adding?.failed && !editing && (
        <button type="button" className="btn btn-sm" onClick={() => retry(item)}>
          Try again
        </button>
      )}
      {editing ? (
        <button type="button" className="queue-handle" onClick={() => remove(item)} aria-label={`Remove ${title}`}>
          <CircleMinus size={22} />
        </button>
      ) : (
        <button
          type="button"
          className="queue-handle queue-grip"
          onPointerDown={onGrab}
          onKeyDown={onKeyDown}
          aria-label={`Move ${title}. Use the up and down arrow keys.`}
        >
          <Menu size={22} />
        </button>
      )}
    </li>
  );
}

/** Stands in for the cover of a paper that isn't in the library: a figure from it where one is found. */
function PickCover({ pick, failed, busy }: { pick?: UpNextPick; failed?: boolean; busy: boolean }) {
  const box = useRef<HTMLSpanElement | null>(null);
  const figure = useFigure(pick ?? { ref: '', source: 'pmc' }, box);
  const [broken, setBroken] = useState(false);
  const Icon = failed ? CircleAlert : Sparkles;
  return (
    <span ref={box} className="cover queue-adding">
      {busy ? (
        <Loader2 size={20} className="spin" />
      ) : figure && !broken && !failed ? (
        <img src={figure} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
      ) : (
        <Icon size={20} />
      )}
    </span>
  );
}
