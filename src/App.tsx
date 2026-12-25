import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  auth,
  ensureLocalhostOrigin,
  isEmbeddedWebview,
  onAuthStateChanged,
  signInWithGoogle,
  signOutUser,
  type User,
} from './lib/firebase';
import {
  audioCacheKey,
  deletePaperCascade,
  forgetCachedAudio,
  getCachedAudioLocal,
  loadSavedAudio,
  noteSavedAudio,
  PicturesUnsavedError,
  saveCompiledPaper,
  saveOriginal,
  saveHeldPictures,
  savePaperAudioChunk,
  setCachedAudioLocal,
  saveReadingGoal,
  subscribeReadingGoals,
  reloadLibrary,
  subscribeUserPapers,
  updatePaperReading,
  withSound,
} from './lib/paperStore';
import { arrived, dequeue, enqueue, rearrange, refEntry, refOf, resumeIndex } from './lib/queue';
import { checkApp } from './lib/homeScreen';
import { forgetFeed } from './lib/feed/useFeed';
import { forgetTopics } from './lib/feed/useTopics';
import { forgetCloseness } from './lib/recommend/rank';
import { forgetSuggestions } from './lib/recommend/useRecommendations';
import { forgetUpNext, useUpNext } from './lib/recommend/useUpNext';
import { moveToShelf, shelfOf, toDay } from './lib/shelves';
import { useProjects } from './lib/useProjects';
import { useHeldPapers, type HeldPaper } from './lib/useHeldPapers';
import { usePublished } from './lib/usePublished';
import { useQueueIds } from './lib/useQueueIds';
import {
  clearPreviewToken,
  fetchPreviewPapers,
  getActivePreviewToken,
} from './lib/previewClient';
import { ownedCopy, paperProgress, readArxivId, readArxivIds, withoutVersion } from './lib/paperView';
import { go, goBack, useRoute } from './lib/route';
import { NoFileError } from './lib/oldTables';
import { useOldTables } from './lib/useOldTables';
import { isWordFile } from './lib/wordFile';
import { fetchLaterParts, importTools, ProjectPage, ReadingScreen, ResearchPage, ReadingWorkspace } from './parts';
import { forgetKeptNotes } from './lib/annotate/keptNotes';
import { useAnnotations } from './lib/annotate/useAnnotations';
import { forgetPaperTexts } from './lib/paperTexts';
import { pagesNeeded, picturesThatFit } from './lib/pictureKeys';
import { SAMPLE_PAPER } from './lib/samplePaper';
import { forgetHeldPictures } from './lib/unsavedPictures';
import { figuresOf, setFreshPictures, usePaperPictures } from './lib/usePaperPictures';
import {
  DEFAULT_SETTINGS,
  type CompileProgress,
  type Exchange,
  type ExchangeSource,
  type PaperAssetRecord,
  type PaperAudioRecord,
  type PaperDocument,
  type ReadingPatch,
  type ReadingPosition,
  type ServerKeyStatus,
  type UserSettings,
  type PaperNote,
} from './types/paper';
import { CallProvider, useCallHost } from './components/call/CallContext';
import { CallButton } from './components/call/CallButton';
import { CallPanel } from './components/call/CallPanel';
import { CallSheet } from './components/call/CallSheet';
import { forgetHeldCalls } from './lib/call/callStore';
import type { NoteToSave } from './lib/call/CallSession';
import { answerNote, noteHere } from './lib/reader/notes';
import { describeFailure, NO_SIGNAL } from './lib/noSignal';
import { useChatDoor } from './lib/useChatDoor';
import type { Sent } from './components/playbar/ChatPanel';
import type { PaperView } from './components/reader/ReaderToolbar';
import { VoiceNoteButton, VoiceNoteStrip } from './components/annotate/VoiceNote';
import { LabPens } from './components/labs/LabPens';
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
import { AddSheet } from './components/site/AddSheet';
import { AppBanner } from './components/site/AppBanner';
import { AuthNotice, DropAnywhere } from './components/site/Overlays';
import { ChallengePage } from './components/site/Challenge';
import { FinishSheet } from './components/site/FinishSheet';
import { FinishStrip } from './components/site/FinishStrip';
import { HomePage, type AddedPapers } from './components/site/HomePage';
import { LibraryPage } from './components/site/LibraryPage';
import { LibraryTrouble } from './components/site/LibraryTrouble';
import { MiniPlayer } from './components/site/MiniPlayer';
import { NowPlayingContext } from './components/site/nowPlaying';
import { OpeningSheet } from './components/site/OpeningSheet';
import { ErrorContext } from './components/site/PageHead';
import { PaperPage } from './components/site/PaperPage';
import { ProjectsPage } from './components/site/ProjectsPage';
import { ProjectsContext } from './components/site/projects';
import { QueueContext, type AddingPaper, type QueueItem } from './components/site/queue';
import { QueueSheet } from './components/site/QueueSheet';
import { ReadingContext } from './components/site/reading';
import { ShelfPage } from './components/site/ShelfPage';
import { SiteNav } from './components/site/SiteNav';
import { AudioUnavailableError, unlockVoice } from './lib/playback/PaperPlayer';
import { loadSampleAudio } from './lib/playback/sampleAudio';
import type { FilmGuide } from './lib/film/FilmGuide';
import { usePaperPlayer } from './lib/playback/usePaperPlayer';
import { readingVoiceFor } from './lib/readingVoice';
import { latestPosition } from './lib/position';
import { forgetLeftInVideo, keepLeftInVideo, wasLeftInVideo } from './lib/leftInVideo';
import type { Article } from './lib/feed/articles';
import { useKeptSpot } from './lib/useKeptSpot';
import { forgetUnsent, undoOf } from './lib/unsent';
import { useNewText } from './lib/again/useNewText';
import { useReadAgain } from './lib/again/useReadAgain';
import { editionOf } from './lib/again/version';
import { LABS } from './lib/readers/roster';
import { useLabs } from './lib/readers/useLabs';
import { useReaders } from './lib/readers/useReaders';
import type { Research } from './types/research';
import type { Literature } from './lib/research/literature';
import { useFoundPapers } from './lib/research/useFoundPapers';
import { useResearch } from './lib/research/useResearch';
import { useNotebook } from './lib/useNotebook';

const KEPT_HERE = 'Your library isn’t answering. The change is kept on this device and saved as soon as it does.';
const SETTINGS_STORAGE_KEY = 'smart_paper_user_settings_v1';

function loadStoredSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    // Settings from before there were more than three AI readers named those that take part
    const { labs, ...kept } = JSON.parse(raw);
    const labsOff = Array.isArray(labs) ? LABS.map((l) => l.id).filter((id) => !labs.includes(id)) : [];
    return { ...DEFAULT_SETTINGS, labsOff, ...kept };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** What ElevenLabs answered, for the listener. Fish's failures come from our server already in such words. */
function describeVoiceFailure(status: number, detail: string): AudioUnavailableError {
  if (/quota_exceeded/.test(detail)) {
    return new AudioUnavailableError('Your ElevenLabs credit has run out.', false);
  }
  if (/^ElevenLabs error \(40[13]\)/.test(detail)) {
    return new AudioUnavailableError('ElevenLabs did not accept the voice key.', false);
  }
  if (/^Daily safety cap/.test(detail)) return new AudioUnavailableError(detail, false);
  if (status === 429) return new AudioUnavailableError('The studio voice is busy.', true);
  if (status >= 500) return new AudioUnavailableError('The studio voice is not responding.', true);
  return new AudioUnavailableError('The studio voice could not read this passage.', false);
}

interface DownloadedPaper {
  pdfBytes: ArrayBuffer;
  sourceType: 'pdf' | 'arxiv';
  sourceRef: string;
}

