import { useState } from 'react';
import { Play, Trash2 } from 'lucide-react';
import { textHtml } from '../lib/reader/render';
import type { NoteDraft } from '../lib/useNotebook';
import { Sheet } from './site/Sheet';

interface NoteSheetProps {
  draft: NoteDraft;
  onSave: (draft: NoteDraft) => Promise<void>;
  /** For a note that exists already */
  onRemove?: () => Promise<void>;
  onListen?: () => void;
  onClose: () => void;
}

/** Writes a note on a highlighted text, or changes one. It stays open until the note is safely saved. */
export function NoteSheet({ draft, onSave, onRemove, onListen, onClose }: NoteSheetProps) {
  const [note, setNote] = useState(draft.note);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const isNew = !draft.id;

  const run = async (work: () => Promise<void>, failure: string) => {
    setBusy(true);
    setProblem('');
    try {
      await work();
      onClose();
    } catch {
      setProblem(failure);
      setBusy(false);
    }
  };

  return (
    <Sheet
      title={isNew ? 'New note' : draft.note ? 'Your note' : 'Your highlight'}
      // Written words are not thrown away by a tap beside the sheet
      onClose={() => {
        if (note.trim() === draft.note || window.confirm('Close without saving what you wrote?')) onClose();
      }}
    >
      <form
        className="note-form"
        onSubmit={(e) => {
          e.preventDefault();
          void run(() => onSave({ ...draft, note: note.trim() }), 'This note could not be saved. Check your connection and try again.');
        }}
      >
        {draft.quote && <blockquote className="note-quote" dangerouslySetInnerHTML={{ __html: textHtml(draft.quote) }} />}
        <textarea
          aria-label="Your note"
          placeholder="Write a note"
          rows={5}
          maxLength={10_000}
          autoFocus
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        {problem && (
          <p className="field-problem" role="alert">
            {problem}
          </p>
        )}
        <div className="note-actions">
          <button type="submit" className="btn btn-primary" disabled={busy || note.trim() === draft.note}>
            Save
          </button>
          {onListen && (
            <button type="button" className="btn" disabled={note.trim() !== draft.note} onClick={onListen}>
              <Play size={16} fill="currentColor" />
              Listen from here
            </button>
          )}
          {onRemove && (
            <button
              type="button"
              className="round-btn"
              aria-label={draft.note ? 'Delete this note' : 'Remove this highlight'}
              disabled={busy}
              onClick={() => void run(onRemove, 'This could not be deleted. Check your connection and try again.')}
            >
              <Trash2 size={18} />
            </button>
          )}
        </div>
      </form>
    </Sheet>
  );
}
