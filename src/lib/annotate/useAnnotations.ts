import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PaperDocument, PaperNote } from '../../types/paper';
import { keytermsOf, transcribe } from '../call/hear';
import { describeMicFailure, Microphone } from '../call/mic';
import type { Reading } from '../playback/PaperPlayer';
import { editionOf } from '../again/version';
import { noteHere } from '../reader/notes';
import type { NoteDraft, PaperNotebook } from '../useNotebook';
import { keepNote, keptNotes, letGoOfNote, sendKeptNote, type KeptNote } from './keptNotes';
import { SilenceWatch } from './silence';

/**
 * - `writing`: open for typing
 * - `listening`: the reader is speaking it
 * - `hearing`: what was said is being turned into text
 * - `unsaved`: neither saved nor turned into text; `problem` says why
 */
export type NoteState = 'saved' | 'writing' | 'listening' | 'hearing' | 'unsaved';

/** A note as the page shows it */
export interface PageNote extends PaperNote {
  state: NoteState;
  problem?: string;
}

/** A note that differs from what the library has */
interface OpenNote extends Omit<KeptNote, 'paperId'> {
  state: Exclude<NoteState, 'saved'>;
  at: number;
  problem?: string;
}

/** How loud the reader is, from 0 to 1. Apart from the rest, because it changes ten times a second. */
export interface Meter {
  level: number;
  subscribe: (fn: () => void) => () => void;
}

export interface Recording {
  id: string;
  meter: Meter;
  /** When it began, as a time stamp */
  since: number;
}

/** What just happened to a note. The note itself may be out of sight, or gone. */
export interface NoteNews {
  /** The note to look for on the page */
  id: string;
  title: string;
  text: string;
  /** Brings a deleted note back */
  undo?: () => void;
}

export interface Annotations {
  /** False where nothing can be saved */
  enabled: boolean;
  /** Every highlight and note, the ones not saved yet included */
  notes: PageNote[];
  /** Opens a note for typing: an earlier one, by its id, or a new one */
  write: (draft: NoteDraft) => void;
  /** Keeps what has been typed so far on the device, in case the page closes */
  jot: (id: string, text: string) => void;
  /** Ends the typing and saves. A new note without words goes away. */
  finish: (id: string, text: string) => void;
  highlight: (draft: NoteDraft) => void;
  remove: (id: string) => void;
  /** Tries again to save a note, or to turn what was said into text */
  retry: (id: string) => void;
  recording: Recording | null;
  /** Records a voice note on a text, or on the sentence being read. Call it from a tap. */
  speak: (draft?: NoteDraft) => void;
  /** Ends the recording. The words appear in the note a moment later. */
  stopSpeaking: () => void;
  cancelSpeaking: () => void;
  /** The papers, other than the open one, with notes that could not be saved yet */
  waitingIn: string[];
  /** Something that went wrong and has no note to stand on */
  notice: string;
  dismissNotice: () => void;
  news: NoteNews | null;
  dismissNews: () => void;
}

interface Options {
  /** The paper on the screen */
  paper: PaperDocument | null;
  /** The reader's library, or null where nothing can be saved */
  library: PaperDocument[] | null;
  notebook: PaperNotebook;
  /** The reading, or the explainer film that is on instead */
  player: Reading | null;
  /** The reader's keys for turning speech into text */
  voiceKeys: Record<string, string>;
}

const KEEP_OPEN = 'Keep this page open, or it is lost.';
const notSaved = (isKept: boolean) => `Not saved yet. ${isKept ? 'It is kept on this device.' : KEEP_OPEN}`;
const NO_PAPERS: string[] = [];

/** What was said in a voice note, after what was typed before it. Empty when no words were heard. */
async function wordsOf({ draft, sound = [] }: Pick<KeptNote, 'draft' | 'sound'>, paper: PaperDocument, keys: Record<string, string>): Promise<string> {
  const terms = keytermsOf(paper);
  const said = (await Promise.all(sound.map((wav) => transcribe(wav, terms, keys)))).join(' ').trim();
  return said && [draft.note, said].filter(Boolean).join(' ');
}

/** Longer recordings are ended, so that a forgotten microphone doesn't stay on */
const MAX_RECORDING_MS = 10 * 60_000;

