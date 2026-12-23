import { useEffect, useRef, useState } from 'react';
import { CircleAlert, CircleMinus, Loader2, Menu } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { formatListenTime, plural, shortAuthors } from '../../lib/paperView';
import { listenMs } from '../../lib/queue';
import { Cover } from './Cover';
import { usePaperPlayback } from './nowPlaying';
import { PlayIcon } from './PaperCard';
import { useQueue } from './queue';
import { Sheet } from './Sheet';
import { Suggestions } from './Suggestions';

/** What is playing and what plays after it, in an order the reader can change. */
export function QueueSheet({ current, onClose }: { current: PaperDocument | null; onClose: () => void }) {
  const { papers, adding, addByRef, clear } = useQueue();
  const [editing, setEditing] = useState(false);
  // Suggestions stay while the sheet is open, so that several can be added in a row.
  const [openedEmpty] = useState(papers.length === 0);
  const totalMs = papers.reduce((sum, p) => sum + listenMs(p), 0);
  const isEmpty = papers.length === 0 && adding.length === 0;

  return (
    <Sheet
      title="Queue"
      onClose={onClose}
      action={
        papers.length > 0 && (
          <button type="button" className="btn btn-sm" aria-pressed={editing} onClick={() => setEditing(!editing)}>
            {editing ? 'Done' : 'Edit'}
          </button>
        )
      }
    >
      {current && <CurrentRow paper={current} />}

      {papers.length > 0 && (
        <div className="queue-label">
          <h3>Next up</h3>
          <span className="quiet">
            {plural(papers.length, 'paper')}, {formatListenTime(totalMs)}
          </span>
        </div>
      )}
      <QueueList editing={editing} />

      {adding.length > 0 && (
        <ul className="queue-list" aria-live="polite">
          {adding.map((paper) => (
            <li key={paper.ref} className="queue-row">
              <span className="cover queue-adding">
                {paper.failed ? <CircleAlert size={20} /> : <Loader2 size={20} className="spin" />}
              </span>
              <span className="queue-text">
                <strong className="one-line">{paper.title}</strong>
                <span className="quiet one-line">{paper.label}</span>
              </span>
              {paper.failed && (
                <button type="button" className="btn btn-sm" onClick={() => addByRef(paper)}>
                  Try again
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {isEmpty && (
        <p className="quiet">Papers you queue play here one after another. Add them from Home, your library or a paper’s page.</p>
      )}
      {(openedEmpty || papers.length === 0) && (
        <>
          <div className="queue-label">
            <h3>Suggested for you</h3>
          </div>
          <Suggestions onAdd={addByRef} addingIds={adding.filter((p) => !p.failed).map((p) => p.ref)} />
        </>
      )}

      {editing && papers.length > 0 && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            clear();
            setEditing(false);
          }}
        >
          Clear queue
        </button>
      )}
    </Sheet>
  );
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
  id: string;
  from: number;
  to: number;
  /** How far the row has been carried */
  dy: number;
  rowHeight: number;
}

/** How close to the sheet's edge a carried row starts scrolling it */
const EDGE = 64;

function QueueList({ editing }: { editing: boolean }) {
  const { papers, move, toggle } = useQueue();
  const [drag, setDrag] = useState<Drag | null>(null);
  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  // Read when a row is let go, since the next paper may have started meanwhile
  const drop = useRef((_: Drag) => {});
  drop.current = ({ id, from, to }) => {
    if (papers[from]?.id === id) move(from, to);
  };
  if (papers.length === 0) return null;

  const startDrag = (e: React.PointerEvent<HTMLButtonElement>, from: number) => {
    const row = e.currentTarget.closest('li');
    const scroller = e.currentTarget.closest('dialog');
    if (!row || !scroller || e.button !== 0) return;
    const handle = e.currentTarget;
    const { pointerId } = e;
    handle.setPointerCapture(pointerId);
    const startAt = e.clientY + scroller.scrollTop;
    const rowHeight = row.offsetHeight;
    const now: Drag = { id: papers[from].id, from, to: from, dy: 0, rowHeight };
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
      const lowest = (papers.length - 1 - from) * rowHeight;
      now.dy = Math.max(-from * rowHeight, Math.min(lowest, pointerY + scroller.scrollTop - startAt));
      now.to = from + Math.round(now.dy / rowHeight);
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

  return (
    <ul className={`queue-list ${drag ? 'is-dragging' : ''}`}>
      {papers.map((paper, i) => (
        <QueueRow
          key={paper.id}
          paper={paper}
          editing={editing}
          carried={drag?.id === paper.id}
          offset={drag ? offsetOf(i, paper.id, drag) : 0}
          onRemove={() => toggle(paper)}
          onGrab={(e) => startDrag(e, i)}
          onStep={(by) => move(i, i + by)}
        />
      ))}
    </ul>
  );
}

/** Rows make room for the one being carried. */
function offsetOf(index: number, id: string, drag: Drag): number {
  if (id === drag.id) return drag.dy;
  if (index > drag.from && index <= drag.to) return -drag.rowHeight;
  if (index < drag.from && index >= drag.to) return drag.rowHeight;
  return 0;
}

interface QueueRowProps {
  paper: PaperDocument;
  editing: boolean;
  carried: boolean;
  offset: number;
  onRemove: () => void;
  onGrab: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onStep: (by: number) => void;
}

function QueueRow({ paper, editing, carried, offset, onRemove, onGrab, onStep }: QueueRowProps) {
  const { onListen } = usePaperPlayback(paper);
  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
    if (!step) return;
    e.preventDefault();
    onStep(step);
    // Moving the row takes the focus away.
    const handle = e.currentTarget;
    requestAnimationFrame(() => handle.focus());
  };
  return (
    <li
      className={`queue-row ${carried ? 'is-carried' : ''}`}
      style={offset ? { transform: `translateY(${offset}px)` } : undefined}
    >
      <Cover paper={paper} />
      <span className="queue-text">
        <button
          type="button"
          className="cover-link one-line"
          aria-label={`Play ${paper.title} now`}
          onClick={() => onListen(paper)}
        >
          {paper.title}
        </button>
        <span className="quiet one-line">
          {formatListenTime(listenMs(paper))}, {shortAuthors(paper.authors, 1)}
        </span>
      </span>
      {editing ? (
        <button type="button" className="queue-handle" onClick={onRemove} aria-label={`Remove ${paper.title}`}>
          <CircleMinus size={22} />
        </button>
      ) : (
        <button
          type="button"
          className="queue-handle queue-grip"
          onPointerDown={onGrab}
          onKeyDown={onKeyDown}
          aria-label={`Move ${paper.title}. Use the up and down arrow keys.`}
        >
          <Menu size={22} />
        </button>
      )}
    </li>
  );
}
