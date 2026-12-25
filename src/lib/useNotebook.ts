import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Exchange, LabState, NotePlace, PaperNote } from '../types/paper';
import type { PaperCall } from '../types/call';
import { deleteCall, exchangesOf, keepCall, withHeldCalls, withoutExchange } from './call/callStore';
import { editionOf } from './again/version';
import { apiJson, reloadLibrary } from './paperStore';

export type NotebookStatus = 'loading' | 'ready' | 'error';

/** What a reader writes. With an `id` it changes an earlier note. */
export interface NoteDraft extends Pick<PaperNote, 'via' | 'by' | 'lab' | 'labName' | 'replyTo' | 'said' | 'callId' | 'forAgents' | 'sources' | 'wasIn'> {
  id?: string;
  quote: string;
  note: string;
  place?: NotePlace;
  /** The edition of the paper's text that `place` is in, when it isn't the open one */
  edition?: number;
}

/** The highlights, notes and questions of one paper. */
export interface PaperNotebook {
  paperId: string;
  /** False where nothing can be saved: signed out, in a preview, or before the paper is in the library */
  enabled: boolean;
  status: NotebookStatus;
  notes: PaperNote[];
  /** Typed questions */
  exchanges: Exchange[];
  /** Typed questions and what was said in calls, as one conversation */
  conversation: Exchange[];
  /** Voice calls about the paper, the one going on included */
  calls: PaperCall[];
  /** How far the AI labs that read along are */
  labs: LabState[];
  retry: () => void;
  /** Fetches what the AI labs have done meanwhile for another device */
  refreshLabs: () => Promise<void>;
  /** What an AI lab wrote just now. The server has saved it already. */
  addLabTurn: (paperId: string, turn: LabTurn) => void;
  /** Shows the note at once. Rejects, and takes it back, when it can't be saved. */
  save: (draft: NoteDraft) => Promise<void>;
  /** Takes the answers to the note along */
  remove: (note: PaperNote) => Promise<void>;
  /** An answer that has arrived. The server has saved it already. */
  addExchange: (exchange: Exchange) => void;
  /** A note that the server has saved already */
  addNote: (note: PaperNote) => void;
  removeExchange: (exchange: Exchange) => Promise<void>;
  /** Shows a call as it now is. The call saves itself. */
  putCall: (call: PaperCall) => void;
  removeCall: (call: PaperCall) => Promise<void>;
}

export interface LabTurn {
  notes: PaperNote[];
  state: LabState;
}

interface SavedNotebook {
  /** The edition of the paper's text that all places are in. Missing in the first. */
  edition?: number;
  notes: PaperNote[];
  exchanges: Exchange[];
  calls?: PaperCall[];
  labs?: LabState[];
}

const pathOf = (paperId: string) => `/api/papers/${encodeURIComponent(paperId)}`;

const loadNotebook = (paperId: string) => apiJson<SavedNotebook>(`${pathOf(paperId)}/notebook`);

export const deleteExchange = (id: string) => apiJson(`/api/exchanges/${encodeURIComponent(id)}`, { method: 'DELETE' });

