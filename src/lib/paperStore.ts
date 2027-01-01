// The library as the app sees it: papers, pictures, sound, spots and shelves, saved and loaded through `/api/*`.

import type {
  PaperAssetRecord,
  PaperAudioRecord,
  PaperDocument,
  ReadingPatch,
  ReadingPosition,
  TableText,
} from '../types/paper';
import type { NextEdition } from './again/edition';
import { editionOf } from './again/version';
import { forgetPdfs } from './sheets/keptPdfs';
import { forgetPaperTexts, keepPaperTexts, keptPaperTexts, textOf, type PaperSummary, type PaperText } from './paperTexts';
import { deviceStore } from './deviceStore';
import type { FollowedSources } from './feed/following';
import { figuresFirst } from './pictureKeys';
import { MAX_QUEUE } from './queue';
import { devicePosition, forgetOnDevice, keepOnDevice, markSent, readPosition, withLatestPosition } from './position';
import { lastOpened } from './shelves';
import { mergeQueues, keepUnsent, undoOf, unsentOf, withPatch } from './unsent';
import { forgetUnfinished } from './unfinishedPapers';
import { forgetHeldPictures, heldPictures, holdPictures, releasePicture } from './unsavedPictures';

export type Unsubscribe = () => void;

/** Recordings that this device has heard, so that they play at once and without a signal */
const audioCache = deviceStore('smart_paper_audio_cache_v1', 'audio_chunks', { keyPath: 'cacheKey' });
/** The passages of about ten papers. The library has them too, so what is dropped here is only downloaded again. */
const MAX_KEPT_PASSAGES = 1000;

/** Recordings that the device has not kept, or not yet. Nothing else may have their sound, so they stay in memory. */
const unkeptAudio = new Map<string, PaperAudioRecord>();

export async function getCachedAudioLocal(cacheKey: string): Promise<PaperAudioRecord | null> {
  const unkept = unkeptAudio.get(cacheKey);
  if (unkept) return unkept;
  const found = await audioCache.run<{ record: PaperAudioRecord } | undefined>('readonly', (s) => [s.get(cacheKey)]);
  return found?.[0]?.record ?? null;
}

export async function setCachedAudioLocal(cacheKey: string, record: PaperAudioRecord): Promise<void> {
  unkeptAudio.set(cacheKey, record);
  const kept = await audioCache.run<unknown>('readwrite', (s) => [s.put({ cacheKey, record })]);
  if (kept && unkeptAudio.get(cacheKey) === record) unkeptAudio.delete(cacheKey);
}

/** Lets go of what a full device could not keep of the papers that were open before this one. */
export function forgetUnkeptAudio(openPaperId?: string): void {
  for (const [key, { paperId }] of unkeptAudio) if (paperId !== openPaperId) unkeptAudio.delete(key);
}

/** Without a paper, forgets the recordings of all papers. */
export async function forgetCachedAudio(paperId?: string): Promise<void> {
  for (const [key, record] of unkeptAudio) if (!paperId || record.paperId === paperId) unkeptAudio.delete(key);
  await audioCache.run<unknown>('readwrite', (s) => [paperId ? s.delete(IDBKeyRange.bound(`${paperId}__`, `${paperId}__\uffff`)) : s.clear()]);
}

/** Drops the recordings of papers that are gone, and, when there are too many, of those opened longest ago */
async function dropOldAudio(papers: PaperDocument[]): Promise<void> {
  const [keys = []] = (await audioCache.run<IDBValidKey[]>('readonly', (s) => [s.getAllKeys()])) ?? [];
  const passages = new Map<string, number>();
  for (const key of keys) {
    const [paperId] = String(key).split('__');
    passages.set(paperId, (passages.get(paperId) ?? 0) + 1);
  }
  const opened = new Map(papers.map((p) => [p.id, lastOpened(p) ?? 0]));
  let kept = keys.length;
  for (const [paperId, count] of [...passages].sort(([a], [b]) => (opened.get(a) ?? -1) - (opened.get(b) ?? -1))) {
    if (opened.has(paperId) && (kept <= MAX_KEPT_PASSAGES || kept === count)) return;
    kept -= count;
    await forgetCachedAudio(paperId);
  }
}

/** With `onProgress`, says so whenever a piece of the answer has arrived. */
export async function apiJson<T>(url: string, init?: RequestInit, onProgress?: () => void): Promise<T> {
  const resp = await fetch(url, {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
    headers: {
      ...(init?.body && typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  }).catch((err: unknown) => {
    // No signal, or a sign-in that has run out. AppBanner finds out which.
    window.dispatchEvent(new Event('smart-paper-request-failed'));
    throw err;
  });
  const text = await (onProgress ? textInPieces(resp, onProgress) : resp.text());
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // Error pages may be HTML. Where all is well, the answer must be there.
      if (resp.ok) throw new Error('The library gave an answer that can’t be read.');
    }
  }
  if (!resp.ok) {
    const message = typeof data.error === 'string' ? data.error : `Request failed (${resp.status}).`;
    throw Object.assign(new Error(message), { status: resp.status });
  }
  return data as T;
}

