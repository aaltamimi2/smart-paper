import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Mic, Play, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import type { ExchangeSource } from '../../types/paper';
import type { Annotations, Meter, PageNote } from '../../lib/annotate/useAnnotations';
import { textHtml } from '../../lib/reader/render';
import { AnswerText } from '../AnswerText';

export interface NotesOnPage extends Pick<Annotations, 'jot' | 'finish' | 'remove' | 'retry' | 'write' | 'speak' | 'stopSpeaking' | 'recording'> {
  /** Plays the paper from a note's place */
  onListen: (note: PageNote) => void;
  onOpenSource?: (source: ExchangeSource) => void;
}

/** Notes long enough to push the others away are folded */
const LONG_NOTE = 420;

/** The notes that stand at one block: in the margin beside it, or below it where there is no margin. */
export function PaperNotes({ notes, page }: { notes?: PageNote[]; page?: NotesOnPage }) {
  if (!notes?.length || !page) return null;
  return (
    <div className="rd-notes">
      {notes.map((note) => (
        <PaperNote key={note.id} note={note} page={page} />
      ))}
    </div>
  );
}

function PaperNote({ note, page }: { note: PageNote; page: NotesOnPage }) {
  const { state, problem } = note;
  const isByAi = note.by === 'ai';
  return (
    <aside className={`rd-note is-${state}${isByAi ? ' is-by-ai' : ''}`} data-note-id={note.id} aria-label={isByAi ? 'Note by the AI' : 'Your note'}>
      {isByAi && (
        <span className="rd-note-by">
          <Sparkles size={13} aria-hidden="true" /> AI note
        </span>
      )}
      {state === 'writing' ? (
        <Writing note={note} page={page} />
      ) : (
        <>
          <Words note={note} page={page} />
          {state === 'listening' && page.recording && <Listening meter={page.recording.meter} onStop={page.stopSpeaking} />}
          {state === 'hearing' && <p className="rd-note-status" role="status">Writing down what you said…</p>}
          {state === 'unsaved' && (
            <div className="rd-note-status is-problem" role="alert">
              {problem}
              <span className="rd-note-tools">
                <button type="button" onClick={() => page.retry(note.id)}>
                  <RotateCcw size={15} /> Try again
                </button>
                <button type="button" onClick={() => page.remove(note.id)} aria-label="Delete this note">
                  <Trash2 size={15} />
                </button>
              </span>
            </div>
          )}
        </>
      )}
    </aside>
  );
}

function Words({ note, page }: { note: PageNote; page: NotesOnPage }) {
  const [unfolded, setUnfolded] = useState(false);
  if (!note.note) return null;
  const canFold = note.note.length > LONG_NOTE;
  const words = (
    <div className={canFold && !unfolded ? 'is-folded' : undefined}>
      {note.by === 'ai' ? (
        <AnswerText answer={note.note} sources={note.sources} onOpenSource={page.onOpenSource} />
      ) : (
        <span dangerouslySetInnerHTML={{ __html: textHtml(note.note) }} />
      )}
    </div>
  );
  const isBusy = note.state === 'listening' || note.state === 'hearing';
  return (
    <>
      <div
        className="rd-note-words"
        // A link or a source inside keeps its own press
        onClick={(e) => {
          if (isBusy || window.getSelection()?.isCollapsed === false || (e.target as Element).closest('button, a')) return;
          page.write(note);
        }}
      >
        {words}
      </div>
      {canFold && (
        <button type="button" className="rd-note-more" onClick={() => setUnfolded(!unfolded)}>
          {unfolded ? 'Show less' : 'Show all'}
        </button>
      )}
      {!isBusy && (
        <button type="button" className="rd-note-edit" onClick={() => page.write(note)}>
          Change this note
        </button>
      )}
    </>
  );
}

function Writing({ note, page }: { note: PageNote; page: NotesOnPage }) {
  const [text, setText] = useState(note.note);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const latest = useRef(text);
  latest.current = text;

  // Inside the tap that opened it, or phones don't bring up the keyboard
  useLayoutEffect(() => {
    const area = field.current;
    area?.focus();
    area?.setSelectionRange(area.value.length, area.value.length);
  }, []);
  useLayoutEffect(() => {
    const area = field.current;
    if (!area) return;
    area.style.height = 'auto';
    area.style.height = `${area.scrollHeight}px`;
  }, [text]);

  // Going on to something else saves, as it does on paper. So does leaving the page.
  const { finish } = page;
  useEffect(() => {
    const leave = (e: PointerEvent) => {
      const target = e.target as Element;
      if (root.current?.contains(target)) return;
      finish(note.id, latest.current);
      // A tap on the text would also make the voice jump there
      if (!target.closest('.rd-page')) return;
      const swallow = (click: Event) => click.stopPropagation();
      document.addEventListener('click', swallow, { capture: true, once: true });
      window.setTimeout(() => document.removeEventListener('click', swallow, true), 600);
    };
    document.addEventListener('pointerdown', leave);
    return () => document.removeEventListener('pointerdown', leave);
  }, [finish, note.id]);

  return (
    <div ref={root} className="rd-note-writing">
      <textarea
        ref={field}
        rows={1}
        maxLength={10_000}
        aria-label="Your note"
        placeholder="Write in the margin"
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          page.jot(note.id, e.target.value);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          const isDone = e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches);
          if (!isDone) return;
          e.preventDefault();
          finish(note.id, text);
        }}
      />
      <span className="rd-note-tools">
        <button type="button" className="is-main" onClick={() => finish(note.id, text)}>
          <Check size={15} /> Done
        </button>
        <button type="button" aria-label="Say it" title="Say it" onClick={() => page.speak({ ...note, note: text.trim() })}>
          <Mic size={15} />
        </button>
        {note.note && (
          <button type="button" aria-label="Listen from here" title="Listen from here" onClick={() => (finish(note.id, text), page.onListen(note))}>
            <Play size={15} />
          </button>
        )}
        {note.note && (
          <button type="button" aria-label="Delete this note" title="Delete" onClick={() => page.remove(note.id)}>
            <Trash2 size={15} />
          </button>
        )}
      </span>
    </div>
  );
}

function Listening({ meter, onStop }: { meter: Meter; onStop: () => void }) {
  return (
    <div className="rd-note-status" role="status">
      <LevelBars meter={meter} />
      Listening
      <button type="button" className="rd-note-stop" onClick={onStop}>
        <Check size={15} /> Done
      </button>
    </div>
  );
}

/** Bars that move with the reader's voice */
export function LevelBars({ meter }: { meter: Meter }) {
  const level = useSyncExternalStore(meter.subscribe, () => meter.level);
  return (
    <span className="rd-level" style={{ '--level': level } as React.CSSProperties} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}
