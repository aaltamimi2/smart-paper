import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Exchange, NotePlace, PaperNote } from '../types/paper';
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
  exchanges: Exchange[];
  retry: () => void;
  /** Shows the note at once. Rejects, and takes it back, when it can't be saved. */
  save: (draft: NoteDraft) => Promise<void>;
  remove: (note: PaperNote) => Promise<void>;
  /** An answer that has arrived. The server has saved it already. */
  addExchange: (exchange: Exchange) => void;
  removeExchange: (exchange: Exchange) => Promise<void>;
}

const pathOf = (paperId: string) => `/api/papers/${encodeURIComponent(paperId)}`;

export const deleteExchange = (id: string) => apiJson(`/api/exchanges/${encodeURIComponent(id)}`, { method: 'DELETE' });

/** `paperId` is the open paper. `enabled` is whether the library has it. */
export function useNotebook(paperId: string, enabled: boolean): PaperNotebook {
  const [status, setStatus] = useState<NotebookStatus>('loading');
  const [notes, setNotes] = useState<PaperNote[]>([]);
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [attempt, setAttempt] = useState(0);
  const current = useRef(paperId);
  current.current = paperId;

  useEffect(() => {
    setNotes([]);
    setExchanges([]);
  }, [paperId]);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setStatus('loading');
    apiJson<{ notes: PaperNote[]; exchanges: Exchange[] }>(`${pathOf(paperId)}/notebook`).then(
      (saved) => {
        if (!active) return;
        setNotes(saved.notes);
        setExchanges(saved.exchanges);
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
    await deleteExchange(exchange.id);
    setExchanges((list) => list.filter((e) => e.id !== exchange.id));
  }, []);

  return useMemo(
    () => ({ enabled, status, notes, exchanges, retry, save, remove, addExchange, removeExchange }),
    [addExchange, enabled, exchanges, notes, remove, removeExchange, retry, save, status]
  );
}
