import { useEffect, useRef, useState } from 'react';
import { UsersRound } from 'lucide-react';
import type { PaperNote } from '../../types/paper';
import { plural } from '../../lib/paperView';
import { LABS, type LabId } from '../../lib/readers/roster';
import type { Labs } from '../../lib/readers/useLabs';
import './labs.css';

/** The end of many messages, which the button beside them says as well */
const TRY_AGAIN = / Try again( in a \w+)?\.$/;

interface LabsMenuProps {
  labs: Labs;
  /** All notes on the paper */
  notes: PaperNote[];
  onOpenSettings: () => void;
}

/** The button for the AI labs that read along, with a menu to switch them on and pick them. */
export function LabsMenu({ labs, notes, onOpenSettings }: LabsMenuProps) {
  const { on, chosen, setOn, choose, busy, problem, retry, start, isReady } = labs;
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const isBusy = on && chosen.some((id) => busy[id]);
  const statusOf = (id: LabId) => {
    if (busy[id]) return busy[id] === 'read' ? 'Reading the paper…' : 'Answering…';
    const count = notes.filter((n) => n.lab === id).length;
    return count ? plural(count, 'note') : '';
  };

  return (
    <div className="labs" ref={root}>
      <button
        type="button"
        className={`rd-round labs-button${on ? ' is-on' : ''}${isBusy ? ' is-busy' : ''}${on && problem ? ' has-problem' : ''}`}
        aria-expanded={open}
        aria-label="AI readers"
        title="AI readers (Beta)"
        onClick={() => setOpen(!open)}
      >
        <UsersRound size={19} />
      </button>
      {open && (
        <div className="labs-menu" role="group" aria-label="AI readers">
          <label className="labs-switch vd-switch">
            <span>
              <strong>AI readers</strong> <span className="labs-beta">Beta</span>
            </span>
            <input type="checkbox" role="switch" checked={on} onChange={(e) => setOn(e.target.checked)} />
          </label>
          <p className="labs-intro quiet">
            They read every paper you open and write in its margin. They argue with each other and answer your notes.
          </p>
          {LABS.map(({ id, name, about }) => (
            <label key={id} className="labs-row" data-lab={id}>
              <input type="checkbox" checked={chosen.includes(id)} disabled={!on} onChange={(e) => choose(id, e.target.checked)} />
              <span>
                <strong>{name}</strong>
                <span className="quiet">{about}</span>
                {on && chosen.includes(id) && statusOf(id) && (
                  <span className="labs-status" role="status">
                    {statusOf(id)}
                  </span>
                )}
              </span>
            </label>
          ))}
          {on && problem && (
            <p className="labs-problem" role="alert">
              {problem.replace(TRY_AGAIN, '')}{' '}
              <button type="button" className="text-btn" onClick={retry}>
                Try again
              </button>
            </p>
          )}
          {on && !isReady && (
            <p className="quiet">
              They need a paper from your library and a key for a language model.{' '}
              <button type="button" className="text-btn" onClick={onOpenSettings}>
                Open Settings
              </button>
            </p>
          )}
          {start && (
            <p className="quiet">
              This is your own document, so they wait for you.{' '}
              <button type="button" className="text-btn" onClick={start}>
                Let them read it
              </button>
            </p>
          )}
          <p className="labs-fine quiet">AIs playing a lab, not real people. They can be wrong. A paper costs about 1 cent of your AI credit.</p>
        </div>
      )}
    </div>
  );
}