async function textInPieces(resp: Response, onPiece: () => void): Promise<string> {
  onPiece();
  const reader = resp.body?.getReader();
  if (!reader) return resp.text();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    onPiece();
    text += decoder.decode(value, { stream: true });
  }
}

function dataUrlToBinary(dataUrl: string): { mimeType: string; bytes: Uint8Array<ArrayBuffer> } | null {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  const binary = atob(match[2]);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { mimeType: match[1].toLowerCase(), bytes };
}

function sortPapers(list: PaperDocument[]): PaperDocument[] {
  return [...list].sort(
    (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
  );
}

let cachedPapersOwner: string | null = null;
let cachedPapers: PaperDocument[] = [];
const paperListeners = new Set<(papers: PaperDocument[]) => void>();

let cachedGoalsOwner: string | null = null;
let cachedGoals: Record<number, number> = {};
const goalListeners = new Set<(goals: Record<number, number>) => void>();

let cachedQueueOwner: string | null = null;
let cachedQueue: string[] = [];
const queueListeners = new Set<(paperIds: string[]) => void>();

/** How many changes of this device the library has taken. A list that was asked for before the last one may lack it. */
let changesTaken = 0;

function emitPapers(ownerId: string, next: PaperDocument[]): void {
  cachedPapersOwner = ownerId;
  const { reading } = unsentOf(ownerId);
  cachedPapers = sortPapers(next.map((p) => withPatch(withLatestPosition(p), reading[p.id])));
  for (const fn of paperListeners) fn(cachedPapers);
}

function emitGoals(ownerId: string, next: Record<number, number>): void {
  cachedGoalsOwner = ownerId;
  cachedGoals = { ...next };
  for (const fn of goalListeners) fn(cachedGoals);
}

function emitQueue(ownerId: string, next: string[]): void {
  cachedQueueOwner = ownerId;
  cachedQueue = [...next];
  for (const fn of queueListeners) fn(cachedQueue);
}

const PAPERS_PER_REQUEST = 20;
/**
 * A download of the library from which nothing arrives for this long has failed. A slow one can take longer. After a
 * failure the next has twice the time, up to the most, as it can be the library that is slow to answer.
 */
const STANDSTILL_SECONDS = 15;
const MAX_STANDSTILL_SECONDS = 60;

type Ask = <T>(url: string) => Promise<T>;

/**
 * Runs `load`, and ends its requests when nothing arrives from any of them for a while. On a train, a request can be
 * left with neither an answer nor an error. They are watched as one, since a weak signal brings one after the other.
 */
async function endedAtStandstill<T>(seconds: number, load: (ask: Ask) => Promise<T>): Promise<T> {
  const standstill = new AbortController();
  let quietSeconds = 0;
  let underWay = 0;
  const onProgress = () => {
    quietSeconds = 0;
  };
  // Counted, not read off a clock, so that the time a phone was asleep is no standstill. Nor is the time in which
  // nothing is asked for, as while a slow device reads the texts it has.
  const watch = setInterval(() => {
    if (underWay > 0 && ++quietSeconds >= seconds) standstill.abort();
  }, 1000);
  try {
    return await load(<T>(url: string) => {
      onProgress();
      underWay += 1;
      return apiJson<T>(url, { signal: standstill.signal }, onProgress).finally(() => (underWay -= 1));
    });
  } finally {
    clearInterval(watch);
  }
}

/** The library. A paper's text is downloaded once, then comes from this device until it changes. */
async function loadLibrary(ownerId: string, ask: Ask): Promise<PaperDocument[]> {
  const { papers: summaries } = await ask<{ papers: PaperSummary[] }>('/api/papers');
  const isCurrent = (summary: PaperSummary, text?: PaperText): text is PaperText =>
    text !== undefined && text.textRev === summary.textRev;

  const texts = new Map<string, PaperText>();
  if (cachedPapersOwner === ownerId) for (const p of cachedPapers) texts.set(p.id, textOf(p));
  let missing = summaries.filter((s) => !isCurrent(s, texts.get(s.id)));
  for (const [id, text] of await keptPaperTexts(missing.map((s) => s.id))) texts.set(id, text);
  missing = missing.filter((s) => !isCurrent(s, texts.get(s.id)));

  const requests = [];
  for (let i = 0; i < missing.length; i += PAPERS_PER_REQUEST) {
    const ids = missing.slice(i, i + PAPERS_PER_REQUEST).map((s) => encodeURIComponent(s.id));
    requests.push(
      ask<{ papers: PaperDocument[] }>(`/api/papers?ids=${ids.join(',')}`).then(({ papers }) => {
        // Kept at once, so that the next try needs only the rest when one of them fails
        void keepPaperTexts(papers);
        return papers;
      })
    );
  }
  const downloaded = (await Promise.all(requests)).flat();
  for (const paper of downloaded) texts.set(paper.id, textOf(paper));
  void keepPaperTexts([], summaries.map((s) => s.id));

  // One without a text was deleted on another device just now. One that was read again just now comes whole with
  // its text, since a reading spot from before would be somewhere else in it.
  const whole = new Map(downloaded.map((p) => [p.id, p]));
  return summaries.flatMap((summary) => {
    const now = whole.get(summary.id);
    if (now && editionOf(now) !== editionOf(summary)) return [now];
    const text = texts.get(summary.id);
    return text ? [{ ...summary, ...text }] : [];
  });
}

/** Loads the open library again. It also tries by itself after a failure, less and less often. */
export let reloadLibrary: () => void = () => {};

export const FIRST_RETRY_MS = 3000;
export const MAX_RETRY_MS = 60_000;

export function subscribeUserPapers(
  ownerId: string,
  onChange: (papers: PaperDocument[]) => void,
  onError?: (message: string) => void,
  /** Called with the papers as the library has them, before this device's own copies are mixed in */
  onArrived?: (papers: PaperDocument[]) => void
): Unsubscribe {
  paperListeners.add(onChange);
  let active = true;
  let lastFetch = 0;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let requests = 0;
  let answered = 0;

  const refresh = () => {
    lastFetch = Date.now();
    clearTimeout(retry);
    const request = ++requests;
    const before = changesTaken;
    const patience = Math.min(MAX_STANDSTILL_SECONDS, STANDSTILL_SECONDS * 2 ** failures);
    endedAtStandstill(patience, (ask) => loadLibrary(ownerId, ask)).then(
      (papers) => {
        if (!active || request < answered) return;
        if (changesTaken !== before) return refresh();
        if (answered === 0) void dropOldAudio(papers);
        answered = request;
        failures = 0;
        onArrived?.(papers);
        emitPapers(ownerId, papers);
        void sendUnsavedPositions(papers);
        void sendUnsentChanges(ownerId);
      },
      (err) => {
        // One that was asked for later is still on its way, and says itself how it went
        if (!active || request < requests) return;
        retry = setTimeout(refresh, Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** failures));
        failures += 1;
        if (failures === 1) onError?.(err instanceof Error ? err.message : 'Could not load library.');
      }
    );
  };
  reloadLibrary = refresh;

  if (cachedPapersOwner === ownerId && cachedPapers.length > 0) {
    onChange(cachedPapers);
  }
  refresh();

  const onVisible = () => {
    if (document.visibilityState === 'visible' && Date.now() - lastFetch > 15_000) {
      refresh();
    }
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', refresh);

  return () => {
    active = false;
    clearTimeout(retry);
    paperListeners.delete(onChange);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', refresh);
  };
}

export async function saveCompiledPaper(
  paper: PaperDocument,
  assets: PaperAssetRecord[],
  /** Called once the paper is in the library, before its pictures are */
  onTextSaved?: () => void
): Promise<void> {
  // When only the answer got lost the library has it already, by now perhaps with a shelf or a rating
  const isKnown = cachedPapersOwner === paper.ownerId && cachedPapers.some((p) => p.id === paper.id);
  // Awaited either way, so that `onTextSaved` never runs before the caller goes on
  await (isKnown ? undefined : saveText(paper));
  onTextSaved?.();

  // From here on its pictures are safe by themselves
  await savePictures(assets, () => void forgetUnfinished(paper.id));
}

async function saveText(paper: PaperDocument): Promise<void> {
  const { isSample: _skip, ...docBody } = paper;
  const { paper: saved } = await apiJson<{ paper: PaperSummary }>('/api/papers', {
    method: 'POST',
    body: JSON.stringify({ paper: docBody }),
  });

  const savedDoc: PaperDocument = { ...docBody, ...saved };
  changesTaken += 1;
  void keepPaperTexts([savedDoc]);
  const remaining = cachedPapersOwner === paper.ownerId
    ? cachedPapers.filter((p) => p.id !== savedDoc.id)
    : [];
  emitPapers(paper.ownerId, [savedDoc, ...remaining]);
  // Reading can start before the paper is saved
  void sendUnsavedPositions([savedDoc]);
}

/** Adds the text of tables to a paper that was saved without it */
export async function saveTables(paper: PaperDocument, tables: { id: string; table: TableText | null }[]): Promise<void> {
  const { textRev } = await apiJson<{ textRev: number }>(`/api/papers/${encodeURIComponent(paper.id)}/tables`, {
    method: 'PATCH',
    body: JSON.stringify({ tables, edition: paper.edition }),
  });
  changesTaken += 1;
  const read = new Map(tables.map((t) => [t.id, t.table]));
  const withTables = (p: PaperDocument): PaperDocument => ({
    ...p,
    textRev,
    segments: p.segments.map((s) => (read.has(s.id) ? { ...s, table: read.get(s.id) } : s)),
  });
  void keepPaperTexts([withTables(paper)]);
  if (cachedPapersOwner) emitPapers(cachedPapersOwner, cachedPapers.map((p) => (p.id === paper.id ? withTables(p) : p)));
}

export interface ReadAgainAnswer {
  paper: PaperDocument;
  /** Notes whose words weren't found again. They are kept without a place. */
  lostNotes: number;
  /** A film that was being made has to be started again */
  lostFilm: boolean;
}

/**
 * Puts a new reading of a paper in place of the old one. The pictures go first and under names of their own, and
 * the rest changes in one step, so the paper stays as it was whenever this fails.
 */
export async function saveReadAgain({ paper, pictures, moves }: NextEdition): Promise<ReadAgainAnswer> {
  const url = `/api/papers/${encodeURIComponent(paper.id)}/text`;
  let answer: { paper: PaperSummary; lostNotes: number; lostFilm: boolean };
  let text = paper;
  await uploadPictures(pictures);
  try {
    answer = await apiJson(url, { method: 'PUT', body: JSON.stringify({ from: moves.from, text: paper, moves }) });
  } catch (err) {
    // The answer can get lost on its way, or another device can have been first. Then the library has a new text already.
    const now = await apiJson<{ papers: PaperDocument[] }>(`/api/papers?ids=${encodeURIComponent(paper.id)}`).catch(() => null);
    text = now?.papers[0] ?? paper;
    if (!now || editionOf(text) <= moves.from) throw err;
    answer = { paper: text, lostNotes: 0, lostFilm: false };
  }
  changesTaken += 1;
  const saved: PaperDocument = { ...answer.paper, ...textOf(text), textRev: answer.paper.textRev };
  void keepPaperTexts([saved]);
  if (cachedPapersOwner) emitPapers(cachedPapersOwner, cachedPapers.map((p) => (p.id === saved.id ? saved : p)));
  void sendUnsavedPositions([saved]);
  return { ...answer, paper: saved };
}

/** What the server keeps in one piece */
const MAX_ORIGINAL_BYTES = 24 * 1024 * 1024;

/** Keeps an uploaded file as it is, for coding agents that want the paper itself. Reading works without it. */
export async function saveOriginal(paperId: string, file: File): Promise<void> {
  if (file.size > MAX_ORIGINAL_BYTES) return;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await apiJson(`/api/papers/${encodeURIComponent(paperId)}/original`, { method: 'PUT', body: file });
      return;
    } catch (err) {
      if (attempt === 3) return console.warn('The original file was not kept', err);
      await new Promise((resolve) => setTimeout(resolve, attempt * 4000));
    }
  }
}

