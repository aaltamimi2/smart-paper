import { UserRoundPlus, UsersRound } from 'lucide-react';
import type { PaperNote } from '../../types/paper';
import { plural } from '../../lib/paperView';
import type { LabId } from '../../lib/readers/roster';
import type { Labs } from '../../lib/readers/useLabs';
import { useDismiss } from '../useDismiss';
import './labs.css';

/** The end of many messages, which the button beside them says as well */
const TRY_AGAIN = / Try again( in a \w+)?\.$/;

/** Whether they are at work, or something went wrong */
export function labsNews({ on, chosen, busy, problem }: Labs): 'is-busy' | 'has-problem' | undefined {
  if (!on) return undefined;
  if (problem) return 'has-problem';
  return chosen.some((id) => busy[id]) ? 'is-busy' : undefined;
}

/** Leads to the menu from the reader's own, where the bar has no room for the button */
export function LabsRow({ labs, onOpen }: { labs: Labs; onOpen: () => void }) {
  const news = labsNews(labs);
  return (
    <button type="button" className="vd-row" onClick={onOpen}>
      <UsersRound size={18} />
      AI readers
      <span className="labs-beta">Beta</span>
      <small>{news === 'has-problem' ? 'Stopped' : news ? 'At work' : labs.on ? 'On' : 'Off'}</small>
    </button>
  );
}

interface LabsMenuProps {
  labs: Labs;
  isOpen: boolean;
  onOpen: (isOpen: boolean) => void;
  /** False where a row of the reader's menu leads here */
  hasButton: boolean;
  /** All notes on the paper */
  notes: PaperNote[];
  onOpenSettings: () => void;
  /** Opens the list of readers in Settings, to add, read or change them */
  onOpenReaders: () => void;
}

/** The button for the AI readers, with a menu to switch them on and pick them. */
export function LabsMenu({ labs, isOpen, onOpen, hasButton, notes, onOpenSettings, onOpenReaders }: LabsMenuProps) {
  const { on, readers, chosen, setOn, choose, busy, problem, retry, start, isReady } = labs;
  const root = useDismiss<HTMLDivElement>(isOpen, () => onOpen(false));
  const news = labsNews(labs);
  const statusOf = (id: LabId) => {
    if (busy[id]) return busy[id] === 'read' ? 'Reading the paper…' : 'Answering…';
    const count = notes.filter((n) => n.lab === id).length;
    return count ? plural(count, 'note') : '';
  };

  return (
    <div className={hasButton ? 'labs' : 'labs is-in-menu'} ref={root}>
      {hasButton && (
        <button
          type="button"
          className={`rd-round rd-worded${on ? ' is-on' : ''}${news ? ` has-news ${news}` : ''}`}
          aria-expanded={isOpen}
          aria-label="AI readers"
          title="AI readers (Beta)"
          onClick={() => onOpen(!isOpen)}
        >
          <UsersRound size={19} />
          AI readers
          <span className="labs-beta">Beta</span>
        </button>
      )}
      {isOpen && (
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
          {readers.map(({ id, name, about }) => (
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
          <button
            type="button"
            className="vd-row labs-edit"
            onClick={() => {
              onOpen(false);
              onOpenReaders();
            }}
          >
            <UserRoundPlus size={18} />
            Add or edit readers
          </button>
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
          <p className="labs-fine quiet">AIs playing a part, not real people. They can be wrong. A paper costs about {plural(Math.max(1, Math.round(chosen.length / 3)), 'cent')} of your AI credit.</p>
        </div>
      )}
    </div>
  );
}
