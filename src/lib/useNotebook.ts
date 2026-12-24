import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Exchange, NotePlace, PaperNote } from '../types/paper';
import type { PaperCall } from '../types/call';
import { deleteCall, exchangesOf, keepCall, withHeldCalls, withoutExchange } from './call/callStore';
import { apiJson } from './paperStore';

export type NotebookStatus = 'loading' | 'ready' | 'error';

/** What a reader writes. With an `id` it changes an earlier note. */
export interface NoteDraft extends Pick<PaperNote, 'via' | 'by' | 'said' | 'callId' | 'sources'> {
  id?: string;
  quote: string;
  note: string;
  place?: NotePlace;
}

/** The highlights, notes and questions of one paper. */
export interface PaperNotebook {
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
  retry: () => void;
  /** Shows the note at once. Rejects, and takes it back, when it can't be saved. */
  save: (draft: NoteDraft) => Promise<void>;
  remove: (note: PaperNote) => Promise<void>;
  /** An answer that has arrived. The server has saved it already. */
  addExchange: (exchange: Exchange) => void;
  removeExchange: (exchange: Exchange) => Promise<void>;
  /** Shows a call as it now is. The call saves itself. */
  putCall: (call: PaperCall) => void;
  removeCall: (call: PaperCall) => Promise<void>;
}

const pathOf = (paperId: string) => `/api/papers/${encodeURIComponent(paperId)}`;

export const deleteExchange = (id: string) => apiJson(`/api/exchanges/${encodeURIComponent(id)}`, { method: 'DELETE' });

/** `paperId` is the open paper. `enabled` is whether the library has it. */
export function useNotebook(paperId: string, enabled: boolean): PaperNotebook {
  const [status, setStatus] = useState<NotebookStatus>('loading');
  const [notes, setNotes] = useState<PaperNote[]>([]);
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [calls, setCalls] = useState<PaperCall[]>([]);
  const [attempt, setAttempt] = useState(0);
  const current = useRef(paperId);
  current.current = paperId;

  useEffect(() => {
    setNotes([]);
    setExchanges([]);
    setCalls([]);
  }, [paperId]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setStatus('loading');
    apiJson<{ notes: PaperNote[]; exchanges: Exchange[]; calls?: PaperCall[] }>(`${pathOf(paperId)}/notebook`).then(
      (saved) => {
        if (!active) return;
        setNotes(saved.notes);
        setExchanges(saved.exchanges);
        setCalls(withHeldCalls(paperId, saved.calls ?? []));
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
  }, [attempt, enabled, paperId]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  /** Changes the shown list only while the same paper is open */
  const change = useCallback(
    (fn: (list: PaperNote[]) => PaperNote[]) => {
      if (current.current === paperId) setNotes(fn);
    },
    [paperId]
  );

  const save = useCallback(
    async ({ id = crypto.randomUUID(), quote, note, place, via, by, said, callId, sources }: NoteDraft) => {
      let before: PaperNote | undefined;
      const now = Date.now();
      change((list) => {
        before = list.find((n) => n.id === id);
        const next: PaperNote = { createdAt: now, via, by, said, callId, sources, ...before, id, paperId, quote, note, place, updatedAt: now };
        return before ? list.map((n) => (n.id === id ? next : n)) : [...list, next];
      });
      try {
        await apiJson(`${pathOf(paperId)}/notes/${id}`, { method: 'PUT', body: JSON.stringify({ quote, note, place, via, by, said, callId, sources }) });
      } catch (err) {
        change((list) => list.flatMap((n) => (n.id === id ? (before ?? []) : n)));
        throw err;
      }
    },
    [change, paperId]
  );

  const remove = useCallback(
    async (note: PaperNote) => {
      change((list) => list.filter((n) => n.id !== note.id));
      try {
        await apiJson(`${pathOf(paperId)}/notes/${encodeURIComponent(note.id)}`, { method: 'DELETE' });
      } catch (err) {
        change((list) => [...list, note]);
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
    () => ({ enabled, status, notes, exchanges, conversation, calls, retry, save, remove, addExchange, removeExchange, putCall, removeCall }),
    [addExchange, calls, conversation, enabled, exchanges, notes, putCall, remove, removeCall, removeExchange, retry, save, status]
  );
}
