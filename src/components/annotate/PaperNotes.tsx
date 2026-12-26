import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Mic, Play, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import type { ExchangeSource } from '../../types/paper';
import type { Annotations, Meter, PageNote } from '../../lib/annotate/useAnnotations';
import { plural } from '../../lib/paperView';
import { labName } from '../../lib/readers/roster';
import { isOwn, threadsOf, type NoteThread } from '../../lib/readers/threads';
import type { FigureAt } from '../../lib/usePaperPictures';
import { textHtml } from '../../lib/reader/render';
import { AnswerText } from '../AnswerText';
import { LevelBars } from './LevelBars';

export interface NotesOnPage extends Pick<Annotations, 'jot' | 'finish' | 'remove' | 'retry' | 'write' | 'speak' | 'recording'> {
  /** Plays the paper from a note's place */
  onListen: (note: PageNote) => void;
  onOpenSource: (source: ExchangeSource) => void;
  /** A note that was asked for, with its answers. A new object opens it again. */
  opened?: { id: string } | null;
  /** Where there is room for one line of an AI reader's note only: shows the whole of it */
  onLabNote?: (id: string) => void;
  figureAt?: FigureAt;
}

/** Notes long enough to push the others away are folded */
const LONG_NOTE = 420;

/** The notes that stand at one block: in the margin beside it, or below it where there is no margin. */
export function PaperNotes({ notes, page }: { notes?: PageNote[]; page?: NotesOnPage }) {
  if (!notes?.length || !page) return null;
  return (
    <div className="rd-notes">
      {threadsOf(notes).map((thread) =>
        thread.root.lab && page.onLabNote ? (
          <LabLine key={thread.root.id} note={thread.root} onOpen={page.onLabNote} />
        ) : thread.root.lab || thread.replies.length ? (
          <Discussion key={thread.root.id} {...thread} page={page} />
        ) : (
          <PaperNote key={thread.root.id} note={thread.root} page={page} />
        )
      )}
    </div>
  );
}

const listed = new Intl.ListFormat('en-GB');

const nameOf = (note: PageNote) => (note.forAgents ? 'For your coding agents' : note.lab ? labName(note) : note.by === 'ai' ? 'AI note' : 'You');

/** Who wrote something here and how it begins, in one line. */
function LabLine({ note, onOpen }: { note: PageNote; onOpen: (id: string) => void }) {
  return (
    <button type="button" className="rd-note lab-line" data-lab={note.lab} aria-label={`Note by ${nameOf(note)}`} onClick={() => onOpen(note.id)}>
      <strong>{nameOf(note)}</strong> <span dangerouslySetInnerHTML={{ __html: textHtml(note.note.replaceAll('**', '')) }} />
    </button>
  );
}

function PaperNote({ note, page }: { note: PageNote; page: NotesOnPage }) {
  const isByAi = note.by === 'ai';
  return (
    <aside className={`rd-note is-${note.state}${isByAi ? ' is-by-ai' : ''}`} data-note-id={note.id} aria-label={isByAi ? 'Note by the AI' : 'Your note'}>
      {isByAi && (
        <span className="rd-note-by">
          <Sparkles size={13} aria-hidden="true" /> {nameOf(note)}
        </span>
      )}
      <NoteBody note={note} page={page} />
    </aside>
  );
}

