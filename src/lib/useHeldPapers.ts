import { useCallback, useMemo, useRef, useState } from 'react';
import type { PaperAssetRecord, PaperAudioRecord, PaperDocument, ReadingPatch } from '../types/paper';
import { isRefusal, MAX_RETRY_MS, saveCompiledPaper, savePaperAudioChunk, updatePaperReading } from './paperStore';
import { forgetUnfinished } from './unfinishedPapers';
import { withPatch } from './unsent';

/** A paper that isn't in the library: a recommendation that waits for its turn, or a new one whose pictures are still being cut. */
export interface HeldPaper {
  /** Its arXiv or PubMed Central ID, as it was asked for */
  ref: string;
  paper: PaperDocument;
  assets: PaperAssetRecord[];
  /** Passages recorded before the library could take them */
  audio: PaperAudioRecord[];
  /** Set once it was played, and saved with it */
  reading?: ReadingPatch;
  saving?: Promise<SavedPaper>;
  /** It is on its way into the library, however long that takes */
  isJoining?: boolean;
  /** Its pictures while they are being cut. The paper is saved once and whole, so its saving waits for them. */
  cutting?: Promise<PaperAssetRecord[]>;
  /** Ends the cutting */
  stop?: () => void;
  /** Told of the first failure to save it, and of one that is final */
  onFailure?: (err: unknown, isInLibrary: boolean) => void;
}

interface SavedPaper {
  paper: PaperDocument;
  /** Settles once its pictures have been sent. It never fails: those that are missing are sent or downloaded again later. */
  pictures: Promise<void>;
}

/** Papers that wait without being played. More than this only pile up when recommendations keep changing. */
const MAX_WAITING = 3;
const FIRST_RETRY_MS = 4000;

/** Waits for `ms`, or until the signal is back. */
export const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener('online', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    window.addEventListener('online', done);
  });

/** Papers that are not in the library. Those downloaded ahead of their turn join it when they are played or asked for. */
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
      const waiting = latest.current.filter((h) => !h.reading && !h.saving && !h.isJoining);
      const dropped = waiting.slice(0, Math.max(0, waiting.length + 1 - MAX_WAITING));
      show([...latest.current.filter((h) => h.ref !== ref && !dropped.includes(h)), entry]);
      return entry;
    },
    [show]
  );

  /** Puts a paper in the library, with what was recorded of it. Its pictures can still be on their way then. */
  const save = useCallback(
    (entry: HeldPaper): Promise<SavedPaper> => {
      const send = async () => {
        if (entry.cutting) {
          entry.assets = await entry.cutting.catch((err) => {
            console.error('The pictures of a paper could not be cut', err);
            return [];
          });
          entry.cutting = undefined;
          if (!latest.current.includes(entry)) throw new Error('This paper is not wanted any more.');
        }
        let isInLibrary = false;
        return new Promise<SavedPaper>((resolve, reject) => {
          const { reading } = entry;
          const addedAt = Date.now();
          const paper = { ...withPatch(entry.paper, reading), createdAt: addedAt, updatedAt: addedAt };
          const pictures: Promise<void> = saveCompiledPaper(paper, entry.assets, () => {
            isInLibrary = true;
            show(latest.current.filter((h) => h !== entry));
            for (const record of entry.audio) void savePaperAudioChunk(record).catch(() => {});
            // It ended while it was being saved
            if (entry.reading && entry.reading !== reading) void updatePaperReading(paper.id, entry.reading).catch(() => {});
            resolve({ paper, pictures });
          }).catch((err) => {
            // Once the paper is in the library, only its pictures failed, and this does nothing
            reject(err);
            console.warn('A paper or some of its pictures are not saved yet', err);
            if (isInLibrary) entry.onFailure?.(err, true);
          });
        });
      };
      entry.saving ??= send().finally(() => (entry.saving = undefined));
      return entry.saving;
    },
    [show]
  );

  /** Saves a paper, however long that takes to get through. Answers null when it was refused or deleted. */
  const join = useCallback(
    async (entry: HeldPaper): Promise<SavedPaper | null> => {
      if (entry.isJoining) return null;
      entry.isJoining = true;
      if (!latest.current.includes(entry)) show([...latest.current, entry]);
      for (let wait = FIRST_RETRY_MS; latest.current.includes(entry); wait = Math.min(MAX_RETRY_MS, wait * 2)) {
        try {
          return await save(entry);
        } catch (err) {
          if (!latest.current.includes(entry)) return null;
          console.error('Saving a paper failed', err);
          const isFinal = isRefusal(err);
          if (isFinal || wait === FIRST_RETRY_MS) {
            if (entry.onFailure) entry.onFailure(err, false);
            else if (isFinal) refused.current();
          }
          if (isFinal) {
            // Adding the paper again tries anew
            entry.isJoining = false;
            void forgetUnfinished(entry.paper.id);
            return null;
          }
          await pause(wait);
        }
      }
      return null;
    },
    [save, show]
  );

  /** It is being played, so it joins the library. */
  const start = useCallback(
    async (paperId: string, today: string): Promise<void> => {
      const entry = find(paperId);
      if (!entry || entry.reading) return;
      entry.reading = { shelf: 'reading', startedOn: today };
      await join(entry);
    },
    [find, join]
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
      const isWaiting = (h: HeldPaper) => h.ref === ref && !h.reading && !h.isJoining;
      if (latest.current.some(isWaiting)) show(latest.current.filter((h) => !isWaiting(h)));
    },
    [show]
  );
  /** The paper is not wanted any more. Settles once nothing of it can reach the library. */
  const cancel = useCallback(
    async (paperId: string): Promise<void> => {
      const entry = find(paperId);
      if (!entry) return;
      show(latest.current.filter((h) => h !== entry));
      entry.stop?.();
      // While its pictures are cut nothing has been sent, and nothing will be
      if (!entry.cutting) await entry.saving?.catch(() => {});
    },
    [find, show]
  );
  const clear = useCallback(() => {
    for (const entry of latest.current) entry.stop?.();
    show([]);
  }, [show]);

  return useMemo(() => ({ held, now, find, hold, save, join, start, finish, drop, cancel, clear }), [cancel, clear, drop, find, finish, held, hold, join, now, save, start]);
}