async function uploadPicture(asset: PaperAssetRecord): Promise<void> {
  const decoded = dataUrlToBinary(asset.dataUrl);
  if (!decoded) return;
  await apiJson(`/api/papers/${encodeURIComponent(asset.paperId)}/assets/${encodeURIComponent(asset.assetKey)}`, {
    method: 'PUT',
    headers: {
      'Content-Type': decoded.mimeType,
      'X-Asset-Kind': asset.kind,
      'X-Asset-Page': String(asset.pageNumber),
      'X-Asset-Width': String(asset.width),
      'X-Asset-Height': String(asset.height),
      'X-Asset-Created': String(asset.createdAt),
    },
    body: decoded.bytes,
  }).catch((err) => {
    // The paper was deleted in the meantime, so its pictures aren't needed
    if (err.status !== 404) throw err;
  });
}

/** Uploads five at a time and stops at the first failure. */
async function uploadPictures(pictures: PaperAssetRecord[]): Promise<void> {
  const waiting = [...pictures].sort(figuresFirst);
  let failure: unknown = null;
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      for (let next = waiting.shift(); next && !failure; next = waiting.shift()) {
        try {
          await uploadPicture(next);
          await releasePicture(next);
        } catch (err) {
          failure ??= err;
        }
      }
    })
  );
  if (failure) throw failure;
}