/** `paperId` is the open paper and `edition` that of its text. `enabled` is whether the library has it. */
export function useNotebook(paperId: string, edition: number, enabled: boolean): PaperNotebook {
  const [status, setStatus] = useState<NotebookStatus>('loading');
  const [notes, setNotes] = useState<PaperNote[]>([]);
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [calls, setCalls] = useState<PaperCall[]>([]);
  const [labs, setLabs] = useState<LabState[]>([]);
  const [attempt, setAttempt] = useState(0);
  const current = useRef(paperId);
  current.current = paperId;

  // Cleared before anything is shown or started with the lists of the paper that was open before
  const text = `${paperId} ${edition}`;
  const [listsOf, setListsOf] = useState(text);
  if (listsOf !== text) {
    setListsOf(text);
    setStatus('loading');
    setNotes([]);
    setExchanges([]);
    setCalls([]);
    setLabs([]);
  }

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setStatus('loading');
    loadNotebook(paperId).then(
      (saved) => {
        if (!active) return;
        // They stand in a new text, which is opened as soon as it is here
        if (editionOf(saved) !== edition) return reloadLibrary();
        setNotes(saved.notes);
        setExchanges(saved.exchanges);
        setCalls(withHeldCalls(paperId, saved.calls ?? [], edition));
        setLabs(saved.labs ?? []);
        setStatus('ready');
      },
      (err) => {
        console.warn('Notes could not be loaded', err);
        if (active) setStatus('error');
      }
    );
    return () => {
      active = false;
    };
  }, [attempt, edition, enabled, paperId]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const addNotes = useCallback(
    (written: PaperNote[]) => setNotes((list) => [...list, ...written.filter((n) => !list.some((other) => other.id === n.id))]),
    []
  );
  const addLabTurn = useCallback(
    (ofPaper: string, { notes: written, state }: LabTurn) => {
      if (ofPaper !== current.current) return;
      addNotes(written);
      setLabs((list) => [...list.filter((l) => l.lab !== state.lab), state]);
    },
    [addNotes]
  );
  const refreshLabs = useCallback(async () => {
    const saved = await loadNotebook(paperId);
    if (current.current !== paperId || editionOf(saved) !== edition) return;
    addNotes(saved.notes.filter((n) => n.lab));
    setLabs(saved.labs ?? []);
  }, [addNotes, edition, paperId]);

  /** Changes the shown list only while the same paper is open */
  const change = useCallback(
    (fn: (list: PaperNote[]) => PaperNote[]) => {
      if (current.current === paperId) setNotes(fn);
    },
    [paperId]
  );

  const save = useCallback(
    async ({ id = crypto.randomUUID(), quote, note, place, via, by, lab, labName, replyTo, said, callId, forAgents, sources, wasIn, edition: measuredIn = edition }: NoteDraft) => {
      let before: PaperNote | undefined;
      change((list) => {
        before = list.find((n) => n.id === id);
        // The library's clock says when it was changed. Until then the AI labs don't take it for something new.
        const next: PaperNote = { createdAt: Date.now(), updatedAt: 0, via, by, lab, labName, replyTo, said, callId, forAgents, sources, wasIn, ...before, id, paperId, quote, note, place: measuredIn === edition ? place : undefined };
        return before ? list.map((n) => (n.id === id ? next : n)) : [...list, next];
      });
      try {
        const saved = await apiJson<{ note: PaperNote }>(`${pathOf(paperId)}/notes/${id}`, { method: 'PUT', body: JSON.stringify({ quote, note, place, via, by, lab, labName, replyTo, said, callId, forAgents, sources, wasIn, edition: measuredIn }) });
        const { createdAt, updatedAt, place: placed, wasIn: lostIn } = saved.note;
        // Written in the old text, and the library found its place in this one
        const moved = measuredIn === edition ? {} : { place: placed, wasIn: lostIn };
        change((list) => list.map((n) => (n.id === id ? { ...n, createdAt, updatedAt, ...moved } : n)));
      } catch (err) {
        change((list) => list.flatMap((n) => (n.id === id ? (before ?? []) : n)));
        throw err;
      }
    },
    [change, edition, paperId]
  );

  const remove = useCallback(
    async (note: PaperNote) => {
      let gone: PaperNote[] = [];
      change((list) => {
        gone = list.filter((n) => n.id === note.id || n.replyTo === note.id);
        return list.filter((n) => !gone.includes(n));
      });
      try {
        await apiJson(`${pathOf(paperId)}/notes/${encodeURIComponent(note.id)}`, { method: 'DELETE' });
      } catch (err) {
        change((list) => [...list, ...gone]);
        throw err;
      }
    },
    [change, paperId]
  );

  const addExchange = useCallback(
    (exchange: Exchange) => {
      if (exchange.paperId === current.current) setExchanges((list) => [...list, exchange]);
    },
    []
  );
  const addNote = useCallback(
    (note: PaperNote) => {
      if (note.paperId === current.current) addNotes([note]);
    },
    [addNotes]
  );
  const removeExchange = useCallback(async (exchange: Exchange) => {
    if (exchange.callId) {
      setCalls((list) =>
        list.map((call) => {
          if (call.id !== exchange.callId) return call;
          const left = withoutExchange(call, exchange.id);
          keepCall(left);
          return left;
        })
      );
      return;
    }
    await deleteExchange(exchange.id);
    setExchanges((list) => list.filter((e) => e.id !== exchange.id));
  }, []);

  const putCall = useCallback((call: PaperCall) => {
    if (call.paperId !== current.current) return;
    setCalls((list) => (list.some((c) => c.id === call.id) ? list.map((c) => (c.id === call.id ? call : c)) : [...list, call]));
  }, []);
  const removeCall = useCallback(async (call: PaperCall) => {
    await deleteCall(call);
    setCalls((list) => list.filter((c) => c.id !== call.id));
  }, []);

  const conversation = useMemo(
    () => [...exchanges, ...calls.flatMap(exchangesOf)].sort((a, b) => a.createdAt - b.createdAt),
    [calls, exchanges]
  );

  return useMemo(
    () => ({ paperId, enabled, status, notes, exchanges, conversation, calls, labs, retry, refreshLabs, addLabTurn, save, remove, addExchange, addNote, removeExchange, putCall, removeCall }),
    [addExchange, addLabTurn, addNote, calls, conversation, enabled, exchanges, labs, notes, paperId, putCall, refreshLabs, remove, removeCall, removeExchange, retry, save, status]
  );
}
