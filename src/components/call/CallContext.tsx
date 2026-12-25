import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Exchange, PaperDocument } from '../../types/paper';
import type { PaperCall } from '../../types/call';
import { loadNotebook, type PaperNotebook } from '../../lib/useNotebook';
import type { PaperPictures } from '../../lib/usePaperPictures';
import type { FilmGuide } from '../../lib/film/FilmGuide';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { editionOf } from '../../lib/again/version';
import { recordOf } from '../../lib/call/CallRecord';
import { CallSession, type CallPaper, type CallSnapshot, type NoteToSave } from '../../lib/call/CallSession';
import { STILL_ADDED } from '../../lib/unfinishedPapers';
import { keepCall, sendHeldCalls } from '../../lib/call/callStore';
import { pictureForModel } from '../../lib/call/picture';
import { notesText } from '../../lib/call/prompts';
import type { CallVoice } from '../../lib/call/voice';
import { sendingOf } from '../../lib/agentNotes';

export interface CallValue {
  /** Whether a call is going on, or being set up */
  active: boolean;
  session: CallSession | null;
  /** Why the last call could not start */
  problem: string | null;
  dismissProblem: () => void;
  /** Starts a call, or hangs up. Use it in a tap. */
  toggle: () => void;
  /** The background result that is open, or 'all' for everything in the calls about this paper */
  shown: string | null;
  /** Does failed background work of this or an earlier call again */
  retryWork: (findingId: string) => void;
  /** Deletes something said in a call, with the answer to it, or a background result */
  removeExchange: (exchange: Exchange) => void;
  show: (what: string | null) => void;
}

const CallContext = createContext<CallValue>({
  active: false,
  session: null,
  problem: null,
  dismissProblem: () => {},
  toggle: () => {},
  shown: null,
  retryWork: () => {},
  removeExchange: () => {},
  show: () => {},
});
export const CallProvider = CallContext.Provider;
export const useCall = () => useContext(CallContext);

const noSubscription = () => () => {};

/** What the call is doing. Changes many times a second, so use it only where it shows. */
export function useCallState(session: CallSession | null): CallSnapshot | null {
  return useSyncExternalStore(session?.subscribe ?? noSubscription, () => session?.getSnapshot() ?? null);
}

interface CallHostOptions {
  paper: PaperDocument | null;
  player: PaperPlayer | null;
  /** The explainer film, while it is on the screen instead of the paper */
  film: FilmGuide | null;
  notebook: PaperNotebook;
  papers: PaperDocument[];
  pictures: PaperPictures;
  /** The reader's keys, as request headers */
  headers: Record<string, string>;
  voice: CallVoice;
  /** Whether there is a key for the language model */
  isReady: boolean;
  /** Writes into the margin of the paper. Resolves to the note's id. */
  saveNote: (note: NoteToSave, callId: string) => Promise<string | null>;
}