/** Fetches an open-access PDF by its arXiv link or ID, or its PubMed Central ID, such as PMC1234567. */
async function downloadPaper(user: User, ref: string): Promise<DownloadedPaper> {
  const isPmc = /^PMC\d+$/i.test(ref);
  const resp = await fetch(isPmc ? '/api/fetch-open-paper' : '/api/fetch-arxiv', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${await user.getIdToken()}`,
    },
    body: JSON.stringify(isPmc ? { ref } : { input: ref }),
  });
  if (!resp.ok) {
    const errJson = await resp.json().catch(() => ({}));
    throw new Error(errJson.error || `The paper could not be downloaded (${resp.status}).`);
  }
  const pdfBytes = await resp.arrayBuffer();
  if (isPmc) return { pdfBytes, sourceType: 'pdf', sourceRef: ref };
  const arxivId = resp.headers.get('X-Arxiv-Id') || ref;
  return { pdfBytes, sourceType: 'arxiv', sourceRef: arxivId };
}

/** The file of a paper in the library: from where it is published, or else as it was uploaded. */
async function downloadAgain(user: User, paper: PaperDocument): Promise<DownloadedPaper> {
  const { sourceType, sourceRef } = paper;
  if (isPublished(paper)) return downloadPaper(user, sourceRef);
  const file = await uploadOf(user, paper);
  if (isWordFile(file)) throw new NoFileError('Not a PDF.');
  return { pdfBytes: await file.arrayBuffer(), sourceType, sourceRef };
}

/** Whether the paper can be had from where it was published */
const isPublished = ({ sourceType, sourceRef }: PaperDocument) => sourceType === 'arxiv' || /^PMC\d+$/i.test(sourceRef);

/** The PDF or Word file as it was uploaded */
async function uploadOf(user: User, { id, sourceRef }: PaperDocument): Promise<File> {
  const resp = await fetch(`/api/papers/${encodeURIComponent(id)}/original`, { headers: { Authorization: `Bearer ${await user.getIdToken()}` } });
  if (resp.status === 404) throw new NoFileError('The uploaded file was not kept.');
  if (!resp.ok) throw new Error(`The paper could not be downloaded (${resp.status}).`);
  return new File([await resp.arrayBuffer()], sourceRef, { type: resp.headers.get('Content-Type') ?? '' });
}

function describeSaveFailure(err: unknown): string {
  if (err instanceof PicturesUnsavedError) {
    return 'This paper is saved, but some of its pictures are only on this device so far. Smart Paper will save the rest the next time you open it here.';
  }
  return 'This paper is open, but it could not be saved to your library. You can keep listening; import it again later to find it on your other devices.';
}

/** The next paper's opening is prepared when this much of the current one is left. */
const PREPARE_NEXT_MS = 4 * 60_000;
const PREPARE_LENGTH_MS = 60_000;
/** A recommended paper is downloaded when it is next and this much of the current one is left. */
const DOWNLOAD_NEXT_MS = 15 * 60_000;
/** After this many failed downloads something else is wrong, so no more are tried for a while. */
const MAX_FAILED_DOWNLOADS = 3;
const DOWNLOAD_AGAIN_MS = 2 * 60_000;
const PREPARE_AGAIN_MS = 10_000;
/** ElevenLabs voices that the AI speaks with in calls: Sarah, or George where Sarah reads the papers */
const CALL_VOICE = 'EXAVITQu4vr4xnSDxMaL';
const OTHER_CALL_VOICE = 'JBFqnCBsd6RMkjVDRZzb';

/** How long the first screen has the connection to itself, for its pictures and articles */
const LATER_PARTS_MS = 1500;

const START_OF_PAPER: ReadingPosition = { segmentIndex: 0, word: 0, at: 0 };

/** Home shows how far a new paper is, at its top */
function goToProgress(): void {
  go({ screen: 'home' });
  window.scrollTo(0, 0);
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [previewToken, setPreviewToken] = useState<string | null>(() => getActivePreviewToken());
  const route = useRoute();
  const [libraryReady, setLibraryReady] = useState(false);
  /** The library couldn't be loaded, and hasn't been since */
  const [libraryFailed, setLibraryFailed] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  /** What a tap on another paper asked for: to carry on there, or to play it from a passage */
  const [playWhenReady, setPlayWhenReady] = useState<{ from?: number } | null>(null);
  const [papers, setPapers] = useState<PaperDocument[]>([]);
  const [goals, setGoals] = useState<Record<number, number> | null>(null);
  /** `undo` is there for a paper that was marked by hand just now */
  const [finished, setFinished] = useState<{ id: string; byHand?: boolean; undo?: ReadingPatch } | null>(null);
  const [activePaper, setActivePaper] = useState<PaperDocument | null>(null);
  const [activeAudioMap, setActiveAudioMap] = useState<Record<string, PaperAudioRecord>>({});
  const [activeIndex, setActiveIndex] = useState(0);
  const [activeStart, setActiveStart] = useState<ReadingPosition>(START_OF_PAPER);

  const [settings, setSettings] = useState<UserSettings>(loadStoredSettings);
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const openSettings = useCallback(() => setSettingsTab('general'), []);
  const [serverKeys, setServerKeys] = useState<ServerKeyStatus>({
    gemini: false,
    openai: false,
    elevenlabs: false,
  });

  const [compileProgress, setCompileProgress] = useState<CompileProgress>({
    stage: 'idle',
    label: '',
    detail: '',
    percent: 0,
  });
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const problem = useMemo(() => ({ message: errorMessage, tell: setErrorMessage }), [errorMessage]);
  /** For saves that run side by side, so that one failure doesn't hide the other */
  const alsoSay = useCallback(
    (message: string) => setErrorMessage((now) => (!now || now === message ? message : `${now} ${message}`)),
    []
  );
  const [authNotice, setAuthNotice] = useState<{
    message: string;
    showStandaloneLink?: boolean;
  } | null>(null);

  /** Whether the server has said which keys it has. Until then it is asked again whenever the library arrives. */
  const keysKnown = useRef(Promise.resolve(false));
  const askForServerKeys = useCallback(() => {
    const ask = async () => {
      const resp = await fetch('/api/health');
      const { serverKeys: keys } = await resp.json();
      if (keys) setServerKeys(keys);
      return Boolean(keys);
    };
    keysKnown.current = keysKnown.current.then((known) => known || ask().catch(() => false));
  }, []);

  // Normalize 127.0.0.1 -> localhost on initial load for Google Sign-In origin compatibility
  useEffect(() => {
    ensureLocalhostOrigin();
    askForServerKeys();
  }, [askForServerKeys]);

  const verifyOwnerAccess = useCallback(async (candidate: User): Promise<boolean> => {
    try {
      const token = await candidate.getIdToken();
      const resp = await fetch('/api/auth/check', {
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (resp.ok) return true;
      // The server is in trouble, which says nothing about whose account this is
      if (resp.status >= 500) return false;
      const errBody = await resp.json().catch(() => ({}));
      auth.currentUser = null;
      setUser(null);
      setPapers([]);
      setAuthNotice({
        message:
          errBody.error ||
          'This private Smart Paper instance is restricted to the owner account.',
      });
      return false;
    } catch {
      return false;
    }
  }, []);

  const [authResolved, setAuthResolved] = useState(false);
  const onLibraryArrived = useRef<(saved: PaperDocument[]) => void>(() => {});

  // Auth listener + owner-scoped library subscription (strictly gated on verified owner account)
  useEffect(() => {
    let unsubPapers: (() => void) | null = null;
    let unsubGoals: (() => void) | null = null;
    let cancelled = false;
    const unsubAuth = onAuthStateChanged(auth, (nextUser, justOpened) => {
      unsubPapers?.();
      unsubPapers = null;
      unsubGoals?.();
      unsubGoals = null;
      if (!nextUser) {
        setUser(null);
        setGoals(null);
        setAuthResolved(true);
        if (!previewToken) {
          setPapers([]);
          setLibraryReady(true);
        }
        return;
      }
      void (async () => {
        const ok = justOpened || (await verifyOwnerAccess(nextUser));
        if (cancelled) return;
        setAuthResolved(true);
        if (!ok) {
          setLibraryReady(true);
          return;
        }
        setUser(nextUser);
        setAuthNotice(null);
        // On opening, the sign-in can run out between its only check and the library
        let checkOnFailure = justOpened;
        unsubGoals = subscribeReadingGoals(nextUser.uid, setGoals);
        unsubPapers = subscribeUserPapers(
          nextUser.uid,
          (list) => {
            checkOnFailure = false;
            setPapers(list);
            setLibraryReady(true);
            setLibraryFailed(false);
          },
          async () => {
            if (checkOnFailure) {
              await verifyOwnerAccess(nextUser);
              if (cancelled) return;
              if (!auth.currentUser) {
                unsubGoals?.();
                unsubPapers?.();
                setLibraryReady(true);
                return;
              }
            }
            // When the sign-in has run out, AppBanner says so.
            if ((await checkApp()) !== 'signedOut') setLibraryFailed(true);
          },
          (saved) => {
            askForServerKeys();
            onLibraryArrived.current(saved);
          }
        );
      })();
    });
    return () => {
      cancelled = true;
      unsubPapers?.();
      unsubGoals?.();
      unsubAuth();
    };
  }, [askForServerKeys, previewToken, verifyOwnerAccess]);

  // Read-only preview mode loader when visiting `?preview=<token>` (e.g. single-paper share link) without a full session
  useEffect(() => {
    if (!authResolved || !previewToken || user) return;
    let cancelled = false;
    setLibraryReady(false);
    void (async () => {
      try {
        const result = await fetchPreviewPapers(previewToken);
        if (cancelled) return;
        setPapers(result.papers);
        setErrorMessage(null);
        setLibraryReady(true);
        if (result.scope === 'paper' && result.paperId && location.hash === '') {
          go({ screen: 'paper', paperId: result.paperId }, { replace: true });
        }
      } catch (err) {
        if (cancelled) return;
        setPapers([]);
        setErrorMessage(describeFailure(err, 'Preview link is invalid or has been revoked.'));
        setLibraryReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authResolved, previewToken, user]);

  const updateSettings = useCallback((patch: Partial<UserSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const ensureSignedInUser = useCallback(async (): Promise<User | null> => {
    if (auth.currentUser) {
      const ok = await verifyOwnerAccess(auth.currentUser);
      return ok ? auth.currentUser : null;
    }
    if (isEmbeddedWebview()) {
      setAuthNotice({
        message: 'Sign-in popups cannot open inside an embedded preview. Open Smart Paper in a standalone browser tab to sign in and save papers.',
        showStandaloneLink: true,
      });
    }
    const res = await signInWithGoogle();
    if (res.user) {
      const ok = await verifyOwnerAccess(res.user);
      if (!ok) return null;
      setAuthNotice(null);
      return res.user;
    }
    if (res.errorMessage) {
      setAuthNotice({
        message: res.errorMessage,
        showStandaloneLink: res.needsStandaloneBrowser,
      });
    }
    return null;
  }, [verifyOwnerAccess]);

  /** Before a paper is added. Without an answer about the sign-in it says so. */
  const signInToAdd = useCallback(async (): Promise<User | null> => {
    setErrorMessage(null);
    const signedUser = await ensureSignedInUser();
    if (!signedUser && auth.currentUser) setErrorMessage(NO_SIGNAL);
    return signedUser;
  }, [ensureSignedInUser]);

  const handleOpenPaper = useCallback(
    (paper: PaperDocument, start = latestPosition(paper)) => {
      setErrorMessage(null);
      setActivePaper(paper);
      setActiveStart(start);
      setActiveIndex(Math.min(start.segmentIndex, Math.max(0, paper.segments.length - 1)));
    },
    []
  );

  const papersRef = useRef(papers);
  papersRef.current = papers;

  const [queue, changeQueue] = useQueueIds(user?.uid ?? null, () =>
    setErrorMessage('Your queue could not be saved yet. It is kept on this device.')
  );
  const queueRef = useRef(queue);
  queueRef.current = queue;
  const [queueOpen, setQueueOpen] = useState(false);
  const [adding, setAdding] = useState<AddingPaper[]>([]);
  const upNext = useUpNext({
    ownerId: user?.uid ?? null,
    papers,
    queue,
    activeId: activePaper?.id ?? null,
    enabled: Boolean(user) && libraryReady && (Boolean(activePaper) || queueOpen),
    frozen: queueOpen || adding.some((p) => !p.failed),
  });

  // Recommendations downloaded ahead of their turn. They are not in the library until they are played.
  const waiting = useHeldPapers(() => setErrorMessage('This paper could not be added to your library.'));

  const own = useMemo(() => {
    const byId = new Map(papers.map((p) => [p.id, p]));
    return queue.flatMap((entry): QueueItem[] => {
      const ref = refOf(entry);
      const paper = byId.get(entry);
      const waiting = ref === null ? undefined : adding.find((p) => p.ref === ref);
      return paper || waiting ? [{ key: entry, paper, adding: waiting }] : [];
    });
  }, [adding, papers, queue]);
  const queued = useMemo(() => own.flatMap((item) => item.paper ?? []), [own]);
  const recommended = useMemo(
    () =>
      upNext.picks
        .filter((p) => !queue.includes(refEntry(p.ref)) && !(p.paperId && queue.includes(p.paperId)))
        .filter((p) => !p.paperId || p.paperId !== activePaper?.id)
        .map((pick): QueueItem => {
          const now = adding.find((p) => p.ref === pick.ref);
          const held = waiting.held.find((h) => h.paper.id === pick.paperId);
          const paper = papers.find((p) => p.id === pick.paperId) ?? (now && !now.failed ? undefined : held?.paper);
          return { key: refEntry(pick.ref), paper, pick, adding: paper ? undefined : now, isHeld: Boolean(held) };
        }),
    [activePaper?.id, adding, papers, queue, upNext.picks, waiting.held]
  );
  const gaveUp = recommended.filter((item) => item.adding?.failed).length >= MAX_FAILED_DOWNLOADS;
  const nextItem = [...own, ...recommended].find((item) =>
    item.paper ? item.paper.id !== activePaper?.id : !item.adding?.failed && (item.adding || !gaveUp)
  );

  const nextPaper = nextItem?.paper;

  /** The paper to play as soon as it is downloaded */
  const wantedRef = useRef<string | null>(null);
  /** The same, to be said in the queue */
  const [awaited, setAwaited] = useState<string | null>(null);
  const startPaper = useCallback(
    (paper: PaperDocument, segmentIndex?: number) => {
      unlockVoice();
      wantedRef.current = null;
      setAwaited(null);
      const held = waiting.find(paper.id);
      if (held) setFreshPictures(paper.id, held.assets);
      setPlayWhenReady({ from: segmentIndex });
      handleOpenPaper(paper);
    },
    [handleOpenPaper, waiting.find]
  );
  /** Starts a paper from the queue. The reading screen follows along when it shows the current one. */
  const readingId = route.screen === 'read' ? route.paperId : null;
  // A paper opens in the view it was left in, and the next one of the queue goes on in the same view.
  // A link to a passage shows it in the text.
  const [readingView, setReadingView] = useState<PaperView>('read');
  const [wasReading, setWasReading] = useState(false);
  if (wasReading !== Boolean(readingId)) {
    setWasReading(Boolean(readingId));
    if (route.screen === 'read') setReadingView(!route.at && wasLeftInVideo(route.paperId) ? 'video' : 'read');
  }
  useEffect(() => {
    if (readingId) keepLeftInVideo(readingId, readingView === 'video');
  }, [readingId, readingView]);
  const switchTo = useCallback(
    (paper: PaperDocument) => {
      startPaper(paper);
      if (readingId && readingId === activePaper?.id) go({ screen: 'read', paperId: paper.id }, { replace: true });
    },
    [activePaper?.id, readingId, startPaper]
  );

  const handleChangeReading = useCallback((paper: PaperDocument, patch: ReadingPatch) => {
    setErrorMessage(null);
    updatePaperReading(paper.id, patch).then(
      // Without a signal it needs no message: it goes out by itself, like the reading spot
      (saved) => !saved && navigator.onLine && setErrorMessage(KEPT_HERE),
      () => setErrorMessage('That change could not be saved.')
    );
  }, []);

  // Coding agents look at the library through a preview link, and what they open isn't what the reader opened.
  const shownId = route.screen === 'paper' || route.screen === 'read' ? route.paperId : undefined;
  const isOpened = Boolean(user) && !previewToken && papers.some((p) => p.id === shownId);
  useEffect(() => {
    if (isOpened && shownId) updatePaperReading(shownId, { openedAt: Date.now() }).catch(() => {});
  }, [isOpened, shownId]);

  const handleSetGoal = useCallback((year: number, target: number) => {
    if (!auth.currentUser) return;
    setErrorMessage(null);
    saveReadingGoal(auth.currentUser.uid, year, target).catch(() =>
      setErrorMessage('Your goal could not be saved. Check your connection and try again.')
    );
  }, []);

  const { arrived: nextArrived, started: startedNext, dismiss: dismissNext, arrange: arrangeNext } = upNext;
  const handleStarted = useCallback((paperId: string) => {
    if (!auth.currentUser) return;
    changeQueue((q) => dequeue(q, paperId));
    startedNext(paperId);
    void waiting.start(paperId, toDay(new Date()));
    // Recommendations that could not be downloaded get another chance.
    setAdding((list) => {
      const left = list.filter((p) => !p.failed || queueRef.current.includes(refEntry(p.ref)));
      return left.length === list.length ? list : left;
    });
    const paper = papersRef.current.find((p) => p.id === paperId);
    if (!paper || (paper.shelf && paper.shelf !== 'want')) return;
    void updatePaperReading(paperId, moveToShelf(paper, 'reading', toDay(new Date()))).catch(() => {});
  }, [changeQueue, startedNext, waiting.start]);

  /** The finished paper that is followed by one still being looked for or downloaded */
  const waitingAfter = useRef<string | null>(null);
  const isLooking = Boolean(user) && upNext.status === 'loading';
  const handleFinished = useCallback((): boolean => {
    if (!auth.currentUser) return false;
    const finishedPaperId = activePaper?.id;
    const paper = papersRef.current.find((p) => p.id === finishedPaperId);
    if (paper && paper.shelf !== 'read') {
      handleChangeReading(paper, moveToShelf(paper, 'read', toDay(new Date())));
      setFinished({ id: paper.id });
    }
    if (!paper && finishedPaperId) waiting.finish(finishedPaperId, toDay(new Date()));
    if (nextItem?.paper) {
      switchTo(nextItem.paper);
      return true;
    }
    if (!finishedPaperId || (!nextItem && !isLooking)) return false;
    // The player keeps the phone's audio session open in the meantime.
    waitingAfter.current = finishedPaperId;
    return true;
  }, [activePaper?.id, handleChangeReading, isLooking, nextItem, switchTo, waiting.finish]);

  const compilePaper = useCallback(
    async (
      signedUser: User,
      source: DownloadedPaper,
      onProgress: (progress: CompileProgress) => void,
      morePages?: number[]
    ) =>
      (await importTools()).compilePdfIntoPaper({
        ...source,
        ownerId: signedUser.uid,
        idToken: await signedUser.getIdToken(),
        skipBoilerplate: settings.skipBoilerplate,
        morePages,
        onProgress,
      }),
    [settings.skipBoilerplate]
  );

  /** Puts a paper of the library into the project that was chosen when adding it began */
  const putInProject = useRef<(paperId: string, projectId: string | null) => void>(() => {});
  const runCompilationPipeline = useCallback(
    async (bytes: ArrayBuffer, sourceType: 'pdf' | 'arxiv', sourceRef: string, projectId: string | null, upload?: File) => {
      const signedUser = await signInToAdd();
      if (!signedUser) return;

      try {
        const { paper, assets } = upload && isWordFile(upload)
          ? await (await importTools()).compileWordIntoPaper({
              bytes,
              filename: upload.name,
              ownerId: signedUser.uid,
              skipBoilerplate: settings.skipBoilerplate,
              onProgress: setCompileProgress,
            })
          : await compilePaper(signedUser, { pdfBytes: bytes, sourceType, sourceRef }, setCompileProgress);

        // A file from arXiv says which paper it is, and a second copy would have its own reading spot and notes
        const owned = paper.sourceType === 'arxiv' ? ownedCopy(papersRef.current, paper.sourceRef) : undefined;
        if (owned) {
          setCompileProgress({ stage: 'idle', label: '', detail: '', percent: 0 });
          putInProject.current(owned.id, projectId);
          go({ screen: 'paper', paperId: owned.id });
          return;
        }

        setCompileProgress({
          stage: 'done',
          label: 'Paper ready',
          detail: 'Saving it to your library in the background.',
          percent: 100,
        });

        setFreshPictures(paper.id, assets);
        setActivePaper(paper);
        setActiveStart(START_OF_PAPER);
        setActiveIndex(0);
        go({ screen: 'paper', paperId: paper.id });
        setTimeout(
          () => setCompileProgress({ stage: 'idle', label: '', detail: '', percent: 0 }),
          600
        );

        // The paper is already open; a failed save must never take it away
        void saveCompiledPaper(paper, assets, () => {
          putInProject.current(paper.id, projectId);
          if (upload && paper.sourceType !== 'arxiv') void saveOriginal(paper.id, upload);
        }).catch((err) => {
          console.error('Saving the paper failed', err);
          alsoSay(describeSaveFailure(err));
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'This file could not be read.';
        setErrorMessage(msg);
        setCompileProgress({ stage: 'error', label: 'This paper could not be opened', detail: msg, percent: 0 });
      }
    },
    [alsoSay, compilePaper, settings.skipBoilerplate, signInToAdd]
  );

  const handleUploadFile = useCallback(
    async (file: File, projectId: string | null) => {
      const buffer = await file.arrayBuffer();
      await runCompilationPipeline(buffer, 'pdf', file.name, projectId, file);
    },
    [runCompilationPipeline]
  );

  // Downloads one paper at a time, leaving the open paper and what is playing alone.
  const lastDownload = useRef<Promise<unknown>>(Promise.resolve());
  const downloads = useRef(new Map<string, Promise<PaperDocument>>());
  /** Downloads for later use alone, by reference. Asking for the paper takes it off this list, and then it is saved. */
  const aheadOfTurn = useRef(new Set<string>());
  const { hold, save: saveHeld, now: heldNow } = waiting;
  /** Called as soon as an import is in the library, while its pictures are still being sent */
  const onImported = useRef<(ref: string, paper: PaperDocument) => void>(() => {});
  const heldAs = useCallback((id: string) => heldNow().find((h) => withoutVersion(h.ref) === id), [heldNow]);
  /** Brings a paper into the library, or with `ahead` only onto this device, for when its turn comes. */
  const importPaper = useCallback(
    ({ ref, title }: { ref: string; title: string }, { ahead = false } = {}): Promise<PaperDocument> => {
      const id = withoutVersion(ref);
      if (!ahead) aheadOfTurn.current.delete(id);
      const owned = papersRef.current.find((p) => withoutVersion(p.sourceRef) === id);
      const known = owned ? Promise.resolve(owned) : downloads.current.get(id);
      if (known) return known;
      const signedUser = auth.currentUser;
      if (!signedUser) return Promise.reject(new Error('Sign in to add papers.'));
      const held = heldAs(id);
      if (held && ahead) return Promise.resolve(held.paper);
      if (ahead) aheadOfTurn.current.add(id);
      const show = (label: string) =>
        setAdding((list) => list.map((p) => (p.ref === ref ? { ...p, label } : p)));
      const isHere = () => setAdding((list) => list.filter((p) => p.ref !== ref));
      const download = async (): Promise<HeldPaper> => {
        show('Downloading');
        const { paper, assets } = await compilePaper(
          signedUser,
          await downloadPaper(signedUser, ref),
          (progress) => show(progress.label)
        );
        nextArrived(ref, paper.id);
        return hold(ref, paper, assets);
      };
      setAdding((list) => [...list.filter((p) => p.ref !== ref), { ref, title, label: 'Waiting to be added' }]);
      const task = (held ? Promise.resolve() : lastDownload.current).then(async () => {
        try {
          const entry = held ?? (await download());
          if (aheadOfTurn.current.has(id)) {
            isHere();
            return entry.paper;
          }
          show('Saving to your library');
          const { paper, pictures } = await saveHeld(entry);
          setFreshPictures(paper.id, entry.assets);
          changeQueue((q) => arrived(q, ref, paper.id));
          onImported.current(ref, paper);
          // The next download waits for this, so that papers come one at a time
          await pictures;
          isHere();
          return paper;
        } catch (err) {
          console.error('Downloading a paper for the queue failed', err);
          setAdding((list) =>
            list.map((p) => (p.ref === ref ? { ...p, label: 'Could not be added', failed: true } : p))
          );
          throw err;
        } finally {
          aheadOfTurn.current.delete(id);
          downloads.current.delete(id);
        }
      });
      downloads.current.set(id, task);
      lastDownload.current = task.catch(() => {});
      return task;
    },
    [changeQueue, compilePaper, heldAs, hold, nextArrived, saveHeld]
  );
  const handleSubmitArxiv = useCallback(
    async (input: string, projectId: string | null) => {
      const signedUser = await signInToAdd();
      if (!signedUser) return;
      try {
        const arxivId = readArxivId(input) ?? input;
        const id = withoutVersion(arxivId);
        if (downloads.current.has(id) || heldAs(id)) {
          setCompileProgress({ stage: 'reading', label: 'Adding this paper', detail: 'It is on its way to your queue already.', percent: 30 });
          const { id: paperId } = await importPaper({ ref: arxivId, title: `arXiv ${arxivId}` });
          setCompileProgress({ stage: 'idle', label: '', detail: '', percent: 0 });
          putInProject.current(paperId, projectId);
          go({ screen: 'paper', paperId });
          return;
        }
        setCompileProgress({
          stage: 'reading',
          label: 'Downloading arXiv PDF',
          detail: `Fetching ${input}…`,
          percent: 6,
        });
        const file = await downloadPaper(signedUser, input);
        await runCompilationPipeline(file.pdfBytes, file.sourceType, file.sourceRef, projectId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to import arXiv paper.';
        setErrorMessage(msg);
        setCompileProgress({ stage: 'error', label: 'Import failed', detail: msg, percent: 0 });
      }
    },
    [heldAs, importPaper, runCompilationPipeline, signInToAdd]
  );

  /** For papers the reader asked for. A recommendation that fails on its own is passed over quietly. */
  const importRequested = useCallback(
    (wanted: { ref: string; title: string }): Promise<PaperDocument | null> =>
      importPaper(wanted).catch(() => {
        setErrorMessage(`“${wanted.title}” could not be added to your queue. Try again in a moment.`);
        return null;
      }),
    [importPaper]
  );
  /** The article from Home that opens as soon as its text is in the library */
  const [opening, setOpening] = useState<Article | null>(null);
  const openingRef = useRef<string | null>(null);
  const openIfAwaited = useCallback((ref: string, paperId: string) => {
    if (!openingRef.current || withoutVersion(openingRef.current) !== withoutVersion(ref)) return;
    openingRef.current = null;
    setOpening(null);
    go({ screen: 'paper', paperId });
  }, []);
  /** The project that papers being imported go into, by arXiv number */
  const joining = useRef(new Map<string, string>());
  const joinProject = (ref: string, paperId: string) => {
    const id = withoutVersion(ref);
    putInProject.current(paperId, joining.current.get(id) ?? null);
    joining.current.delete(id);
  };
  onImported.current = (ref, paper) => {
    openIfAwaited(ref, paper.id);
    joinProject(ref, paper.id);
    if (wantedRef.current === ref) switchTo(paper);
  };
  const openArticle = useCallback(
    (article: Article) => {
      openingRef.current = article.ref;
      setOpening(article);
      importPaper(article).then(
        // One that was in the library already
        ({ id }) => openIfAwaited(article.ref, id),
        // The sheet says so
        () => {}
      );
    },
    [importPaper, openIfAwaited]
  );
  const closeOpening = useCallback(() => {
    openingRef.current = null;
    setOpening(null);
  }, []);

  const [added, setAdded] = useState<AddedPapers | null>(null);
  const addSeveral = useCallback(
    async (ids: string[], projectId: string | null) => {
      setAdded(null);
      if (!(await signInToAdd())) return;
      const failed: string[] = [];
      for (const [i, id] of ids.entries()) {
        setCompileProgress({
          stage: 'reading',
          label: `Adding paper ${i + 1} of ${ids.length}`,
          detail: `arXiv ${id}`,
          percent: Math.round((i / ids.length) * 100),
        });
        if (projectId) joining.current.set(withoutVersion(id), projectId);
        try {
          const paper = await importPaper({ ref: id, title: `arXiv ${id}` });
          // One that was in the library already
          joinProject(id, paper.id);
        } catch {
          joining.current.delete(withoutVersion(id));
          failed.push(id);
        }
      }
      setCompileProgress({ stage: 'idle', label: '', detail: '', percent: 0 });
      if (failed.length < ids.length) {
        setAdded({
          count: ids.length - failed.length,
          to: projectId ? { screen: 'project', projectId } : { screen: 'shelf', shelf: 'want' },
        });
      }
      if (failed.length > 0) {
        setErrorMessage(`${failed.join(', ')} could not be added. Check the ${failed.length > 1 ? 'numbers' : 'number'}, or try again in a moment.`);
      }
    },
    [importPaper, signInToAdd]
  );
  const handleQueueByRef = useCallback(
    (wanted: { ref: string; title: string }) => {
      if (!auth.currentUser) return;
      const id = withoutVersion(wanted.ref);
      const owned = papersRef.current.find((p) => withoutVersion(p.sourceRef) === id);
      changeQueue((q) => enqueue(q, owned ? owned.id : refEntry(wanted.ref)));
      void importRequested(wanted);
    },
    [changeQueue, importRequested]
  );

  // Recorded audio for one passage: the sample's own files, this browser's cache, the library, or the studio voice
  const { find: findHeld } = waiting;
  const fetchPassageAudio = useCallback(
    async (paper: PaperDocument, segmentIndex: number, isAwaited: boolean): Promise<PaperAudioRecord> => {
      const seg = paper.segments[segmentIndex];
      if (!seg) throw new AudioUnavailableError('This passage does not exist.', false);
      if (paper.isSample) return loadSampleAudio(paper.id, seg);

      const user = auth.currentUser;
      if (!user) throw new AudioUnavailableError('Sign in to use the studio voice.', false);

      const voice = readingVoiceFor(paper, settings, serverKeys);
      if (!voice) throw new AudioUnavailableError('This paper is read by the device voice.', false);
      const key = audioCacheKey(paper.id, seg.id, voice.voiceId);
      const localCached = await getCachedAudioLocal(key);
      if (localCached?.audioBase64) return localCached;

      try {
        // The library has nothing of a paper that isn't in it
        const saved = findHeld(paper.id) ? undefined : (await loadSavedAudio(paper.id, voice.voiceId))[seg.id];
        const complete = saved && (await withSound(saved));
        if (complete) return complete;
      } catch {
        // Making it again would cost credit, so wait for the library instead
        throw new AudioUnavailableError('No connection to your saved audio.', true);
      }

      if (!voice.canMake) throw new AudioUnavailableError('The studio voice has no key on this device.', false);
      const isFish = voice.service === 'fish';
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (isFish && settings.openrouterApiKey) headers['x-openrouter-key'] = settings.openrouterApiKey;
      if (!isFish && settings.elevenLabsApiKey) headers['x-elevenlabs-key'] = settings.elevenLabsApiKey;

      let resp: Response;
      try {
        headers.Authorization = `Bearer ${await user.getIdToken()}`;
        resp = await fetch(`/api/tts/${voice.service}`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            text: seg.spokenText,
            voiceId: voice.voiceId,
            modelId: voice.modelId,
            // With these the server saves it before it answers. A listener who is waiting gets it sooner without,
            // and a paper that isn't in the library yet has nowhere to save it.
            ...(isAwaited || findHeld(paper.id) ? {} : { paperId: paper.id, segmentId: seg.id }),
            previousText: paper.segments[segmentIndex - 1]?.spokenText || '',
            nextText: paper.segments[segmentIndex + 1]?.spokenText || '',
            glossary: paper.pronunciationGlossary || [],
          }),
        });
      } catch {
        throw new AudioUnavailableError('No connection to the studio voice.', true);
      }
      if (!resp.ok) {
        const body = await resp.json().catch(() => ({}));
        if (isFish && body.error) throw new AudioUnavailableError(body.error, Boolean(body.temporary));
        throw describeVoiceFailure(resp.status, String(body.error || ''));
      }

      const data = await resp.json();
      const record: PaperAudioRecord = {
        ownerId: user.uid,
        paperId: paper.id,
        segmentId: seg.id,
        voiceId: voice.voiceId,
        modelId: voice.modelId,
        mimeType: data.mimeType || 'audio/mpeg',
        audioBase64: data.audioBase64,
        durationMs: data.durationMs || seg.estimatedDurationMs,
        wordTimings: Array.isArray(data.wordTimings) ? data.wordTimings : [],
        createdAt: Date.now(),
      };
      void setCachedAudioLocal(key, record);
      const held = findHeld(paper.id);
      if (held) held.audio.push(record);
      else if (data.saved?.id) void noteSavedAudio(record, data.saved.id);
      else void savePaperAudioChunk(record).catch(() => {});
      return record;
    },
    [findHeld, serverKeys, settings]
  );
  // A paper can start while its opening is still being prepared, and must not ask for the same passage twice.
  const passagesUnderWay = useRef(new Map<string, Promise<PaperAudioRecord>>());
  const loadPassageAudio = useCallback(
    (paper: PaperDocument, segmentIndex: number, isAwaited = false): Promise<PaperAudioRecord> => {
      const key = `${paper.id}|${segmentIndex}|${readingVoiceFor(paper, settings, serverKeys)?.voiceId}`;
      const known = passagesUnderWay.current.get(key);
      if (known) return known;
      const passage = fetchPassageAudio(paper, segmentIndex, isAwaited).finally(() => passagesUnderWay.current.delete(key));
      passagesUnderWay.current.set(key, passage);
      return passage;
    },
    [fetchPassageAudio, serverKeys, settings]
  );

  const activePaperId = useRef<string | null>(null);
  activePaperId.current = activePaper?.id ?? null;
  const handleLoadAudio = useCallback(
    async (segmentIndex: number, isAwaited: boolean): Promise<PaperAudioRecord> => {
      if (!activePaper) throw new AudioUnavailableError('No paper is open.', false);
      const record = await loadPassageAudio(activePaper, segmentIndex, isAwaited);
      // Passages are numbered alike in every paper, so late audio must not reach the next one.
      if (activePaperId.current === activePaper.id) {
        setActiveAudioMap((prev) => ({ ...prev, [record.segmentId]: record }));
      }
      return record;
    },
    [activePaper, loadPassageAudio]
  );

  const isPreview = Boolean(previewToken && !user);

  // arXiv and PubMed Central papers can be downloaded again, so their pictures are never lost for good.
  const restorePictures = useCallback(
    async (paper: PaperDocument): Promise<PaperAssetRecord[]> => {
      const signedUser = auth.currentUser;
      if (!signedUser || !isPublished(paper)) return [];
      const again = await compilePaper(signedUser, await downloadPaper(signedUser, paper.sourceRef), () => {}, pagesNeeded(paper));
      return picturesThatFit(paper, again.paper, again.assets);
    },
    [compilePaper]
  );
  const pictures = usePaperPictures(activePaper, {
    userId: user?.uid ?? null,
    previewToken,
    restore: user ? restorePictures : undefined,
  });

  // The rest of the app follows once the first screen has what it shows.
  const canAdd = Boolean(user);
  useEffect(() => {
    if (!libraryReady) return;
    const timer = window.setTimeout(() => void fetchLaterParts(canAdd), LATER_PARTS_MS);
    return () => window.clearTimeout(timer);
  }, [canAdd, libraryReady]);

  // Pictures whose saving was cut short are saved as soon as that works again.
  const userId = user?.uid;
  useEffect(() => {
    if (!userId) return;
    const save = () => void saveHeldPictures(userId).catch((err) => console.warn('Some pictures are not saved yet', err));
    save();
    const onVisible = () => document.visibilityState === 'visible' && save();
    window.addEventListener('online', save);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('online', save);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId]);

  const activeVoice = activePaper && !activePaper.isSample ? readingVoiceFor(activePaper, settings, serverKeys) : null;
  const canRecord = !isPreview && Boolean(activeVoice?.canMake);

  // What the library already has of this paper in this voice. The rest is made when it is played.
  const audioOf = `${activePaper?.id}|${activePaper?.edition}|${activeVoice?.voiceId}`;
  useEffect(() => {
    setActiveAudioMap({});
    const [paperId, voiceId] = [activePaper?.id, activeVoice?.voiceId];
    if (!paperId || !voiceId || !userId) return;
    let isCurrent = true;
    loadSavedAudio(paperId, voiceId, true)
      .then((saved) => {
        // Passages played in the meantime already have their sound
        if (isCurrent) setActiveAudioMap((played) => ({ ...saved, ...played }));
      })
      .catch((err) => console.warn('Stored audio could not be loaded', err));
    return () => {
      isCurrent = false;
    };
  }, [audioOf, userId]);
  // Passages are numbered alike in every paper, so none may slip in from the last paper or voice.
  const audioMap = useMemo(() => {
    const [paperId, voiceId] = [activePaper?.id, activePaper?.isSample ? 'sample' : activeVoice?.voiceId];
    return Object.fromEntries(Object.entries(activeAudioMap).filter(([, r]) => r.paperId === paperId && r.voiceId === voiceId));
  }, [activeAudioMap, activePaper?.id, activePaper?.isSample, activeVoice?.voiceId]);
  /** The explainer film, while it is on the screen instead of the paper */
  const [stage, setStage] = useState<FilmGuide | null>(null);
  const film = stage && stage.paperId === activePaper?.id ? stage : null;
  const canRecordHere = Boolean(activePaper?.isSample || canRecord);
  const voiceKey = activePaper?.isSample
    ? 'sample'
    : isPreview
      ? 'preview-speech'
      : activeVoice
        ? `${activeVoice.voiceId}|${activeVoice.modelId}|${activeVoice.service === 'fish' ? settings.openrouterApiKey : settings.elevenLabsApiKey}`
        : 'device';
  const player = usePaperPlayer({
    paper: activePaper,
    start: activeStart,
    audioMap,
    rate: settings.playbackRate,
    recorded: canRecordHere,
    voiceKey,
    loadAudio: handleLoadAudio,
    onSegmentChange: setActiveIndex,
    onFinish: handleFinished,
    isCurrent: !film,
  });
  const { arrived: libraryArrived, write: writeSpot } = useKeptSpot(player, activePaper, Boolean(user));
  onLibraryArrived.current = libraryArrived;

  // Papers from before the reading was made better can be read again, and keep their spot and notes.
  const readHere = useRef<string | null>(null);
  const readAgain = useReadAgain({
    read: async (paper, chosen, onProgress) => {
      const signedUser = auth.currentUser;
      if (!signedUser) throw new Error('Sign in to read this paper again.');
      const file = chosen ?? (isPublished(paper) ? undefined : await uploadOf(signedUser, paper));
      if (file && isWordFile(file)) {
        return (await importTools()).compileWordIntoPaper({
          bytes: await file.arrayBuffer(),
          filename: file.name,
          ownerId: signedUser.uid,
          skipBoilerplate: settings.skipBoilerplate,
          onProgress,
        });
      }
      const source = file ? { pdfBytes: await file.arrayBuffer(), sourceType: 'pdf' as const, sourceRef: paper.sourceRef } : await downloadPaper(signedUser, paper.sourceRef);
      return compilePaper(signedUser, source, onProgress);
    },
    onSaving: () => void writeSpot(),
    onSaved: (paper, file) => {
      readHere.current = paper.id;
      if (file) void saveOriginal(paper.id, file);
    },
  });

  // Pressing play moves a paper to the Reading shelf.
  const activeId = activePaper?.id;
  useEffect(() => {
    if (!player || !activeId) return;
    let wasPlaying = false;
    return player.subscribe(() => {
      const { isPlaying } = player.getSnapshot();
      if (isPlaying && !wasPlaying) handleStarted(activeId);
      wasPlaying = isPlaying;
    });
  }, [activeId, handleStarted, player]);

  // Downloads the recommended paper that is next once its turn comes near. The others stay online.
  const toDownload = nextItem && !nextItem.paper && !nextItem.adding ? nextItem.pick : undefined;
  useOldTables({
    enabled: Boolean(user) && libraryReady,
    papers,
    openPaperId: activePaper?.id,
    isPlaying: () => Boolean(player?.getSnapshot().isPlaying),
    getIdToken: () => (auth.currentUser as User).getIdToken(),
    download: (paper) => downloadAgain(auth.currentUser as User, paper),
  });
  usePublished({
    enabled: Boolean(user) && libraryReady,
    papers,
    isPlaying: () => Boolean(player?.getSnapshot().isPlaying),
    getIdToken: () => (auth.currentUser as User).getIdToken(),
    download: (paper) => downloadAgain(auth.currentUser as User, paper),
  });

  const latestDownload = useRef(toDownload);
  latestDownload.current = toDownload;
  useEffect(() => {
    if (!player || !toDownload?.ref) return;
    let done = false;
    const check = () => {
      if (done || !latestDownload.current || !player.getSnapshot().isPlaying || !navigator.onLine) return;
      const { currentMs, totalMs } = player.getTimeline();
      if (totalMs - currentMs > DOWNLOAD_NEXT_MS) return;
      done = true;
      // When this fails, the recommendation after it becomes the next one.
      importPaper(latestDownload.current, { ahead: true }).catch(() => {});
    };
    check();
    return player.subscribe(check);
  }, [importPaper, player, toDownload?.ref]);

  // A tunnel can make several downloads fail in a row, and the queue must not stop for that.
  useEffect(() => {
    if (!gaveUp) return;
    const again = () => setAdding((list) => list.filter((p) => !p.failed || queueRef.current.includes(refEntry(p.ref))));
    const timer = window.setTimeout(again, DOWNLOAD_AGAIN_MS);
    window.addEventListener('online', again);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('online', again);
    };
  }, [gaveUp]);

  // The last paper ended before the next one was ready.
  useEffect(() => {
    if (!waitingAfter.current) return;
    const { currentMs, totalMs } = player?.getTimeline() ?? { currentMs: 0, totalMs: 1 };
    const stillWaiting = waitingAfter.current === activeId && player?.getSnapshot().isPlaying && currentMs >= totalMs;
    if (stillWaiting && !nextPaper && (nextItem || isLooking)) return;
    waitingAfter.current = null;
    if (!stillWaiting) return;
    if (nextPaper) switchTo(nextPaper);
    else player.pause();
  }, [activeId, isLooking, nextItem, nextPaper, player, switchTo]);

  // Has the next paper's opening on the device before it is needed, so a weak signal can't stop the queue.
  const nextStart = nextPaper ? resumeIndex(nextPaper) : 0;
  const canRecordNext = Boolean(!isPreview && nextPaper && readingVoiceFor(nextPaper, settings, serverKeys)?.canMake);
  const latestNext = useRef(nextPaper);
  latestNext.current = nextPaper;
  useEffect(() => {
    if (!player || !nextPaper?.id || !canRecordNext) return;
    let done = false;
    let cancelled = false;
    let timer = 0;
    const prepare = async (paper: PaperDocument) => {
      let ready = 0;
      for (let i = nextStart; i < paper.segments.length && ready < PREPARE_LENGTH_MS && !cancelled; i++) {
        ready += (await loadPassageAudio(paper, i)).durationMs;
      }
    };
    const check = () => {
      if (done || !player.getSnapshot().isPlaying || !latestNext.current) return;
      const { currentMs, totalMs } = player.getTimeline();
      if (totalMs - currentMs > PREPARE_NEXT_MS) return;
      done = true;
      prepare(latestNext.current).catch((err) => {
        // Passages that are missing when their turn comes are fetched then, which is heard as a pause.
        if (!cancelled && err instanceof AudioUnavailableError && err.temporary) {
          timer = window.setTimeout(() => {
            done = false;
            check();
          }, PREPARE_AGAIN_MS);
        }
      });
    };
    check();
    const unsubscribe = player.subscribe(check);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [canRecordNext, loadPassageAudio, nextPaper?.id, nextStart, player]);

  const askKeys = useMemo(
    (): Record<string, string> => ({
      ...(settings.openrouterApiKey && { 'x-openrouter-key': settings.openrouterApiKey }),
      ...(settings.geminiApiKey && { 'x-gemini-key': settings.geminiApiKey }),
      ...(settings.openaiApiKey && { 'x-openai-key': settings.openaiApiKey }),
    }),
    [settings.geminiApiKey, settings.openaiApiKey, settings.openrouterApiKey]
  );
  const voiceKeys = useMemo(
    (): Record<string, string> => ({
      ...(settings.elevenLabsApiKey && { 'x-elevenlabs-key': settings.elevenLabsApiKey }),
      ...(settings.openrouterApiKey && { 'x-openrouter-key': settings.openrouterApiKey }),
    }),
    [settings.elevenLabsApiKey, settings.openrouterApiKey]
  );
  const canAsk = Boolean(Object.keys(askKeys).length || serverKeys.openrouter || serverKeys.gemini || serverKeys.openai);

  const projects = useProjects(user?.uid ?? null, () =>
    alsoSay('That change to your project could not be saved. Check your connection and try again.')
  );
  const openProject = route.screen === 'project' ? projects.projects.find((p) => p.id === route.projectId) : undefined;
  putInProject.current = (paperId, projectId) => {
    const project = projects.projects.find((p) => p.id === projectId);
    if (project && !project.paperIds.includes(paperId)) projects.setPaper(project, paperId, true);
  };

  const research = useResearch({
    ownerId: isPreview ? null : (user?.uid ?? null),
    isNeeded: ['read', 'project', 'research'].includes(route.screen),
    provider: settings.llmProvider,
    keys: askKeys,
  });
  const found = useFoundPapers({
    papers: () => papersRef.current,
    importOpen: importPaper,
    compile: async (file, onProgress) => {
      const signedUser = await ensureSignedInUser();
      if (!signedUser) throw new Error('Sign in to add papers.');
      return compilePaper(signedUser, { pdfBytes: await file.arrayBuffer(), sourceType: 'pdf', sourceRef: file.name }, onProgress);
    },
    save: async (paper, assets, file) => {
      await saveCompiledPaper(paper, assets).catch((err) => {
        throw new Error(describeSaveFailure(err));
      });
      if (paper.sourceType !== 'arxiv') void saveOriginal(paper.id, file);
    },
    putInProject: (paperId, projectId) => putInProject.current(paperId, projectId),
    link: research.link,
  });
  const openResearch = route.screen === 'research' ? research.runs.find((r) => r.id === route.researchId) : undefined;
  /** Where the papers of a search go, once the reader chose. Before that it is the project that the search came from. */
  const [foundInto, setFoundInto] = useState<Record<string, string | null>>({});
  const projectFor = ({ id, paperId, projectId }: Research) =>
    projects.projects.find((p) => (id in foundInto ? p.id === foundInto[id] : p.id === projectId || (paperId && p.paperIds.includes(paperId)))) ?? null;
  const intoOfSearch = (openResearch && projectFor(openResearch)?.id) ?? null;

  // Kept here, above the reading screen, because the play bar, the page and calls all use it
  const notebook = useNotebook(
    activePaper?.id ?? '',
    editionOf(activePaper ?? {}),
    Boolean(user) && papers.some((p) => p.id === activePaper?.id)
  );
  const literature: Literature = {
    research,
    found,
    papers,
    canAsk,
    onOpenSettings: openSettings,
    projectFor,
    remove: async (id) => {
      await research.remove(id);
      const asked = notebook.exchanges.find((e) => e.id === id);
      if (asked) await notebook.removeExchange(asked);
    },
  };
  const saveSpokenNote = async ({ id = crypto.randomUUID(), spot, ...written }: NoteToSave, callId: string) => {
    if (!activePaper) return null;
    await notebook.save({ ...noteHere(activePaper, spot), ...written, id, via: 'call', callId });
    return id;
  };
  const call = useCallHost({
    film,
    paper: activePaper,
    player,
    notebook,
    papers,
    pictures,
    headers: voiceKeys,
    voice: {
      // Where ElevenLabs reads the paper, the AI should not sound the same
      voiceId: settings.elevenLabsVoiceId === CALL_VOICE ? OTHER_CALL_VOICE : CALL_VOICE,
      // Fish speaks wherever it reads, so an answer about a Word file doesn't go to it either
      fishVoiceId: activePaper && readingVoiceFor(activePaper, settings, serverKeys)?.service === 'fish' ? settings.fishVoiceId : undefined,
    },
    isReady: Boolean(settings.openrouterApiKey || serverKeys.openrouter),
    saveNote: saveSpokenNote,
  });
  const [sentQuestions, setSentQuestions] = useState<Sent[]>([]);
  const openSource = ({ paperId, at, url }: ExchangeSource) => {
    if (url) window.open(url, '_blank', 'noopener');
    else if (paperId) go({ screen: 'read', paperId, at });
    if (!url) call.show(null);
  };
  const { removeExchange } = call;
  const conversation = useMemo(
    () => ({
      ...notebook,
      exchanges: notebook.conversation,
      removeExchange: async (e: Exchange) => (e.callId ? removeExchange(e) : notebook.removeExchange(e)),
    }),
    [notebook, removeExchange]
  );

  const chatDoor = useChatDoor(route.screen === 'read' ? activePaper?.id : undefined, route.screen === 'research');
  const annotations = useAnnotations({
    paper: route.screen === 'read' ? activePaper : null,
    library: user && libraryReady ? papers : null,
    notebook,
    player: film ?? player,
    voiceKeys,
  });
  useNewText({
    paper: activePaper,
    papers,
    player,
    readHere,
    isBusy: () => Boolean(film || annotations.recording || call.active),
    write: writeSpot,
    open: (paper, start, play) => {
      handleOpenPaper(paper, start);
      if (play) setPlayWhenReady({});
    },
  });

  // One microphone at a time: a call ends the voice note that is being spoken, and that is saved
  const { stopSpeaking } = annotations;
  const callAfterNote = useMemo(
    () => ({
      ...call,
      toggle: () => {
        stopSpeaking();
        call.toggle();
      },
    }),
    [call, stopSpeaking]
  );
  const readers = useReaders({ enabled: Boolean(user), provider: settings.llmProvider, keys: askKeys });
  // From a paper's own page on, so that the first notes are there when the reading starts
  const labs = useLabs({
    paper: 'paperId' in route && route.paperId === activePaper?.id ? activePaper : null,
    notebook,
    readers,
    settings,
    onChange: updateSettings,
    keys: askKeys,
    hasKey: canAsk,
  });
  // Drawn in the play bar, and in the video view's own controls when it fills a phone's screen
  const callControls = {
    button: <CallButton className="pb-tool" />,
    live: call.active || call.problem ? <CallPanel /> : undefined,
  };
  // One of the two holds the microphone
  const voiceNote = annotations.enabled && !call.active
    ? {
        button: <VoiceNoteButton annotations={annotations} />,
        live: annotations.recording && <VoiceNoteStrip annotations={annotations} recording={annotations.recording} />,
      }
    : undefined;

  const handleAskQuestion = useCallback(
    async (questionText: string, askedAt: number, foundIn?: string): Promise<{ exchange: Exchange; note?: PaperNote }> => {
      if (!activePaper) throw new Error('No paper is open.');
      if (!navigator.onLine) throw new Error(NO_SIGNAL);
      const signedUser = await ensureSignedInUser();
      if (!signedUser) throw new Error(auth.currentUser ? NO_SIGNAL : 'Sign in to ask questions about this paper.');
      const idToken = await signedUser.getIdToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      };
      Object.assign(headers, askKeys);

      const windowSegs = activePaper.segments.slice(
        Math.max(0, askedAt - 2),
        Math.min(activePaper.segments.length, askedAt + 3)
      );
      const passages = windowSegs.map((s) => `[${s.chapterTitle}] ${s.displayText}`).join('\n');
      const surroundingContext = film ? `${film.describe()}\n\n${passages}` : passages;

      const resp = await fetch('/api/ask', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          question: questionText,
          paperId: activePaper.isSample ? undefined : activePaper.id,
          segmentIndex: askedAt,
          edition: activePaper.edition,
          paperTitle: activePaper.title,
          currentSegment: activePaper.segments[askedAt],
          symbolRegistry: activePaper.symbolRegistry,
          surroundingContext,
          foundIn,
          provider: settings.llmProvider,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || 'Could not answer your question.');
      }
      // Without a saved copy, as for the sample, the answer lasts until the paper is closed
      const unsaved = (): Exchange => ({
        id: crypto.randomUUID(),
        model: '',
        paperId: activePaper.id,
        segmentIndex: askedAt,
        question: questionText,
        answer: data.answer,
        createdAt: Date.now(),
      });
      return { exchange: data.exchange ?? unsaved(), note: data.note };
    },
    [activePaper, askKeys, ensureSignedInUser, film, settings.llmProvider]
  );

  const handleDeletePaper = useCallback(
    async (paper: PaperDocument) => {
      if (!auth.currentUser) return;
      const loss = paper.shelf === 'read' ? ' It will no longer count in your reading challenge.' : '';
      if (!window.confirm(`Delete "${paper.title}" from your library? Your notes and questions on it are deleted too.${loss}`)) return;
      try {
        await deletePaperCascade(auth.currentUser.uid, paper.id);
        changeQueue((q) => dequeue(q, paper.id));
        startedNext(paper.id);
        if (activePaper?.id === paper.id) {
          setActivePaper(null);
        }
        go({ screen: 'library' }, { replace: true });
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to delete paper.');
      }
    },
    [activePaper?.id, changeQueue, startedNext]
  );

  // The paper named in the address: one from the library, the open one while it is being saved, or the sample.
  const routePaperId = 'paperId' in route ? route.paperId : null;
  const routePaper = useMemo(() => {
    if (!routePaperId) return null;
    const known = [...papers, ...(activePaper ? [activePaper] : []), SAMPLE_PAPER];
    return known.find((p) => p.id === routePaperId) ?? null;
  }, [activePaper, papers, routePaperId]);

  // Opening the reading screen by its address opens the paper too.
  const mustOpen = route.screen === 'read' && routePaper && routePaper.id !== activePaper?.id;
  useEffect(() => {
    if (mustOpen) handleOpenPaper(routePaper);
  }, [handleOpenPaper, mustOpen, routePaper]);

  // A new paper has no player until the next render, so the tap that asked for sound waits here.
  useEffect(() => {
    if (!player || !playWhenReady) return;
    setPlayWhenReady(null);
    if (playWhenReady.from !== undefined) player.seekTo(playWhenReady.from);
    // A paper that was heard to the end starts over
    else if (activePaper && paperProgress({ ...activePaper, position: activeStart }, activeStart.segmentIndex).state === 'finished') {
      player.goTo(START_OF_PAPER);
    }
    player.play();
  }, [activePaper, activeStart, player, playWhenReady]);

  const handleListen = useCallback(
    (paper: PaperDocument, segmentIndex?: number) => {
      if (player && activePaper?.id === paper.id) {
        if (segmentIndex === undefined) player.toggle();
        else {
          player.seekTo(segmentIndex);
          player.play();
        }
        return;
      }
      startPaper(paper, segmentIndex);
    },
    [activePaper, player, startPaper]
  );

  const nowPlaying = useMemo(
    () => ({ paperId: activePaper?.id ?? null, player, onListen: handleListen }),
    [activePaper, handleListen, player]
  );

  const finishByHand = useCallback(
    (paper: PaperDocument) => {
      if (shelfOf(paper) === 'read') return setFinished({ id: paper.id, byHand: true });
      const patch = moveToShelf(paper, 'read', toDay(new Date()));
      handleChangeReading(paper, patch);
      setFinished({ id: paper.id, byHand: true, undo: undoOf(paper, patch) });
    },
    [handleChangeReading]
  );
  const reading = useMemo(
    () => ({ papers, goals: goals ?? {}, hasGoals: goals !== null, onChange: handleChangeReading, onSetGoal: handleSetGoal, onFinish: user ? finishByHand : undefined }),
    [finishByHand, goals, handleChangeReading, handleSetGoal, papers, user]
  );
  const playItem = useCallback(
    (item: QueueItem) => {
      if (item.paper) {
        if (item.paper.id === activePaper?.id) handleListen(item.paper);
        else switchTo(item.paper);
        return;
      }
      const wanted = item.pick ?? item.adding;
      if (!wanted) return;
      wantedRef.current = wanted.ref;
      setAwaited(wanted.ref);
      unlockVoice();
      void importRequested(wanted).then((paper) => {
        setAwaited((ref) => (ref === wanted.ref ? null : ref));
        if (paper && wantedRef.current === wanted.ref) latestSwitch.current(paper);
      });
    },
    [activePaper?.id, handleListen, importRequested, switchTo]
  );
  // A download takes a while, and by then another paper or screen may be open.
  const latestSwitch = useRef(switchTo);
  latestSwitch.current = switchTo;

  const retryItem = useCallback(
    (item: QueueItem) => {
      const wanted = item.pick ?? item.adding;
      if (wanted) void importRequested(wanted);
    },
    [importRequested]
  );
  const removeItem = useCallback(
    (item: QueueItem) => {
      changeQueue((q) => dequeue(q, item.key));
      const ref = refOf(item.key);
      if (ref !== null) {
        dismissNext(ref);
        waiting.drop(ref);
      }
    },
    [changeQueue, dismissNext, waiting.drop]
  );
  const moveItem = useCallback(
    (key: string, to: number) => {
      const before = { own: own.map((item) => item.key), recommended: recommended.map((item) => item.key) };
      const from = [...before.own, null, ...before.recommended].indexOf(key);
      const after = rearrange(before, from, to);
      const picked = recommended.filter((item) => after.own.includes(item.key));
      const inLibraryAs = (item?: QueueItem) => (item?.isHeld ? undefined : item?.paper?.id);
      // Rows are counted without deleted papers, so the queue is saved without them too.
      changeQueue(() => after.own.map((entry) => inLibraryAs(picked.find((item) => item.key === entry)) ?? entry));
      if (after.recommended.join() !== before.recommended.join() && !picked.length) {
        arrangeNext(after.recommended.flatMap((entry) => refOf(entry) ?? []));
      }
      for (const { paper, pick, isHeld } of picked) if (pick && (!paper || isHeld)) void importRequested(pick);
    },
    [arrangeNext, changeQueue, importRequested, own, recommended]
  );
  const { status: nextStatus, retry: retryNext } = upNext;
  const queueValue = useMemo(
    () => ({
      enabled: Boolean(user),
      papers: queued,
      own,
      recommended,
      recommendations: { status: nextStatus, retry: retryNext },
      adding,
      awaited,
      has: (paperId: string) => queue.includes(paperId),
      toggle: (paper: PaperDocument) =>
        changeQueue((q) => (q.includes(paper.id) ? dequeue(q, paper.id) : enqueue(q, paper.id))),
      addByRef: handleQueueByRef,
      open: openArticle,
      play: playItem,
      retry: retryItem,
      remove: removeItem,
      move: moveItem,
      clear: () => changeQueue(() => []),
      openSheet: () => setQueueOpen(true),
    }),
    [
      adding,
      awaited,
      changeQueue,
      handleQueueByRef,
      moveItem,
      nextStatus,
      openArticle,
      own,
      playItem,
      queue,
      queued,
      recommended,
      removeItem,
      retryItem,
      retryNext,
      user,
    ]
  );
  const finishedPaper = papers.find((p) => p.id === finished?.id);
  /** The paper that plays on after it. The sheet would hide its player, so then a strip asks for the rating. */
  const followedBy = activePaper && !finished?.byHand && activePaper.id !== finished?.id ? activePaper : null;
  const [finishOpen, setFinishOpen] = useState(false);
  const closeFinished = useCallback(() => {
    setFinished(null);
    setFinishOpen(false);
  }, []);

  const handleSignOut = useCallback(() => {
    setSettingsTab(null);
    setActivePaper(null);
    setSentQuestions([]);
    waiting.clear();
    forgetSuggestions();
    forgetCloseness();
    forgetUpNext();
    forgetFeed();
    forgetTopics();
    forgetHeldCalls();
    forgetUnsent();
    forgetLeftInVideo();
    go({ screen: 'home' });
    void Promise.all([forgetHeldPictures(), forgetKeptNotes(), forgetPaperTexts(), forgetCachedAudio()]).then(signOutUser);
  }, [waiting.clear]);

  const importArxiv = useCallback(
    (input: string, projectId: string | null = null) => {
      const ids = readArxivIds(input);
      if (ids.length > 1) {
        goToProgress();
        void addSeveral(ids, projectId);
        return;
      }
      const owned = ownedCopy(papersRef.current, ids[0] ?? input);
      if (owned) {
        putInProject.current(owned.id, projectId);
        go({ screen: 'paper', paperId: owned.id });
        return;
      }
      goToProgress();
      void handleSubmitArxiv(ids[0] ?? input, projectId);
    },
    [addSeveral, handleSubmitArxiv]
  );
  const uploadFile = useCallback(
    (file: File, projectId: string | null = null) => {
      goToProgress();
      void handleUploadFile(file, projectId);
    },
    [handleUploadFile]
  );

  const isAdding = !['idle', 'done', 'error'].includes(compileProgress.stage);
  const isReading = route.screen === 'read';
  // Shelves and the challenge belong to a signed-in reader. Anyone else sees the plain pages.
  const canTrack = Boolean(user) || !libraryReady;
  // Without the library there is nothing to show, but it must not look as if the papers are gone.
  const noLibrary = libraryFailed && !libraryReady && Boolean(user) && !(isReading && routePaper);
  const isShelf = ['shelf', 'tag', 'projects', 'project', 'research'].includes(route.screen);

  const exitPreview = useCallback(() => {
    clearPreviewToken();
    setPreviewToken(null);
    setActivePaper(null);
    setPapers([]);
    go({ screen: 'home' }, { replace: true });
  }, []);

  return (
    <ReadingContext.Provider value={reading}>
      <ErrorContext.Provider value={problem}>
      <ProjectsContext.Provider value={projects}>
      <NowPlayingContext.Provider value={nowPlaying}>
        <QueueContext.Provider value={queueValue}>
        <CallProvider value={callAfterNote}>
        <div className="app-shell">
          {isPreview && (
            <div className="preview-banner" role="status">
              <span>Read-only preview · browsing shared uploads</span>
              <button type="button" className="btn btn-sm" onClick={exitPreview}>
                Exit preview
              </button>
            </div>
          )}
          {route.screen !== 'paper' && !isReading && (
            <SiteNav
              route={route}
              user={user}
              onAdd={() => setAddOpen(true)}
              onOpenSettings={openSettings}
              onSignIn={() => void ensureSignedInUser()}
            />
          )}
          <AppBanner
            isBusy={() =>
              isAdding ||
              adding.some((p) => !p.failed) ||
              found.arrivals.some((a) => !a.failed && !a.label.endsWith('.')) ||
              readAgain.isWorking ||
              Boolean(annotations.recording) ||
              call.active ||
              // The AI is still checking something from a call
              notebook.calls.some((c) => c.findings.some((f) => f.status === 'working')) ||
              Boolean((film ?? player)?.getSnapshot().isPlaying) ||
              // Still on its way to the library
              Boolean(user && activePaper && !activePaper.isSample && !papers.some((p) => p.id === activePaper.id))
            }
          />
          {authNotice && <AuthNotice notice={authNotice} onDismiss={() => setAuthNotice(null)} />}

          {isReading && activePaper && activePaper.id === route.paperId && player && (
            <ReadingWorkspace title={activePaper.title}>
              <ReadingScreen
                paper={activePaper}
                pictures={pictures}
                player={player}
                annotations={annotations}
                notebook={notebook}
                labs={labs}
                research={research}
                onOpenSettings={openSettings}
                onOpenReaders={() => setSettingsTab('readers')}
                extras={[callControls, voiceNote]}
                showAt={route.at}
                chat={chatDoor}
                playbackRate={settings.playbackRate}
                onChangePlaybackRate={(rate) => updateSettings({ playbackRate: rate })}
                view={readingView}
                onChangeView={setReadingView}
                onBack={() => goBack({ screen: 'paper', paperId: activePaper.id })}
                film={{
                  isPossible: Boolean(user) && !activePaper.isSample && !isPreview,
                  isSaved: notebook.enabled,
                  hasKey: canAsk,
                  provider: settings.llmProvider,
                  keys: askKeys,
                  voice: { audioMap, rate: settings.playbackRate, recorded: canRecordHere, voiceKey, load: loadPassageAudio },
                  onStage: setStage,
                }}
                audioMap={audioMap}
                activeIndex={activeIndex}
                onJump={(index) => {
                  player.seekTo(index);
                  player.play();
                }}
                bar={{
                  chat: {
                    door: chatDoor,
                    notebook: conversation,
                    literature,
                    sent: sentQuestions,
                    setSent: setSentQuestions,
                    figureAt: figuresOf(activePaper, pictures),
                    onKeep: notebook.enabled ? (e) => annotations.highlight(answerNote(activePaper, e)) : undefined,
                    onAsk: async (question, askedAt, foundIn) => {
                      // The call knows nothing of what a search found
                      if (call.session && !foundIn) {
                        call.session.type(question, askedAt);
                        return null;
                      }
                      const { exchange, note } = await handleAskQuestion(question, askedAt, foundIn);
                      if (note) notebook.addNote(note);
                      return exchange;
                    },
                    onOpenExchange: (e) => (e.findingId ? call.show(e.findingId) : undefined),
                    onOpenSource: openSource,
                    onShow: (at) => go({ screen: 'read', paperId: activePaper.id, at }, { replace: true }),
                  },
                  call: callControls,
                  voiceNote,
                }}
              />
            </ReadingWorkspace>
          )}

          {noLibrary && <LibraryTrouble isPaper={isReading || route.screen === 'paper'} onRetry={() => reloadLibrary()} />}
          {!noLibrary && (route.screen === 'home' || (route.screen === 'challenge' && !canTrack)) && (
            <HomePage
              papers={papers}
              ready={libraryReady}
              user={user}
              compileProgress={compileProgress}
              isAdding={isAdding}
              added={added}
              onDismissAdded={() => setAdded(null)}
              onImportArxiv={importArxiv}
              onAdd={() => setAddOpen(true)}
              onOpenSettings={openSettings}
              onSignIn={() => void ensureSignedInUser()}
            />
          )}
          {!noLibrary && (route.screen === 'library' || (isShelf && !canTrack)) && (
            <LibraryPage
              papers={papers}
              notesWaitingIn={annotations.waitingIn}
              ready={libraryReady}
              user={user}
              onImportArxiv={importArxiv}
              onAdd={() => setAddOpen(true)}
              onOpenSettings={openSettings}
              onSignIn={() => void ensureSignedInUser()}
            />
          )}
          {!noLibrary && (route.screen === 'shelf' || route.screen === 'tag') && canTrack && (
            <ShelfPage
              key={route.screen === 'shelf' ? route.shelf : `tag ${route.tag}`}
              papers={papers}
              ready={libraryReady}
              shelf={route.screen === 'shelf' ? route.shelf : undefined}
              tag={route.screen === 'tag' ? route.tag : undefined}
            />
          )}
          {!noLibrary && route.screen === 'projects' && canTrack && (
            <ProjectsPage papers={papers} ready={libraryReady} />
          )}
          {!noLibrary && route.screen === 'project' && canTrack && (
            <ProjectPage
              key={route.projectId}
              projectId={route.projectId}
              papers={papers}
              ready={libraryReady}
              ask={{ provider: settings.llmProvider, keys: askKeys, isReady: canAsk, onOpenSettings: openSettings }}
              onAddNew={() => setAddOpen(true)}
              literature={literature}
            />
          )}
          {!noLibrary && route.screen === 'research' && canTrack && (
            <ResearchPage
              key={route.researchId}
              researchId={route.researchId}
              research={research}
              onRemove={literature.remove}
              found={found}
              papers={papers}
              ready={libraryReady}
              into={intoOfSearch}
              onChangeInto={(projectId) => setFoundInto((now) => ({ ...now, [route.researchId]: projectId }))}
            />
          )}
          {!noLibrary && route.screen === 'challenge' && canTrack && (
            <ChallengePage ready={libraryReady} />
          )}
          {!noLibrary && (route.screen === 'paper' || (isReading && !routePaper)) && (
            <PaperPage
              paper={routePaper}
              ready={libraryReady}
              isOpening={isReading}
              userId={user?.uid ?? null}
              pictures={routePaper?.id === activePaper?.id ? pictures : null}
              previewToken={previewToken}
              isPreview={isPreview}
              onDelete={handleDeletePaper}
              readAgain={user ? readAgain : undefined}
              onWatch={(paper) => {
                keepLeftInVideo(paper.id, true);
                go({ screen: 'read', paperId: paper.id });
              }}
            />
          )}

          {!isReading && activePaper && player && routePaper?.id !== activePaper.id && (
            <MiniPlayer paper={activePaper} overTabs={route.screen !== 'paper'} />
          )}
          {!isReading && !isPreview && (
            <DropAnywhere
              disabled={isAdding}
              onUploadFile={(file) => uploadFile(file, openProject?.id)}
              onUploadFiles={openResearch?.result?.papers.length ? (files) => found.addFiles(openResearch, files, null, intoOfSearch) : undefined}
              onRefuse={setErrorMessage}
            />
          )}

          {!isReading && (call.active || call.problem) && (
            <div className="call-floating">
              <CallPanel />
            </div>
          )}
          <CallSheet
            calls={notebook.calls}
            onOpenSource={openSource}
          />
          {finishedPaper && followedBy && !finishOpen && (
            <FinishStrip paper={finishedPaper} onOpen={() => setFinishOpen(true)} onClose={closeFinished} />
          )}
          {finishedPaper && (!followedBy || finishOpen) && <FinishSheet paper={finishedPaper} next={followedBy} undo={finished?.undo} onClose={closeFinished} />}
          {queueOpen && (
            <QueueSheet
              current={activePaper}
              onClose={() => {
                setQueueOpen(false);
                const failed = adding.filter((p) => p.failed).map((p) => refEntry(p.ref));
                setAdding((list) => list.filter((p) => !p.failed));
                changeQueue((q) => (q.some((entry) => failed.includes(entry)) ? q.filter((entry) => !failed.includes(entry)) : q));
              }}
            />
          )}
          {opening && (
            <OpeningSheet
              article={opening}
              adding={adding.find((p) => p.ref === opening.ref)}
              onRetry={() => openArticle(opening)}
              onClose={closeOpening}
            />
          )}
          {addOpen && (
            <AddSheet
              settings={settings}
              project={openProject}
              onUpdateSettings={updateSettings}
              onUploadFile={uploadFile}
              onImportArxiv={importArxiv}
              onClose={() => setAddOpen(false)}
            />
          )}
          <LabPens readers={readers} />
          {settingsTab && (
            <SettingsModal
              user={user}
              onSignOut={handleSignOut}
              settings={settings}
              serverKeys={serverKeys}
              onSave={updateSettings}
              tab={settingsTab}
              onChangeTab={setSettingsTab}
              readers={readers}
              hasKey={canAsk}
              onRenamed={notebook.retry}
              onClose={() => setSettingsTab(null)}
            />
          )}
        </div>
        </CallProvider>
        </QueueContext.Provider>
      </NowPlayingContext.Provider>
      </ProjectsContext.Provider>
      </ErrorContext.Provider>
    </ReadingContext.Provider>
  );
}
export default App;
