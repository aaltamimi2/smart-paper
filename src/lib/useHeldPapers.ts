import { useCallback, useMemo, useRef, useState } from 'react';
import type { PaperAssetRecord, PaperAudioRecord, PaperDocument } from '../types/paper';
import { saveCompiledPaper, savePaperAudioChunk, updatePaperReading } from './paperStore';

/** A downloaded paper that isn't in the library, such as a recommendation that waits for its turn. */
export interface HeldPaper {
  /** Its arXiv or PubMed Central ID, as it was asked for */
  ref: string;
  paper: PaperDocument;
  assets: PaperAssetRecord[];
  /** Passages recorded before the library could take them */
  audio: PaperAudioRecord[];
  /** Set once it was played, and saved with it */
  reading?: Pick<PaperDocument, 'shelf' | 'startedOn' | 'finishedOn'>;
  saving?: Promise<SavedPaper>;
}

interface SavedPaper {
  paper: PaperDocument;
  /** Settles once its pictures have been sent. It never fails: those that are missing are sent or downloaded again later. */
  pictures: Promise<void>;
}

/** Papers that wait without being played. More than this only pile up when recommendations keep changing. */
const MAX_WAITING = 3;
const FIRST_RETRY_MS = 4000;
const MAX_RETRY_MS = 60_000;

const isRefusal = (err: unknown) => [400, 403, 413].includes((err as { status?: number }).status ?? 0);

/** Waits for `ms`, or until the signal is back. */
const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener('online', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener('online', done);
  });

/** Papers that are downloaded ahead of their turn. They join the library when they are played or asked for. */
export function useHeldPapers(onRefused: () => void) {
  const [held, setHeld] = useState<HeldPaper[]>([]);
  const latest = useRef(held);
  const refused = useRef(onRefused);
  refused.current = onRefused;

  const show = useCallback((next: HeldPaper[]) => {
    latest.current = next;
    setHeld(next);
  }, []);
  /** The list as it is at this moment, also between two renders */
  const now = useCallback(() => latest.current, []);
  const find = useCallback((paperId: string) => latest.current.find((h) => h.paper.id === paperId), []);

  const hold = useCallback(
    (ref: string, paper: PaperDocument, assets: PaperAssetRecord[]): HeldPaper => {
      const entry: HeldPaper = { ref, paper, assets, audio: [] };
      const waiting = latest.current.filter((h) => !h.reading && !h.saving);
      const dropped = waiting.slice(0, Math.max(0, waiting.length + 1 - MAX_WAITING));
      show([...latest.current.filter((h) => h.ref !== ref && !dropped.includes(h)), entry]);
      return entry;
    },
    [show]
  );

  /** Puts a paper in the library, with what was recorded of it. Its pictures can still be on their way then. */
  const save = useCallback(
    (entry: HeldPaper): Promise<SavedPaper> => {
      const send = () =>
        new Promise<SavedPaper>((resolve, reject) => {
          const { reading } = entry;
          const addedAt = Date.now();
          const paper = { ...entry.paper, ...reading, createdAt: addedAt, updatedAt: addedAt };
          const pictures: Promise<void> = saveCompiledPaper(paper, entry.assets, () => {
            show(latest.current.filter((h) => h !== entry));
            for (const record of entry.audio) void savePaperAudioChunk(record).catch(() => {});
            // It ended while it was being saved
            if (entry.reading && entry.reading !== reading) void updatePaperReading(paper.id, entry.reading).catch(() => {});
            resolve({ paper, pictures });
          }).catch((err) => {
            // Once the paper is in the library, only its pictures failed, and this does nothing
            reject(err);
            console.warn('A paper or some of its pictures are not saved yet', err);
          });
        });
      entry.saving ??= send().finally(() => (entry.saving = undefined));
      return entry.saving;
    },
    [show]
  );

  /** It is being played, so it joins the library, however long that takes to get through. */
  const start = useCallback(
    async (paperId: string, today: string): Promise<void> => {
      const entry = find(paperId);
      if (!entry || entry.reading) return;
      entry.reading = { shelf: 'reading', startedOn: today };
      for (let wait = FIRST_RETRY_MS; latest.current.includes(entry); wait = Math.min(MAX_RETRY_MS, wait * 2)) {
        try {
          await save(entry);
        } catch (err) {
          console.error('Saving a paper from the queue failed', err);
          if (isRefusal(err)) {
            refused.current();
            return;
          }
          await pause(wait);
        }
      }
    },
    [find, save]
  );

  const finish = useCallback(
    (paperId: string, today: string): void => {
      const entry = find(paperId);
      if (entry) entry.reading = { shelf: 'read', startedOn: entry.reading?.startedOn ?? today, finishedOn: today };
    },
    [find]
  );

  const drop = useCallback(
    (ref: string): void => {
      if (latest.current.some((h) => h.ref === ref && !h.reading)) show(latest.current.filter((h) => h.ref !== ref || h.reading));
    },
    [show]
  );
  const clear = useCallback(() => show([]), [show]);

  return useMemo(() => ({ held, now, find, hold, save, start, finish, drop, clear }), [clear, drop, find, finish, held, hold, now, save, start]);
}