/** The paper is saved. The rest of its pictures wait on this device. */
export class PicturesUnsavedError extends Error {}

/** Settles when the uploads of pictures so far are over, also those that failed */
let uploading: Promise<unknown> = Promise.resolve();
function underWay(run: Promise<void>): Promise<void> {
  uploading = Promise.allSettled([uploading, run]).then(() => {});
  return run;
}

/** Saves pictures to the library. Those that fail stay on this device until `saveHeldPictures`. `onSafe` is called once none can get lost. */
export const savePictures = (pictures: PaperAssetRecord[], onSafe?: () => void): Promise<void> => underWay(holdAndUpload(pictures, onSafe));

async function holdAndUpload(pictures: PaperAssetRecord[], onSafe?: () => void): Promise<void> {
  const held = await holdPictures(pictures);
  if (held) onSafe?.();
  try {
    await uploadPictures(pictures);
    if (!held) onSafe?.();
  } catch (err) {
    if (held) throw new PicturesUnsavedError('Some pictures are not saved yet', { cause: err });
    throw err;
  }
}

/** Saves what an earlier import could not, and waits for uploads under way so that no picture is sent twice. */
export function saveHeldPictures(ownerId: string): Promise<void> {
  return underWay(
    uploading.then(async () => uploadPictures((await heldPictures()).filter((p) => p.ownerId === ownerId)))
  );
}

