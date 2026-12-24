import { NotebookPen, Pencil } from 'lucide-react';
import type { PaperDocument, PaperNote } from '../types/paper';
import { inPaperOrder, placeKey, quoteBetween, sentenceAt } from '../lib/reader/notes';
import { plural } from '../lib/paperView';
import { labName } from '../lib/readers/roster';
import { threadsOf } from '../lib/readers/threads';
import { textHtml } from '../lib/reader/render';
import type { NoteDraft, PaperNotebook } from '../lib/useNotebook';

interface NotesPanelProps {
  paper: PaperDocument;
  notebook: PaperNotebook;
  /** Where the voice is */
  spot: () => { segmentIndex: number; wordIndex: number };
  onNote: (draft: NoteDraft) => void;
  onShow: (at: string) => void;
}

/** Every highlight and note of the open paper, in the paper's order. */
export function NotesPanel({ paper, notebook, spot, onNote, onShow }: NotesPanelProps) {
  const { enabled, status, notes, retry } = notebook;
  if (!enabled) return <p className="panel-note">Notes can be saved once this paper is in your library.</p>;

  const noteHere = () => {
    const { segmentIndex, wordIndex } = spot();
    const place = sentenceAt(paper.segments, segmentIndex, wordIndex);
    onNote({ quote: quoteBetween(paper.segments, place.from, place.to), note: '', place });
  };

  return (
    <>
      <button type="button" className="btn" onClick={noteHere}>
        <NotebookPen size={17} />
        Note on this sentence
      </button>
      {status === 'loading' && <p className="panel-note">Loading your notes…</p>}
      {status === 'error' && (
        <p className="panel-note">
          Your notes could not be loaded.{' '}
          <button type="button" className="text-btn" onClick={retry}>
            Try again
          </button>
        </p>
      )}
      {status === 'ready' && notes.length === 0 && (
        <p className="panel-note">Select any text in the paper to highlight it or write a note on it.</p>
      )}
      {threadsOf(inPaperOrder(notes)).map(({ root, replies }) => (
        <NoteRow
          key={root.id}
          note={root}
          label={labelOf(paper, root)}
          answers={replies.length}
          onShow={onShow}
          onEdit={root.lab ? undefined : () => onNote(root)}
        />
      ))}
    </>
  );
}

/** An answer in one flow of text, without the marks for bold words and sources */
const withoutMarks = (answer: string) => answer.replace(/\s*\[S\d+(?:\s*[,;]\s*S\d+)*\]/g, '').replace(/\*\*(.+?)\*\*/g, '$1');

/** The section, figure or equation a note is in */
export function labelOf(paper: PaperDocument | undefined, { place }: PaperNote): string {
  if (!paper || !place || !('from' in place)) return '';
  const segment = paper.segments[place.from[0]];
  return (segment?.figureLabel || segment?.equationLabel || segment?.chapterTitle || '').replace(/\.$/, '');
}

interface NoteRowProps {
  note: PaperNote;
  label: string;
  /** How many answers stand under it */
  answers?: number;
  onShow: (at: string) => void;
  onEdit?: () => void;
}

export function NoteRow({ note, label, answers = 0, onShow, onEdit }: NoteRowProps) {
  const at = placeKey(note.place);
  return (
    <article className="note-row" data-lab={note.lab}>
      <button type="button" className="note-open" disabled={at === undefined} onClick={() => at !== undefined && onShow(at)}>
        {label && <span className="quiet one-line">{label}</span>}
        {note.quote && <span className="note-quote clamped" dangerouslySetInnerHTML={{ __html: textHtml(note.quote) }} />}
        {note.lab && <span className="note-lab">{labName(note.lab)}</span>}
        {note.forAgents && <span className="quiet">For your coding agents</span>}
        {note.note && <span className="note-words" dangerouslySetInnerHTML={{ __html: textHtml(note.by === 'ai' ? withoutMarks(note.note) : note.note) }} />}
        {answers > 0 && <span className="quiet">{plural(answers, 'answer')}</span>}
      </button>
      {onEdit && (
        <button type="button" className="round-btn" onClick={onEdit} aria-label={note.note ? 'Change this note' : 'Add words to this highlight'}>
          <Pencil size={16} />
        </button>
      )}
    </article>
  );
}