/** A note with its answers. One between AI labs starts folded, and one the reader takes part in open. */
function Discussion({ root, replies, page }: NoteThread<PageNote> & { page: NotesOnPage }) {
  const [chosen, setOpen] = useState<boolean>();
  const all = [root, ...replies];
  const isOpen = chosen ?? all.some(isOwn);
  const { opened } = page;
  useEffect(() => {
    if (opened?.id === root.id) setOpen(true);
  }, [opened, root.id]);
  // While someone writes, the margin keeps this card at its line
  const active = all.find((n) => n.state === 'writing' || n.state === 'listening');
  const others = [...new Set(replies.map(nameOf))];
  const answer = () => {
    setOpen(true);
    page.write({ quote: root.quote, note: '', place: root.place, replyTo: root.id });
  };
  const discard = () => {
    if (replies.some(isOwn) && !window.confirm('Delete this note and everything written under it, your own words included?')) return;
    page.remove(root.id);
  };
  return (
    <aside
      className={`rd-note rd-thread is-${active?.state ?? 'saved'}${isOpen ? '' : ' is-closed'}`}
      data-note-id={root.id}
      data-lab={root.lab}
      aria-label={`Note by ${root.lab ? nameOf(root) : 'you'}, with ${plural(replies.length, 'answer')}`}
    >
      <Entry note={root} page={page} onPress={root.lab ? () => setOpen(!isOpen) : undefined} />
      {isOpen && replies.map((reply) => <Entry key={reply.id} note={reply} page={page} isReply />)}
      {!active && (
        <span className="rd-thread-foot">
          {replies.length > 0 && (
            <button type="button" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
              {isOpen ? 'Fold' : `${plural(replies.length, 'answer')} from ${listed.format(others)}`}
            </button>
          )}
          {(isOpen || !replies.length) && (
            <button type="button" onClick={answer}>
              Answer
            </button>
          )}
          {(isOpen || !replies.length) && (
            <button type="button" onClick={discard} aria-label="Delete this note and its answers" title="Delete">
              <Trash2 size={14} />
            </button>
          )}
        </span>
      )}
    </aside>
  );
}

function Entry({ note, page, isReply = false, onPress }: { note: PageNote; page: NotesOnPage; isReply?: boolean; onPress?: () => void }) {
  return (
    <div className={`rd-entry${note.by ? ' is-by-ai' : ''}${isReply ? ' is-reply' : ''}`} data-lab={note.lab}>
      {(isReply || note.by) && <span className="rd-note-by">{nameOf(note)}</span>}
      <NoteBody note={note} page={page} onPress={onPress} />
    </div>
  );
}

function NoteBody({ note, page, onPress }: { note: PageNote; page: NotesOnPage; onPress?: () => void }) {
  const { state, problem } = note;
  if (state === 'writing') return <Writing note={note} page={page} />;
  return (
    <>
      <Words note={note} page={page} onPress={onPress} />
      {state === 'listening' && page.recording && <Listening meter={page.recording.meter} />}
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
  );
}

/** What a note says. A press opens it for a change, or does `onPress`. What an AI lab wrote can't be changed. */
function Words({ note, page, onPress }: { note: PageNote; page: NotesOnPage; onPress?: () => void }) {
  const [unfolded, setUnfolded] = useState(false);
  const { opened } = page;
  useEffect(() => {
    if (opened?.id === note.id) setUnfolded(true);
  }, [note.id, opened]);
  if (!note.note) return null;
  const canFold = note.note.length > LONG_NOTE;
  const words = (
    <div className={canFold && !unfolded ? 'is-folded' : undefined}>
      {note.by === 'ai' ? (
        <AnswerText answer={note.note} sources={note.sources} onOpenSource={page.onOpenSource} figureAt={page.figureAt} />
      ) : (
        <span dangerouslySetInnerHTML={{ __html: textHtml(note.note) }} />
      )}
    </div>
  );
  const isBusy = note.state === 'listening' || note.state === 'hearing';
  const press = onPress ?? (note.lab ? undefined : () => page.write(note));
  return (
    <>
      <div
        className="rd-note-words"
        // A link or a source inside keeps its own press
        onClick={(e) => {
          if (isBusy || !press || window.getSelection()?.isCollapsed === false || (e.target as Element).closest('button, a')) return;
          press();
        }}
      >
        {words}
      </div>
      {canFold && (
        <button type="button" className="rd-note-more" onClick={() => setUnfolded(!unfolded)}>
          {unfolded ? 'Show less' : 'Show all'}
        </button>
      )}
      {!isBusy && !note.lab && (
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
        <button type="button" aria-label="Speak a note" title="Speak a note" onClick={() => page.speak({ ...note, note: text.trim() })}>
          <Mic size={15} />
        </button>
        {note.note && note.place && 'from' in note.place && (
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

/** Holds the place of a note that is being said. The play bar has the button that ends it. */
function Listening({ meter }: { meter: Meter }) {
  return (
    <div className="rd-note-status">
      <LevelBars meter={meter} />
      Your note comes here
    </div>
  );
}