export async function loadPaperAssets(paperId: string): Promise<Record<string, PaperAssetRecord>> {
  const { assets } = await apiJson<{ assets: Record<string, PaperAssetRecord> }>(
    `/api/papers/${encodeURIComponent(paperId)}/assets`
  );
  return assets || {};
}

export const audioCacheKey = (paperId: string, segmentId: string, voiceId: string) =>
  `${paperId}__${segmentId}__${voiceId}`;

type SavedAudio = Record<string, PaperAudioRecord>;
const savedAudio = new Map<string, Promise<SavedAudio>>();

/**
 * What the library has of a paper's studio audio, by passage: lengths and word times, but not the
 * sound. `withSound` gets that for one passage. Asked once, or again with `refresh`.
 */
export function loadSavedAudio(paperId: string, voiceId: string, refresh = false): Promise<SavedAudio> {
  const key = `${paperId}|${voiceId}`;
  const known = savedAudio.get(key);
  if (known && !refresh) return known;
  const list = apiJson<{ audio: SavedAudio }>(
    `/api/papers/${encodeURIComponent(paperId)}/audio?voiceId=${encodeURIComponent(voiceId)}`
  ).then(({ audio }) => audio || {});
  savedAudio.set(key, list);
  list.catch(() => savedAudio.delete(key));
  return list;
}

/** Resolves to null when the library no longer has the sound. */
export async function withSound(record: PaperAudioRecord): Promise<PaperAudioRecord | null> {
  if (record.audioBase64) return record;
  const key = audioCacheKey(record.paperId, record.segmentId, record.voiceId);
  const kept = await getCachedAudioLocal(key);
  if (kept?.audioBase64) return kept;
  // One that was made here got its id when it was saved
  const id = record.id ?? (await loadSavedAudio(record.paperId, record.voiceId))[record.segmentId]?.id;
  if (!id) return null;
  const resp = await fetch(
    `/api/papers/${encodeURIComponent(record.paperId)}/audio/${encodeURIComponent(id)}`,
    { credentials: 'same-origin', cache: 'no-store' }
  );
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`Saved audio could not be loaded (${resp.status}).`);
  const complete = { ...record, audioBase64: (await resp.json()).audioBase64 as string };
  // A device can take long to write, and the voice is waiting
  void setCachedAudioLocal(key, complete);
  return complete;
}

