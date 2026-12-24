import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDocs,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { doc as plainDoc, getDoc as getPlainDoc, setDoc as setPlainDoc } from 'firebase/firestore/lite';
import { db, handleFirestoreError, OperationType, plainDb } from './firebase';
import { allKeys, pictureId } from './pictureKeys';
import { ALLOWANCE_MESSAGE, forgetPictures, savePictures } from './pictures';
import type { ReadingPositions } from './positions';
import type {
  PaperAssetRecord,
  PaperAudioRecord,
  PaperDocument,
  ReadingPatch,
} from '../types/paper';

const PAPERS_COL = 'papers';
const ASSETS_COL = 'paper_assets';
const AUDIO_COL = 'paper_audio';
const GOALS_COL = 'reading_goals';
const QUEUES_COL = 'queues';
const TOPICS_COL = 'followed_topics';
const PROGRESS_COL = 'reading_progress';

// Light browser IndexedDB cache for instant offline/mobile audio replay
const IDB_NAME = 'smart_paper_audio_cache_v1';
const IDB_STORE = 'audio_chunks';

function openAudioIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(IDB_STORE)) {
          database.createObjectStore(IDB_STORE, { keyPath: 'cacheKey' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getCachedAudioLocal(cacheKey: string): Promise<PaperAudioRecord | null> {
  const idb = await openAudioIdb();
  if (!idb) return null;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(cacheKey);
      req.onsuccess = () => resolve(req.result?.record || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function setCachedAudioLocal(cacheKey: string, record: PaperAudioRecord): Promise<void> {
  const idb = await openAudioIdb();
  if (!idb) return;
  return new Promise((resolve) => {
    try {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ cacheKey, record, savedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** `db` shows what this device has when it gets no answer, so the reason has to be asked for. */
async function checkDatabase(ownerId: string, onError?: (message: string) => void): Promise<void> {
  try {
    await getPlainDoc(plainDoc(plainDb, PROGRESS_COL, ownerId));
  } catch (err) {
    if ((err as { code?: string }).code === 'resource-exhausted') onError?.(ALLOWANCE_MESSAGE);
  }
}

export function subscribeUserPapers(
  ownerId: string,
  onChange: (papers: PaperDocument[]) => void,
  onError?: (message: string) => void
): Unsubscribe {
  const q = query(collection(db, PAPERS_COL), where('ownerId', '==', ownerId));
  return onSnapshot(
    q,
    (snap) => {
      const items: PaperDocument[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data() as Omit<PaperDocument, 'id'>;
        items.push({ ...data, id: docSnap.id });
      });
      onChange(items);
      if (snap.metadata.fromCache) void checkDatabase(ownerId, onError);
    },
    (err) => {
      if (onError) {
        onError(err.message);
      }
      try {
        handleFirestoreError(err, OperationType.LIST, PAPERS_COL);
      } catch {
        // Logged via structured FirestoreErrorInfo
      }
    }
  );
}

/** Firestore refuses `undefined` anywhere in a document. */
function withoutUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutUndefined) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, withoutUndefined(v)])
    ) as T;
  }
  return value;
}

/** Firestore's limit for one document is 1 MiB; this leaves room for its own bookkeeping. */
const MAX_PAPER_BYTES = 900_000;

export async function saveCompiledPaper(
  paper: PaperDocument,
  assets: PaperAssetRecord[]
): Promise<void> {
  const paperPath = `${PAPERS_COL}/${paper.id}`;
  const { isSample: _skip, id: _id, ...docBody } = withoutUndefined(paper);
  const tooLarge = () => new Blob([JSON.stringify(docBody)]).size > MAX_PAPER_BYTES;
  // The captions are also on the figures themselves, so these copies go first
  if (tooLarge()) docBody.segments = docBody.segments.map(({ referencedFigureCaption: _copy, ...s }) => s);
  if (tooLarge()) delete docBody.unread;
  try {
    await setPlainDoc(plainDoc(plainDb, PAPERS_COL, paper.id), docBody);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, paperPath);
  }
  await savePictures(assets);
}

const audioId = (paperId: string, segmentId: string, voiceId: string, modelId: string) =>
  `${paperId}__${segmentId}__${voiceId}__${modelId}`.replace(/[^a-zA-Z0-9_-]/g, '_');

/** One passage's audio that was made on any of the reader's devices, or null. */
export async function loadPaperAudio(
  paperId: string,
  segmentId: string,
  voiceId: string,
  modelId: string
): Promise<PaperAudioRecord | null> {
  try {
    const found = await getPlainDoc(
      plainDoc(plainDb, AUDIO_COL, audioId(paperId, segmentId, voiceId, modelId))
    );
    return found.exists() ? (found.data() as PaperAudioRecord) : null;
  } catch {
    // The rules also refuse audio that does not exist. In every case, it can be made again.
    return null;
  }
}

export async function savePaperAudioChunk(record: PaperAudioRecord): Promise<void> {
  const safeId = audioId(record.paperId, record.segmentId, record.voiceId, record.modelId);
  const path = `${AUDIO_COL}/${safeId}`;
  // Stay safely beneath Firestore's 1 MiB document size cap
  if (record.audioBase64.length > 760_000) {
    await setCachedAudioLocal(safeId, record);
    return;
  }
  const { id: _id, ...payload } = withoutUndefined(record);
  try {
    await setDoc(doc(db, AUDIO_COL, safeId), payload);
    await setCachedAudioLocal(safeId, record);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeProgress(
  ownerId: string,
  onChange: (positions: ReadingPositions) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, PROGRESS_COL, ownerId),
    (snap) => onChange(snap.data()?.papers ?? {}),
    (err) => console.error('Reading positions could not be loaded', err)
  );
}

export async function saveProgress(
  ownerId: string,
  paperId: string,
  index: number,
  at: number
): Promise<void> {
  try {
    await setDoc(
      doc(db, PROGRESS_COL, ownerId),
      { ownerId, papers: { [paperId]: { index, at } }, updatedAt: at },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${PROGRESS_COL}/${ownerId}`);
  }
}

/** Changes a paper's shelf, rating, dates or tags. */
export async function updatePaperReading(paperId: string, patch: ReadingPatch): Promise<void> {
  const fields = Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [key, value === null ? deleteField() : value])
  );
  try {
    await updateDoc(doc(db, PAPERS_COL, paperId), fields);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${PAPERS_COL}/${paperId}`);
  }
}

/** The number of papers the reader aims for, by year. */
export function subscribeReadingGoals(
  ownerId: string,
  onChange: (goals: Record<number, number>) => void
): Unsubscribe {
  const q = query(collection(db, GOALS_COL), where('ownerId', '==', ownerId));
  return onSnapshot(
    q,
    (snap) => onChange(Object.fromEntries(snap.docs.map((d) => [d.data().year, d.data().target]))),
    (err) => console.error('Reading goals could not be loaded', err)
  );
}

export async function saveReadingGoal(ownerId: string, year: number, target: number): Promise<void> {
  const goalId = `${ownerId}_${year}`;
  try {
    await setDoc(doc(db, GOALS_COL, goalId), { ownerId, year, target, updatedAt: Date.now() });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${GOALS_COL}/${goalId}`);
  }
}

/** The papers waiting to be played, in order. Each reader has one queue. */
export function subscribeQueue(
  ownerId: string,
  onChange: (paperIds: string[]) => void,
  onError: () => void
): Unsubscribe {
  return onSnapshot(
    doc(db, QUEUES_COL, ownerId),
    (snap) => onChange(snap.data()?.paperIds ?? []),
    (err) => {
      console.error('The queue could not be loaded', err);
      onError();
    }
  );
}

export async function saveQueue(ownerId: string, paperIds: string[]): Promise<void> {
  try {
    await setDoc(doc(db, QUEUES_COL, ownerId), { ownerId, paperIds, updatedAt: Date.now() });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${QUEUES_COL}/${ownerId}`);
  }
}