/** The reader's notes on the open paper, with those being typed or spoken. */
export function useAnnotations({ paper, library, notebook, player, voiceKeys }: Options): Annotations {
  const paperId = paper?.id ?? '';
  const edition = editionOf(paper ?? {});
  const [open, setOpen] = useState<{ paperId: string; notes: OpenNote[] }>({ paperId, notes: [] });
  const [recording, setRecording] = useState<Recording | null>(null);
  const [notice, setNotice] = useState('');
  const [news, setNews] = useState<NoteNews | null>(null);
  useEffect(() => setNews(null), [paperId]);
  const latest = useRef({ paper, library, notebook, player, voiceKeys, open: [] as OpenNote[] });
  const openHere = open.paperId === paperId ? open.notes : [];
  latest.current = { paper, library, notebook, player, voiceKeys, open: openHere };
  /** The notes on their way to the library, or being turned into text */
  const underWay = useRef(new Set<string>());

  const change = useCallback((id: string, next: OpenNote | null, ofPaper: string) => {
    setOpen((now) => {
      if (now.paperId !== ofPaper && latest.current.paper?.id !== ofPaper) return now;
      const rest = now.paperId === ofPaper ? now.notes.filter((n) => n.id !== id) : [];
      return { paperId: ofPaper, notes: next ? [...rest, next] : rest };
    });
  }, []);

  /** Saves a note, or leaves it on the page and on the device when that fails. Answers what went wrong, if anything. */
  const store = useCallback(
    async (note: OpenNote, ofPaper: string) => {
      underWay.current.add(note.id);
      const kept = { id: note.id, paperId: ofPaper, draft: note.draft };
      const isKept = await keepNote(kept);
      // Another paper may be open by now, and the notebook is always that of the open one
      const { notebook: book } = latest.current;
      const saving = book.paperId === ofPaper ? book.save({ ...note.draft, id: note.id }) : sendKeptNote(kept, note.draft);
      // The notebook shows it from here on
      change(note.id, null, ofPaper);
      try {
        await saving;
        await letGoOfNote(note.id);
        return '';
      } catch {
        const problem = notSaved(isKept);
        change(note.id, { ...note, state: 'unsaved', problem }, ofPaper);
        return problem;
      } finally {
        underWay.current.delete(note.id);
      }
    },
    [change]
  );

  /** Turns the recorded pieces of a note into text, and saves it. */
  const hear = useCallback(
    async (note: OpenNote, ofPaper: string) => {
      const { paper: heardIn, voiceKeys: keys } = latest.current;
      if (!note.sound?.length || heardIn?.id !== ofPaper) return;
      change(note.id, { ...note, state: 'hearing', problem: undefined }, ofPaper);
      underWay.current.add(note.id);
      const tell = (title: string, text: string) => latest.current.paper?.id === ofPaper && setNews({ id: note.id, title, text });
      try {
        const text = await wordsOf(note, heardIn, keys);
        if (!text) {
          tell('Your note', 'No words were heard.');
          change(note.id, { ...note, state: 'unsaved', problem: 'No words were heard.' }, ofPaper);
          return;
        }
        const problem = await store({ ...note, sound: undefined, draft: { ...note.draft, note: text } }, ofPaper);
        tell(problem || 'Note saved', text);
      } catch (err) {
        const why = err instanceof Error && navigator.onLine ? err.message : 'There is no connection.';
        const isKept = await keepNote({ id: note.id, paperId: ofPaper, draft: note.draft, sound: note.sound });
        const problem = `${why} ${isKept ? 'Your recording is kept on this device.' : KEEP_OPEN}`;
        change(note.id, { ...note, state: 'unsaved', problem }, ofPaper);
        tell('Your note', problem);
      } finally {
        underWay.current.delete(note.id);
      }
    },
    [change, store]
  );

  // What an earlier visit couldn't save goes now, and again once there is a connection
  const { enabled, status } = notebook;
  useEffect(() => {
    if (!enabled || status !== 'ready' || !paperId) return;
    let active = true;
    const send = async () => {
      const kept = await keptNotes();
      for (const { id, paperId: of, draft, sound } of kept) {
        if (of !== paperId) continue;
        const now = latest.current.open.find((n) => n.id === id);
        if (!active || (now && now.state !== 'unsaved')) continue;
        const note: OpenNote = { id, draft: { edition: 1, ...draft }, sound, state: 'unsaved', at: now?.at ?? Date.now() };
        void (sound ? hear(note, paperId) : store(note, paperId));
      }
    };
    void send();
    window.addEventListener('online', send);
    return () => {
      active = false;
      window.removeEventListener('online', send);
    };
  }, [enabled, hear, paperId, status, store]);

  // Those on other papers go too, whichever page is open
  const [waitingIn, setWaitingIn] = useState(NO_PAPERS);
  const canSave = Boolean(library?.length);
  useEffect(() => {
    if (!canSave) return;
    let active = true;
    const send = async () => {
      const waiting = new Set<string>();
      for (const note of await keptNotes()) {
        const about = latest.current.library?.find((p) => p.id === note.paperId);
        const isElsewhere = () => active && latest.current.paper?.id !== note.paperId;
        if (!about || !isElsewhere() || underWay.current.has(note.id)) continue;
        underWay.current.add(note.id);
        try {
          const text = note.sound ? await wordsOf(note, about, latest.current.voiceKeys) : note.draft.note;
          if (!isElsewhere()) continue;
          if (note.sound && !text) waiting.add(note.paperId);
          else await sendKeptNote(note, { ...note.draft, note: text });
        } catch {
          waiting.add(note.paperId);
        } finally {
          underWay.current.delete(note.id);
        }
      }
      if (active) setWaitingIn(waiting.size ? [...waiting] : NO_PAPERS);
    };
    void send();
    window.addEventListener('online', send);
    return () => {
      active = false;
      window.removeEventListener('online', send);
    };
  }, [canSave, paperId]);

  const write = useCallback(
    (draft: NoteDraft) => {
      const id = draft.id ?? crypto.randomUUID();
      change(id, { id, draft: { ...draft, id, edition: editionOf(latest.current.paper ?? {}) }, state: 'writing', at: Date.now() }, paperId);
    },
    [change, paperId]
  );

  const jotting = useRef(0);
  const jot = useCallback(
    (id: string, text: string) => {
      window.clearTimeout(jotting.current);
      jotting.current = window.setTimeout(() => {
        const note = latest.current.open.find((n) => n.id === id);
        if (note?.state === 'writing' && text.trim()) void keepNote({ id, paperId, draft: { ...note.draft, note: text.trim() } });
      }, 400);
    },
    [paperId]
  );

  const remove = useCallback(
    (id: string) => {
      window.clearTimeout(jotting.current);
      const { notebook: library, open: unsaved } = latest.current;
      const saved = library.notes.find((n) => n.id === id);
      const own = unsaved.find((n) => n.id === id);
      change(id, null, paperId);
      let gone: Promise<unknown> = letGoOfNote(id);
      if (saved) {
        gone = library.remove(saved).catch(() => {
          setNews(null);
          setNotice('That could not be deleted. Check your connection and try again.');
        });
      }
      // The library deletes a note together with its answers, so they come back together too
      const lost: OpenNote[] = saved
        ? [saved, ...library.notes.filter((n) => n.replyTo === id)].map((n) => ({ id: n.id, draft: { ...n, edition }, state: 'unsaved', at: n.createdAt }))
        : own && (own.sound || own.draft.note) ? [own] : [];
      if (!lost.length) return;
      const undo = async () => {
        setNews(null);
        await gone;
        for (const note of lost) {
          if (note.sound) {
            const isKept = await keepNote({ id, paperId, draft: note.draft, sound: note.sound });
            change(id, { ...note, state: 'unsaved', problem: note.problem ?? notSaved(isKept) }, paperId);
          } else await store(note, paperId);
        }
      };
      const { note, quote } = lost[0].draft;
      setNews({ id, title: note || lost[0].sound ? 'Note deleted' : 'Highlight removed', text: note || quote, undo: () => void undo() });
    },
    [change, edition, paperId, store]
  );

  const finish = useCallback(
    (id: string, text: string) => {
      window.clearTimeout(jotting.current);
      const note = latest.current.open.find((n) => n.id === id);
      if (note?.state !== 'writing') return;
      const words = text.trim();
      const saved = latest.current.notebook.notes.find((n) => n.id === id);
      if (words === (saved?.note ?? '')) {
        change(id, null, paperId);
        void letGoOfNote(id);
      } else if (!words) remove(id);
      else void store({ ...note, draft: { ...note.draft, note: words } }, paperId);
    },
    [change, paperId, remove, store]
  );

  const highlight = useCallback(
    (draft: NoteDraft) => {
      const id = crypto.randomUUID();
      void store({ id, draft: { ...draft, edition: editionOf(latest.current.paper ?? {}) }, state: 'unsaved', at: Date.now() }, paperId);
    },
    [paperId, store]
  );

  const retry = useCallback(
    (id: string) => {
      const note = latest.current.open.find((n) => n.id === id);
      if (note) void (note.sound ? hear(note, paperId) : store(note, paperId));
    },
    [hear, paperId, store]
  );

  /** The recording under way. `end` closes the microphone and lets the paper go on. */
  const mic = useRef<{ end: (keep: boolean) => void } | null>(null);

  const speak = useCallback(
    (about?: NoteDraft) => {
      const { paper: here, player: voice } = latest.current;
      if (mic.current || !here || !voice) return;
      setNotice('');
      const spot = voice.getSnapshot();
      const wasPlaying = spot.isPlaying;
      const draft: NoteDraft = about ?? { ...noteHere(here, spot), note: '', via: 'voice' };
      const id = draft.id ?? crypto.randomUUID();
      const note: OpenNote = { id, draft: { ...draft, id, edition: editionOf(here), via: draft.note ? draft.via : 'voice' }, state: 'listening', at: Date.now() };
      const sound: Blob[] = [];
      const silence = new SilenceWatch();
      const listeners = new Set<() => void>();
      const meter: Meter = {
        level: 0,
        subscribe: (fn) => {
          listeners.add(fn);
          return () => listeners.delete(fn);
        },
      };

      // A phone may end the page as soon as the reader looks at another app
      const keepSoFar = () => {
        const last = microphone.soFar();
        const all = last ? [...sound, last] : [...sound];
        if (all.length) void keepNote({ id, paperId: here.id, draft: note.draft, sound: all });
      };
      const handleVisibility = () => document.hidden && keepSoFar();

      const end = (keep: boolean) => {
        if (mic.current?.end !== end) return;
        mic.current = null;
        window.clearTimeout(longest);
        document.removeEventListener('visibilitychange', handleVisibility);
        window.removeEventListener('pagehide', keepSoFar);
        // Hands over the last piece at once
        if (keep) microphone.stopTalking();
        microphone.stop();
        setRecording(null);
        if (wasPlaying && latest.current.player === voice) voice.play();
        if (keep && sound.length) {
          const spoken = { ...note, sound };
          void keepNote({ id, paperId: here.id, draft: note.draft, sound });
          void hear(spoken, here.id);
        } else {
          void (note.draft.note ? keepNote({ id, paperId: here.id, draft: note.draft }) : letGoOfNote(id));
          // Words typed before go back to being typed
          change(id, note.draft.note ? { ...note, state: 'writing' } : null, here.id);
        }
      };
      const microphone = new Microphone({
        onSpeech: (wav) => {
          sound.push(wav);
          keepSoFar();
        },
        onLevel: (level) => {
          meter.level = level;
          listeners.forEach((fn) => fn());
          if (silence.next(level, performance.now())) end(true);
        },
        onAvailable: (available) => {
          if (!available) end(true);
        },
      });
      microphone.handsFree = false;
      const longest = window.setTimeout(() => end(true), MAX_RECORDING_MS);
      mic.current = { end };
      document.addEventListener('visibilitychange', handleVisibility);
      window.addEventListener('pagehide', keepSoFar);
      // Otherwise the microphone would hear the paper
      voice.pause();
      change(id, note, here.id);
      setRecording({ id, meter, since: Date.now() });
      microphone.start().then(
        () => {
          if (mic.current?.end === end) microphone.startTalking();
          else microphone.stop();
        },
        (err) => {
          end(false);
          setNotice(describeMicFailure(err));
        }
      );
    },
    [change, hear]
  );
  const stopSpeaking = useCallback(() => mic.current?.end(true), []);
  const cancelSpeaking = useCallback(() => mic.current?.end(false), []);
  // Another paper, or none: what was said so far is kept
  useEffect(() => () => mic.current?.end(true), [paperId]);

  const dismissNotice = useCallback(() => setNotice(''), []);
  const dismissNews = useCallback(() => setNews(null), []);
  const saved = notebook.notes;
  const notes = useMemo((): PageNote[] => {
    const shown = saved.filter((n) => !openHere.some((o) => o.id === n.id)).map((n): PageNote => ({ ...n, state: 'saved' }));
    const own = openHere.map(({ id, draft, state, at, problem }): PageNote => {
      const earlier = saved.find((n) => n.id === id);
      const note: PageNote = { createdAt: at, updatedAt: at, ...earlier, ...draft, id, paperId, state, problem };
      // Written before the paper was read again. The library finds its place when it gets there.
      return editionOf(draft) === edition ? note : { ...note, place: undefined };
    });
    return [...shown, ...own];
    // openHere is a new list only when `open` or the paper changed
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edition, open, paperId, saved]);

  return useMemo(
    () => ({ enabled, notes, write, jot, finish, highlight, remove, retry, recording, speak, stopSpeaking, cancelSpeaking, waitingIn, notice, dismissNotice, news, dismissNews }),
    [cancelSpeaking, dismissNews, dismissNotice, enabled, finish, highlight, jot, news, notes, notice, recording, remove, retry, speak, stopSpeaking, waitingIn, write]
  );
}