export async function savePaperAudioChunk(record: PaperAudioRecord): Promise<void> {
  const { id: _id, ...payload } = record;
  const { id } = await apiJson<{ id: string }>(`/api/papers/${encodeURIComponent(record.paperId)}/audio`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  await noteSavedAudio(record, id);
}

/** A list that was asked for before the passage was saved would have it made, and paid for, once more. */
export async function noteSavedAudio(record: PaperAudioRecord, id: string): Promise<void> {
  const list = await savedAudio.get(`${record.paperId}|${record.voiceId}`)?.catch(() => null);
  if (list && !list[record.segmentId]) list[record.segmentId] = { ...record, id, audioBase64: '' };
}

/** The library's answer to a place: the time it keeps it with, and the place it had until then */
interface KeptPosition {
  /** False when the library has a newer place */
  kept?: boolean;
  at?: number;
  before?: unknown;
  /** The place in the new text, when the paper was read again since the one that was sent was measured */
  position?: unknown;
}
/** `at` is the time of the place that was sent. */
type OnSpotSaved = (at: number, answer: KeptPosition) => void;
const spotListeners = new Map<string, Set<OnSpotSaved>>();

/** Calls back whenever the library has answered to a place in the paper. */
export function onSpotSaved(paperId: string, fn: OnSpotSaved): Unsubscribe {
  const listeners = spotListeners.get(paperId) ?? new Set();
  spotListeners.set(paperId, listeners.add(fn));
  return () => listeners.delete(fn);
}

/**
 * The last place in each paper that the library has not answered to, those under way included: a page that closes
 * never hears that a save failed. They are sent again until there is an answer.
 */
const unsentSpots = new Map<string, ReadingPosition>();
let retryAfterMs = FIRST_RETRY_MS;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

function sendAgain(): void {
  clearTimeout(retryTimer);
  retryTimer = undefined;
  for (const [paperId, position] of unsentSpots) void sendSpot(paperId, position);
  if (cachedPapersOwner) void sendUnsentChanges(cachedPapersOwner);
}

function sendAgainLater(): void {
  if (retryTimer) return;
  retryTimer = setTimeout(sendAgain, retryAfterMs);
  retryAfterMs = Math.min(MAX_RETRY_MS, retryAfterMs * 2);
}

// The last chance before a phone ends the page
document.addEventListener('visibilitychange', () => document.hidden && sendAgain());
window.addEventListener('pagehide', sendAgain);
window.addEventListener('online', sendAgain);

/** The newest place in a paper, from the library itself */
export async function loadPosition(paperId: string): Promise<unknown> {
  return (await apiJson<{ position: unknown }>(`/api/papers/${encodeURIComponent(paperId)}/progress`)).position;
}

/** Saves the reader's place. One that doesn't get through is sent again by itself. */
export function updatePaperProgress(paperId: string, position: ReadingPosition): Promise<void> {
  if (cachedPapersOwner) {
    emitPapers(
      cachedPapersOwner,
      cachedPapers.map((p) =>
        p.id === paperId && editionOf(p) === editionOf(position)
          ? { ...p, position, progressSegmentIndex: position.segmentIndex, updatedAt: Math.max(Date.now(), p.updatedAt) }
          : p
      )
    );
  }
  unsentSpots.set(paperId, position);
  return sendSpot(paperId, position).then(() => {});
}

/** Loads the library when it has a later text of the paper than this device */
export function seeNewText(paperId: string, position: ReadingPosition): void {
  const here = cachedPapers.find((p) => p.id === paperId);
  if (here && editionOf(here) < editionOf(position)) reloadLibrary();
}

/** Where a place in the text from before the paper was read again is in the new one. Null when the library doesn't answer. */
export async function placeInNewText(paperId: string, position: ReadingPosition): Promise<ReadingPosition | null> {
  const answer = await sendSpot(paperId, position);
  return readPosition(answer?.kept === false ? answer.before : answer?.position);
}

/** The library found a place from the old text in the new one */
function takeMoved(paperId: string, sentAt: number, position: ReadingPosition): void {
  if (devicePosition(paperId)?.at === sentAt) keepOnDevice(paperId, position);
  seeNewText(paperId, position);
  if (!cachedPapersOwner) return;
  const isIt = (p: PaperDocument) => p.id === paperId && editionOf(p) === editionOf(position) && (readPosition(p.position)?.at ?? 0) < position.at;
  emitPapers(cachedPapersOwner, cachedPapers.map((p) => (isIt(p) ? { ...p, position, progressSegmentIndex: position.segmentIndex } : p)));
}

async function sendSpot(paperId: string, position: ReadingPosition): Promise<KeptPosition | undefined> {
  const isLast = () => unsentSpots.get(paperId) === position;
  try {
    const answer = await apiJson<KeptPosition>(`/api/papers/${encodeURIComponent(paperId)}/progress`, {
      method: 'PATCH',
      body: JSON.stringify({ position }),
      // Lets the request finish when the page is closed or the phone switches to another app
      keepalive: true,
    });
    retryAfterMs = FIRST_RETRY_MS;
    if (isLast()) unsentSpots.delete(paperId);
    const moved = readPosition(answer.position);
    if (moved && answer.kept !== false) takeMoved(paperId, position.at, moved);
    else if (answer.kept !== false) markSent(paperId, position.at, answer.at);
    for (const fn of spotListeners.get(paperId) ?? []) fn(position.at, answer);
    return answer;
  } catch (err) {
    const { status } = err as { status?: number };
    if (!isLast()) return undefined;
    if (status === 400 || status === 404) unsentSpots.delete(paperId);
    else sendAgainLater();
    return undefined;
  }
}

/** Sends places that only this device has, for example because there was no signal at the time. */
async function sendUnsavedPositions(fromLibrary: PaperDocument[]): Promise<void> {
  for (const paper of fromLibrary) {
    const here = devicePosition(paper.id);
    if (!here || here.at <= (readPosition(paper.position)?.at ?? 0)) continue;
    await updatePaperProgress(paper.id, here);
  }
}

/** The library will never take it, so there is no use in sending it again. */
export const isRefusal = (err: unknown) => [400, 403, 404, 413].includes((err as { status?: number }).status ?? 0);

/** One request at a time for each paper, so that an earlier change can't arrive after a later one */
const sendingReading = new Map<string, Promise<void>>();

/** Whether a change to the paper's shelf, rating, dates or tags could not be sent yet */
export function isReadingUnsent(paperId: string): boolean {
  return Boolean(cachedPapersOwner && unsentOf(cachedPapersOwner).reading[paperId]) && !sendingReading.has(paperId);
}

function sendReading(ownerId: string, paperId: string): Promise<void> {
  const running = sendingReading.get(paperId);
  if (running) return running;
  const letGo = () => {
    changesTaken += 1;
    const { [paperId]: _, ...reading } = unsentOf(ownerId).reading;
    keepUnsent(ownerId, { reading });
  };
  const send = async () => {
    for (;;) {
      const patch = unsentOf(ownerId).reading[paperId];
      if (!patch) return;
      try {
        await apiJson(`/api/papers/${encodeURIComponent(paperId)}/reading`, {
          method: 'PATCH',
          body: JSON.stringify({ patch }),
          keepalive: true,
        });
      } catch (err) {
        if (isRefusal(err)) letGo();
        throw err;
      }
      // More may have been changed in the meantime
      if (unsentOf(ownerId).reading[paperId] === patch) letGo();
    }
  };
  const sending = send().finally(() => sendingReading.delete(paperId));
  sendingReading.set(paperId, sending);
  return sending;
}

/** Sends the shelves and the queue that only this device has. */
async function sendUnsentChanges(ownerId: string): Promise<void> {
  const { reading, queue } = unsentOf(ownerId);
  const waiting = Object.keys(reading).map((paperId) => sendReading(ownerId, paperId));
  if (queue || (libraryQueue === null && queueListeners.size > 0)) {
    // An earlier turn may have seen to it already
    waiting.push(inQueueTurn(async () => (libraryQueue === null || unsentOf(ownerId).queue ? syncQueue(ownerId) : undefined)));
  }
  if (waiting.length === 0) return;
  const sent = await Promise.allSettled(waiting);
  if (cachedPapersOwner === ownerId) emitPapers(ownerId, cachedPapers);
  if (sent.some((s) => s.status === 'rejected' && !isRefusal(s.reason))) sendAgainLater();
  else retryAfterMs = FIRST_RETRY_MS;
}

/**
 * Changes a paper's shelf, rating, dates or tags. Without a signal the change stays on this device and is sent
 * later, which is answered with false. Rejects only when the library refuses it, and then takes it back.
 */
export async function updatePaperReading(paperId: string, patch: ReadingPatch): Promise<boolean> {
  const ownerId = cachedPapersOwner;
  const before = cachedPapers.find((p) => p.id === paperId);
  if (!ownerId || !before) return false;
  const { reading } = unsentOf(ownerId);
  keepUnsent(ownerId, { reading: { ...reading, [paperId]: { ...reading[paperId], ...patch } } });
  emitPapers(ownerId, cachedPapers);
  try {
    await sendReading(ownerId, paperId);
    return true;
  } catch (err) {
    if (cachedPapersOwner !== ownerId) return false;
    const undo = undoOf(before, patch);
    emitPapers(ownerId, isRefusal(err) ? cachedPapers.map((p) => (p.id === paperId ? withPatch(p, undo) : p)) : cachedPapers);
    if (isRefusal(err)) throw err;
    sendAgainLater();
    return false;
  }
}

/** The number of papers the reader aims for, by year. */
export function subscribeReadingGoals(
  ownerId: string,
  onChange: (goals: Record<number, number>) => void
): Unsubscribe {
  goalListeners.add(onChange);
  let active = true;
  if (cachedGoalsOwner === ownerId) onChange(cachedGoals);
  let retry: ReturnType<typeof setTimeout> | undefined;
  const load = (retryMs: number) => {
    apiJson<{ goals: Record<number, number> }>('/api/reading-goals').then(
      ({ goals }) => {
        if (active) emitGoals(ownerId, goals || {});
      },
      (err) => {
        console.error('Reading goals could not be loaded', err);
        if (active) retry = setTimeout(load, retryMs, Math.min(MAX_RETRY_MS, retryMs * 2));
      }
    );
  };
  load(FIRST_RETRY_MS);
  return () => {
    active = false;
    clearTimeout(retry);
    goalListeners.delete(onChange);
  };
}

export async function saveReadingGoal(ownerId: string, year: number, target: number): Promise<void> {
  const previous = cachedGoals;
  emitGoals(ownerId, { ...cachedGoals, [year]: target });
  try {
    await apiJson(`/api/reading-goals/${encodeURIComponent(String(year))}`, {
      method: 'PUT',
      body: JSON.stringify({ target }),
    });
  } catch (err) {
    emitGoals(ownerId, previous);
    throw err;
  }
}

/** The papers waiting to be played, in order. Each reader has one queue. */
export function subscribeQueue(
  ownerId: string,
  onChange: (paperIds: string[]) => void,
  onError: () => void
): Unsubscribe {
  queueListeners.add(onChange);
  let active = true;
  if (cachedQueueOwner === ownerId) onChange(cachedQueue);
  libraryQueue = null;
  inQueueTurn(() => syncQueue(ownerId)).catch((err) => {
    console.error('The queue could not be loaded', err);
    if (!active) return;
    const { queue } = unsentOf(ownerId);
    if (queue) emitQueue(ownerId, queue.mine);
    else onError();
    sendAgainLater();
  });
  return () => {
    active = false;
    queueListeners.delete(onChange);
  };
}

/** The queue as the library has it. Null until it has said so, and again after a change didn't get through. */
let libraryQueue: string[] | null = null;

let lastInTurn: Promise<unknown> = Promise.resolve();
/** Requests about the queue go one after another, so that an earlier one can't arrive after a later one. */
function inQueueTurn<T>(request: () => Promise<T>): Promise<T> {
  const turn = lastInTurn.then(request);
  lastInTurn = turn.catch(() => {});
  return turn;
}

/** Asks for the library's queue, adds what only this device has, and saves the result if that changes anything. */
async function syncQueue(ownerId: string): Promise<void> {
  const { paperIds } = await apiJson<{ paperIds: string[] }>('/api/queue');
  libraryQueue = Array.isArray(paperIds) ? paperIds : [];
  const { queue } = unsentOf(ownerId);
  if (queue) {
    const mine = mergeQueues(queue, libraryQueue).slice(0, MAX_QUEUE);
    keepUnsent(ownerId, { queue: { base: libraryQueue, mine } });
  }
  if (queueListeners.size > 0) emitQueue(ownerId, unsentOf(ownerId).queue?.mine ?? libraryQueue);
  await sendQueue(ownerId);
}

async function sendQueue(ownerId: string): Promise<void> {
  const { queue } = unsentOf(ownerId);
  if (!queue) return;
  try {
    await apiJson('/api/queue', { method: 'PUT', body: JSON.stringify({ paperIds: queue.mine }), keepalive: true });
  } catch (err) {
    libraryQueue = null;
    if (isRefusal(err)) keepUnsent(ownerId, { queue: undefined });
    throw err;
  }
  libraryQueue = queue.mine;
  // More may have been changed in the meantime. That has a turn of its own.
  const now = unsentOf(ownerId).queue;
  keepUnsent(ownerId, { queue: now && now !== queue ? { base: queue.mine, mine: now.mine } : undefined });
}

/**
 * Saves the queue. Without a signal it stays on this device and is sent later, which is answered with false.
 * Rejects only when the library refuses it.
 */
export async function saveQueue(ownerId: string, paperIds: string[]): Promise<boolean> {
  const base = unsentOf(ownerId).queue?.base ?? libraryQueue ?? [];
  keepUnsent(ownerId, { queue: { base, mine: paperIds } });
  emitQueue(ownerId, paperIds);
  try {
    await inQueueTurn(() => (libraryQueue ? sendQueue(ownerId) : syncQueue(ownerId)));
    return true;
  } catch (err) {
    if (isRefusal(err)) throw err;
    sendAgainLater();
    return false;
  }
}

/** One thing that the account keeps for the reader, the same on every device. `null` means none was ever saved. */
export interface AccountValue<T> {
  subscribe: (ownerId: string, onChange: (value: T | null) => void, onError: () => void) => Unsubscribe;
  save: (ownerId: string, value: T) => Promise<void>;
}

/** `field` names the value in what the server sends and takes */
function accountValue<T>(path: string, field: string, isValid: (value: unknown) => boolean): AccountValue<T> {
  let cached: { ownerId: string; value: T | null } | null = null;
  /** A value that was asked for before the last change is older than that */
  let changes = 0;
  const listeners = new Set<(value: T | null) => void>();
  const emit = (ownerId: string, value: T | null) => {
    cached = { ownerId, value };
    for (const fn of listeners) fn(value);
  };
  return {
    subscribe(ownerId, onChange, onError) {
      listeners.add(onChange);
      let active = true;
      const before = changes;
      if (cached?.ownerId === ownerId) onChange(cached.value);
      apiJson<Record<string, unknown>>(path).then(
        ({ [field]: value }) => {
          if (active && before === changes) emit(ownerId, isValid(value) ? (value as T) : null);
        },
        (err) => {
          console.error(`What the reader follows could not be loaded from ${path}`, err);
          if (active) onError();
        }
      );
      return () => {
        active = false;
        listeners.delete(onChange);
      };
    },
    async save(ownerId, value) {
      changes += 1;
      emit(ownerId, value);
      await apiJson(path, { method: 'PUT', body: JSON.stringify({ [field]: value }) });
    },
  };
}

/** The topics on the home page's Following tab */
export const accountTopics = accountValue<string[]>('/api/topics', 'topics', Array.isArray);

/** The journals and authors there */
export const accountFollowing = accountValue<FollowedSources>(
  '/api/following',
  'following',
  (value) => Array.isArray((value as FollowedSources | null)?.journals) && Array.isArray((value as FollowedSources).authors)
);

export async function deletePaperCascade(ownerId: string, paperId: string): Promise<void> {
  await apiJson(`/api/papers/${encodeURIComponent(paperId)}`, {
    method: 'DELETE',
  }).catch((err) => {
    // It isn't in the library, as when its pictures were still being cut
    if (err.status !== 404) throw err;
  });
  changesTaken += 1;
  void forgetUnfinished(paperId);
  void forgetHeldPictures(paperId);
  forgetOnDevice(paperId);
  void forgetPaperTexts(paperId);
  void forgetPdfs(paperId);
  void forgetCachedAudio(paperId);
  if (cachedPapersOwner === ownerId) {
    emitPapers(
      ownerId,
      cachedPapers.filter((p) => p.id !== paperId)
    );
  }
}
