import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowLeft, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { MOST_READERS, READER_LIMITS, costOf, type AiReader, type LabId } from '../../lib/readers/roster';
import type { Labs } from '../../lib/readers/useLabs';
import type { Readers } from '../../lib/readers/useReaders';
import { AnswerText } from '../../parts';
import './readers.css';

interface ReadersTabProps {
  readers: Readers;
  /** Whether they read along in papers, and which of them do */
  labs: Pick<Labs, 'on' | 'chosen' | 'setOn' | 'choose'>;
  /** The reader whose text is being changed, with the sheet to itself */
  editing: LabId | null;
  onEdit: (id: LabId | null) => void;
  /** Whether there is a key for a language model, which writes the personas */
  hasKey: boolean;
  /** Whether something was typed that isn't saved */
  onUnsaved: (isUnsaved: boolean) => void;
  /** A reader has a new name, which the notes it wrote have as well */
  onRenamed: () => void;
}

const reasonOf = (err: unknown) => (navigator.onLine && err instanceof Error ? err.message : 'There is no connection. Try again.');

/** The AI readers of the library: their personas to read and change, and new ones from a description. */
export function ReadersTab({ readers, labs, editing, onEdit, hasKey, onUnsaved, onRenamed }: ReadersTabProps) {
  const { status, list, removed, reload, add, change, remove } = readers;
  const [openId, setOpenId] = useState<LabId | null>(null);
  const [isAdding, setAdding] = useState(false);
  const [isBusy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  // Another device may have changed them since the app was opened
  useEffect(reload, [reload]);
  useEffect(() => () => onUnsaved(false), [onUnsaved]);
  // Another reader starts at its beginning, wherever the list was
  useEffect(() => {
    document.querySelector('.sheet[open]')?.scrollTo(0, 0);
  }, [openId, editing]);

  const open = list.find((r) => r.id === openId);
  const show = (id: LabId | null) => {
    setOpenId(id);
    onEdit(null);
    setAdding(false);
    setProblem('');
    onUnsaved(false);
  };
  /** Does one thing at a time, and says why when it fails */
  const run = async (work: () => Promise<void>) => {
    if (isBusy) return;
    setBusy(true);
    setProblem('');
    try {
      await work();
    } catch (err) {
      setProblem(reasonOf(err));
    } finally {
      setBusy(false);
    }
  };
  const trouble = problem && (
    <p className="readers-problem" role="alert">
      {problem}
    </p>
  );

  if (status !== 'ready') {
    return (
      <div className="settings-form readers">
        {status === 'loading' ? (
          <p className="quiet">Loading your readers…</p>
        ) : (
          <p className="quiet">
            Your readers could not be loaded.{' '}
            <button type="button" className="text-btn" onClick={reload}>
              Try again
            </button>
          </p>
        )}
      </div>
    );
  }

  if (open && editing === open.id) {
    return (
      <EditReader
        key={open.id}
        reader={open}
        isBusy={isBusy}
        trouble={trouble}
        onUnsaved={onUnsaved}
        onCancel={() => show(open.id)}
        onSave={(next) =>
          run(async () => {
            await change(open.id, next);
            if (next.name !== open.name) onRenamed();
            show(open.id);
          })
        }
      />
    );
  }

  if (open) {
    return (
      <article className="settings-form readers" data-lab={open.id}>
        <button type="button" className="readers-back" onClick={() => show(null)}>
          <ArrowLeft size={18} /> All readers
        </button>
        <header>
          <h3>{open.name}</h3>
          <p className="quiet">{open.about}</p>
        </header>
        <Persona text={open.persona} />
        {trouble}
        <div className="readers-actions">
          <button type="button" className="btn" onClick={() => onEdit(open.id)}>
            <Pencil size={16} /> Edit
          </button>
          {open.isChanged && (
            <button
              type="button"
              className="btn"
              disabled={isBusy}
              onClick={() =>
                window.confirm('Drop your changes to this reader?') &&
                void run(async () => {
                  await change(open.id, { isOriginal: true });
                  onRenamed();
                })
              }
            >
              Back to the original
            </button>
          )}
          <button
            type="button"
            className="btn"
            disabled={isBusy}
            onClick={() =>
              void run(async () => {
                await remove(open.id);
                show(null);
              })
            }
          >
            <Trash2 size={16} /> Remove
          </button>
        </div>
      </article>
    );
  }

  return (
    <div className="settings-form readers">
      <label className="switch-row">
        <span>
          <span>
            AI readers <span className="labs-beta">Beta</span>
          </span>
          <small>
            They read every paper you open and write in its margin. Tick who takes part. A paper costs about {costOf(labs.chosen.length)} of your AI credit.
          </small>
        </span>
        <input type="checkbox" role="switch" checked={labs.on} onChange={(e) => labs.setOn(e.target.checked)} />
      </label>
      {labs.on && !hasKey && <p className="quiet">They need a key for a language model. Add one under General.</p>}
      {isAdding ? (
        <DescribeReader
          isBusy={isBusy}
          hasKey={hasKey}
          trouble={trouble}
          onUnsaved={onUnsaved}
          onCancel={() => show(null)}
          onAdd={(description) => run(async () => show(await add(description)))}
        />
      ) : list.length < MOST_READERS ? (
        <button type="button" className="btn btn-primary" onClick={() => (show(null), setAdding(true))}>
          <Plus size={18} /> Describe a new reader
        </button>
      ) : (
        <p className="quiet">You have {MOST_READERS} readers, which is the most there can be. Remove one to describe a new one.</p>
      )}
      <ul className="readers-list">
        {list.map(({ id, name, about }) => (
          <li key={id}>
            <label className="readers-tick" data-lab={id}>
              <input
                type="checkbox"
                aria-label={`${name} takes part`}
                checked={labs.chosen.includes(id)}
                disabled={!labs.on}
                onChange={(e) => labs.choose(id, e.target.checked)}
              />
            </label>
            <button type="button" data-lab={id} onClick={() => show(id)}>
              <span>
                <strong>{name}</strong>
                <span className="quiet">{about}</span>
              </span>
              <ChevronRight size={18} />
            </button>
          </li>
        ))}
      </ul>
      {!isAdding && trouble}
      {removed.length > 0 && (
        <section>
          <h3>Removed</h3>
          <p className="quiet">Their notes are hidden, and come back with them.</p>
          <ul className="readers-list">
            {removed.map(({ id, name }) => (
              <li key={id} className="readers-gone">
                <span className="one-line">{name}</span>
                <button type="button" className="btn btn-sm" disabled={isBusy} aria-label={`Bring back ${name}`} onClick={() => void run(() => change(id))}>
                  Bring back
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** A persona as text, with its headings */
function Persona({ text }: { text: string }) {
  // Every second part is a heading
  const parts = text.split(/^#{1,6}\s+(.+)$/m);
  return (
    <div className="readers-persona">
      {parts.map((part, i) => (i % 2 ? <h4 key={i}>{part.trim()}</h4> : part.trim() && <AnswerText key={i} answer={part.trim()} />))}
    </div>
  );
}

interface FormProps {
  isBusy: boolean;
  trouble: ReactNode;
  onUnsaved: (isUnsaved: boolean) => void;
  onCancel: () => void;
}

function DescribeReader({ isBusy, hasKey, trouble, onUnsaved, onCancel, onAdd }: FormProps & { hasKey: boolean; onAdd: (description: string) => void }) {
  const [text, setText] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) onAdd(text.trim());
  };
  return (
    <form className="readers-new" onSubmit={submit}>
      <div className="field-group">
        <label htmlFor="reader-description">Who is it, and what do they look for?</label>
        <textarea
          id="reader-description"
          className="text-input"
          rows={5}
          autoFocus
          maxLength={READER_LIMITS.description}
          disabled={isBusy}
          placeholder="For example: an experimentalist who measures how peptides bind to membranes, and wants every simulation tied to something you can measure."
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onUnsaved(Boolean(e.target.value.trim()));
          }}
        />
        <p className="field-hint">
          {hasKey ? 'The AI writes the full persona from this. You can read and change it afterwards.' : 'The AI writes the persona, which needs a key for a language model. Add one under General.'}
        </p>
      </div>
      {trouble}
      <div className="readers-actions">
        <button type="submit" className="btn btn-primary" disabled={isBusy || !hasKey || !text.trim()}>
          {isBusy ? 'Writing the persona…' : 'Add reader'}
        </button>
        <button type="button" className="btn" disabled={isBusy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

type Written = Pick<AiReader, 'name' | 'about' | 'persona'>;

function EditReader({ reader, isBusy, trouble, onUnsaved, onCancel, onSave }: FormProps & { reader: AiReader; onSave: (next: Written) => void }) {
  const [next, setNext] = useState<Written>({ name: reader.name, about: reader.about, persona: reader.persona });
  const set = (patch: Partial<Written>) => {
    setNext({ ...next, ...patch });
    onUnsaved(true);
  };
  return (
    <form
      className="settings-form readers readers-edit"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(next);
      }}
    >
      <div className="field-group">
        <label htmlFor="reader-name">Name</label>
        <input id="reader-name" className="text-input" required maxLength={READER_LIMITS.name} value={next.name} onChange={(e) => set({ name: e.target.value })} />
      </div>
      <div className="field-group">
        <label htmlFor="reader-about">In one line</label>
        <input id="reader-about" className="text-input" maxLength={READER_LIMITS.about} value={next.about} onChange={(e) => set({ about: e.target.value })} />
      </div>
      <div className="field-group">
        <label htmlFor="reader-persona">Persona, in Markdown</label>
        <textarea
          id="reader-persona"
          className="text-input readers-markdown"
          required
          maxLength={READER_LIMITS.persona}
          value={next.persona}
          onChange={(e) => set({ persona: e.target.value })}
        />
        <p className="field-hint">The AI gets this text as it stands. It counts for papers that the reader hasn’t read yet, and for its next answers.</p>
      </div>
      {trouble}
      <div className="readers-actions">
        <button type="submit" className="btn btn-primary" disabled={isBusy}>
          {isBusy ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="btn" disabled={isBusy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