/** The topics on the home page's Following tab. `null` means none were ever saved. */
export function subscribeTopics(
  ownerId: string,
  onChange: (topics: string[] | null) => void,
  onError: () => void
): Unsubscribe {
  return onSnapshot(
    doc(db, TOPICS_COL, ownerId),
    (snap) => onChange(snap.data()?.topics ?? null),
    (err) => {
      console.error('Followed topics could not be loaded', err);
      onError();
    }
  );
}

export async function saveTopics(ownerId: string, topics: string[]): Promise<void> {
  try {
    await setDoc(doc(db, TOPICS_COL, ownerId), { ownerId, topics, updatedAt: Date.now() });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${TOPICS_COL}/${ownerId}`);
  }
}

export async function deletePaperCascade(ownerId: string, paper: PaperDocument): Promise<void> {
  const paperId = paper.id;
  try {
    // By name, because finding them would read every picture. The rules refuse to delete one that
    // does not exist, which does no harm here.
    await Promise.all(
      allKeys(paper).map((key) =>
        deleteDoc(doc(db, ASSETS_COL, pictureId(paperId, key))).catch(() => {})
      )
    );
    forgetPictures(paperId);

    const audioSnap = await getDocs(
      query(
        collection(db, AUDIO_COL),
        where('ownerId', '==', ownerId),
        where('paperId', '==', paperId)
      )
    );
    await Promise.all(audioSnap.docs.map((d) => deleteDoc(d.ref)));

    await deleteDoc(doc(db, PAPERS_COL, paperId));
    await setDoc(
      doc(db, PROGRESS_COL, ownerId),
      { ownerId, papers: { [paperId]: deleteField() }, updatedAt: Date.now() },
      { merge: true }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${PAPERS_COL}/${paperId}`);
  }
}
