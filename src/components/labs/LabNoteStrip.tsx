import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { Play, X } from 'lucide-react';
import type { PaperNote } from '../../types/paper';
import { plural } from '../../lib/paperView';
import { boxesOf, linesOf } from '../../lib/reader/lines';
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

const GAP = 10;
/** Room for two lines of a note, whatever lies under them */
const LEAST = 56;
/** Below this the two buttons stand side by side */
const LOW = 112;

/** Where the strip leaves the tapped words in sight: at its usual place or right above them, as high as there is room. */
function besideWords(strip: HTMLElement, id: string): { strip: CSSProperties; notes: CSSProperties; isLow: boolean } | null {
  const words = [...document.querySelectorAll(`.rd-scroll [data-note="${CSS.escape(id)}"]`)].flatMap((el) => (boxesOf(el).length ? linesOf(el) : [el.getBoundingClientRect()]));
  const frame = strip.offsetParent?.getBoundingClientRect();
  if (!words.length || !frame) return null;
  const box = strip.getBoundingClientRect();
  const top = Math.min(...words.map((w) => w.top)) - GAP;
  const bottom = Math.max(...words.map((w) => w.bottom)) + GAP;
  if (box.top >= bottom) return null;
  const bar = parseFloat(getComputedStyle(strip).getPropertyValue('--rd-bar')) || 0;
  const below = box.bottom - bottom;
  const above = top - (frame.top + bar);
  const room = Math.max(above, below);
  const { paddingTop, paddingBottom } = getComputedStyle(strip);
  const maxHeight = Math.max(LEAST, room - parseFloat(paddingTop) - parseFloat(paddingBottom) - 2);
  return { strip: above > below ? { bottom: frame.bottom - top } : {}, notes: { maxHeight: `min(${maxHeight}px, 38dvh, 320px)` }, isLow: room < LOW };
}

/** What the AI labs wrote about the words that were tapped, above the player, so that the page can stay where it is. */
export function LabNoteStrip({ notes, id, onShow, onListen, onClose }: LabNoteStripProps) {
  const root = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<ReturnType<typeof besideWords>>(null);
  useLayoutEffect(() => setPlace(root.current && besideWords(root.current, id)), [id]);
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
    <div ref={root} className={`rd-notice is-news lab-strip${place?.isLow ? ' is-low' : ''}`} style={place?.strip} role="region" aria-label="What the AI readers wrote here">
      <div className="lab-strip-notes" style={place?.notes}>
        {shown.length > 1 && <span className="quiet">{plural(shown.length, 'note')} on these words</span>}
        {shown.map((note) => {
          const answers = notes.filter((n) => n.replyTo === note.id).length;
          return (
            <article key={note.id} data-lab={note.lab}>
              <strong className="note-lab">{labName(note)}</strong>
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
