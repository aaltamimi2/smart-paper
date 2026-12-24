import { useEffect, useRef } from 'react';
import { Play, X } from 'lucide-react';
import type { PaperNote } from '../../types/paper';
import { plural } from '../../lib/paperView';
import { labNotesOn } from '../../lib/reader/notes';
import { labName } from '../../lib/readers/roster';
import { AnswerText } from '../AnswerText';

interface LabNoteStripProps {
  /** The notes on the page */
  notes: PaperNote[];
  /** The note whose words were tapped */
  id: string;
  /** Goes to a note on the page, with its answers */
  onShow: (id: string) => void;
  /** Plays the paper from a note's words */
  onListen: (note: PaperNote) => void;
  onClose: () => void;
}

/** What the AI labs wrote about the words that were tapped, above the player, so that the page can stay where it is. */
export function LabNoteStrip({ notes, id, onShow, onListen, onClose }: LabNoteStripProps) {
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    // The tap that opened it is still on its way up the page
    const since = performance.now();
    // Not at a press, which can also be the start of a scroll
    const onClick = (e: MouseEvent) => {
      if (e.timeStamp > since && !root.current?.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [id, onClose]);

  const shown = labNotesOn(notes, id);
  if (!shown.length) return null;
  const canPlay = shown[0].place && 'from' in shown[0].place;
  return (
    <div ref={root} className="rd-notice is-news lab-strip" role="region" aria-label="What the AI readers wrote here">
      <div className="lab-strip-notes">
        {shown.length > 1 && <span className="quiet">{plural(shown.length, 'note')} on these words</span>}
        {shown.map((note) => {
          const answers = notes.filter((n) => n.replyTo === note.id).length;
          return (
            <article key={note.id} data-lab={note.lab}>
              <strong className="note-lab">{note.lab && labName(note.lab)}</strong>
              <AnswerText answer={note.note} />
              <button type="button" className="lab-strip-show" onClick={() => onShow(note.id)}>
                {answers ? `Show with ${plural(answers, 'answer')}` : 'Show on the page'}
              </button>
            </article>
          );
        })}
      </div>
      <span className="lab-strip-tools">
        <button type="button" onClick={onClose} aria-label="Dismiss">
          <X size={16} />
        </button>
        {canPlay && (
          <button type="button" onClick={() => onListen(shown[0])} aria-label="Listen from here" title="Listen from here">
            <Play size={16} />
          </button>
        )}
      </span>
    </div>
  );
}