/** Runs calls above every screen, so that one goes on while the reader looks elsewhere in the app. */
export function useCallHost(options: CallHostOptions): CallValue {
  const latest = useRef(options);
  latest.current = options;
  const { paper, film, notebook } = options;
  const player = film ?? options.player;
  const [session, setSession] = useState<CallSession | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [shown, show] = useState<string | null>(null);

  const openPaper = useCallback((of: PaperDocument, with_: PaperPlayer | FilmGuide): CallPaper => {
    const isSaved = () => latest.current.notebook.enabled && !of.isSample;
    return {
      paper: of,
      player: with_,
      film: 'describe' in with_ ? with_ : undefined,
      earlier: () => (latest.current.paper?.id === of.id ? latest.current.notebook.calls : []),
      notes: () => (latest.current.paper?.id === of.id ? notesText(latest.current.notebook.notes) : ''),
      // Once another paper is open, its notebook is the one at hand
      saveNote: async (note, callId) =>
        isSaved() && latest.current.paper?.id === of.id ? latest.current.saveNote(note, callId) : null,
      whereIs: async (noteId) => (await sendingOf(of.id, noteId)).text,
      picture: async (key) => {
        const url = latest.current.pictures.pictures[key]?.dataUrl;
        return url ? pictureForModel(url) : null;
      },
      record: recordContext(latest, isSaved()),
    };
  }, []);

  const toggle = useCallback(() => {
    if (session) {
      session.end();
      setSession(null);
      return;
    }
    const now = latest.current;
    const speaker = now.film ?? now.player;
    if (!now.paper || !speaker) return;
    if (!now.isReady) {
      setProblem('Calls need an OpenRouter key. You can add one in Settings.');
      return;
    }
    // What is said is kept with the paper in the library
    if (!now.paper.isSample && !now.papers.some((p) => p.id === now.paper?.id)) {
      setProblem(STILL_ADDED);
      return;
    }
    setProblem(null);
    const next = new CallSession(openPaper(now.paper, speaker));
    next.speaksWith = () => latest.current.voice;
    setSession(next);
    next.start().catch((err: Error) => {
      setProblem(err.message);
      setSession((s) => (s === next ? null : s));
    });
  }, [openPaper, session]);

  // The call goes along when the queue goes on to the next paper, and between a paper and its film
  const talkingAbout = useRef<{ player: PaperPlayer | FilmGuide | null; paperId?: string }>({ player: null });
  useEffect(() => {
    const before = talkingAbout.current;
    if (session && (!paper || !player || before.player === player)) return;
    talkingAbout.current = { player, paperId: paper?.id };
    if (!session || !paper || !player) return;
    if (before.paperId === paper.id) session.follow(openPaper(paper, player));
    else session.moveTo(openPaper(paper, player));
  }, [openPaper, paper, player, session]);

  // Closing the paper hangs up
  const isOpen = Boolean(paper);
  useEffect(() => {
    if (isOpen || !session) return;
    session.end();
    setSession(null);
  }, [isOpen, session]);
  const running = useRef(session);
  running.current = session;
  useEffect(() => () => running.current?.end(), []);

  useEffect(() => {
    if (!notebook.enabled) return;
    sendHeldCalls();
    window.addEventListener('online', sendHeldCalls);
    return () => window.removeEventListener('online', sendHeldCalls);
  }, [notebook.enabled]);

  // Background work that an earlier visit did not finish
  const looked = useRef('');
  useEffect(() => {
    if (!paper || notebook.status !== 'ready' || looked.current === paper.id || !options.isReady) return;
    looked.current = paper.id;
    for (const call of notebook.calls) {
      if (call.findings.some((f) => f.status === 'working')) {
        recordOf(call, { paper, ...recordContext(latest, true) }).resumeWork();
      }
    }
  }, [notebook.calls, notebook.status, options.isReady, paper]);

  /** The record of the shown call that has this in it */
  const recordWith = useCallback((has: (call: PaperCall) => boolean) => {
    const { paper: about, notebook: book } = latest.current;
    const call = book.calls.find(has);
    return call && about ? recordOf(call, { paper: about, ...recordContext(latest, book.enabled) }) : undefined;
  }, []);
  const retryWork = useCallback((id: string) => recordWith((c) => c.findings.some((f) => f.id === id))?.retry(id), [recordWith]);
  const removeExchange = useCallback(({ id, callId }: Exchange) => recordWith((c) => c.id === callId)?.removeExchange(id), [recordWith]);

  return useMemo(
    () => ({ active: session !== null, session, problem, dismissProblem: () => setProblem(null), toggle, shown, show, retryWork, removeExchange }),
    [problem, removeExchange, retryWork, session, shown, toggle]
  );
}

function recordContext(latest: { current: CallHostOptions }, isSaved: boolean): CallPaper['record'] {
  return {
    library: () => latest.current.papers,
    headers: () => latest.current.headers,
    load: async (call) => {
      const saved = await loadNotebook(call.paperId);
      const now = editionOf(saved) === editionOf(call) ? saved.calls?.find((c) => c.id === call.id) : undefined;
      if (now && now.updatedAt > call.updatedAt) latest.current.notebook.putCall(now);
      return now;
    },
    onChange: (call: PaperCall) => {
      if (isSaved) keepCall(call);
      latest.current.notebook.putCall(call);
    },
  };
}
