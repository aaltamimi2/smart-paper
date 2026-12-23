import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  ensureLocalhostOrigin,
  isEmbeddedWebview,
  signInWithGoogle,
  signOutUser,
} from './lib/firebase';
import {
  deletePaperCascade,
  getCachedAudioLocal,
  loadPaperAssets,
  loadPaperAudioMap,
  saveCompiledPaper,
  savePaperAudioChunk,
  setCachedAudioLocal,
  subscribeUserPapers,
  updatePaperProgress,
} from './lib/paperStore';
import { compilePdfIntoPaper } from './lib/pdfProcessor';
import { SAMPLE_PAPER, SAMPLE_PAPER_ASSETS } from './lib/samplePaper';
import {
  DEFAULT_SETTINGS,
  type CompileProgress,
  type PaperAssetRecord,
  type PaperAudioRecord,
  type PaperDocument,
  type ServerKeyStatus,
  type UserSettings,
} from './types/paper';
import { Header } from './components/Header';
import { UploadStudio } from './components/UploadStudio';
import { CinemaPlayer } from './components/CinemaPlayer';
import { CompanionDrawer } from './components/CompanionDrawer';
import { SettingsModal } from './components/SettingsModal';

const SETTINGS_STORAGE_KEY = 'smart_paper_user_settings_v1';

function loadStoredSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function App() {
  const [user, setUser] = useState<User | null>(null);
  const [papers, setPapers] = useState<PaperDocument[]>([]);
  const [activePaper, setActivePaper] = useState<PaperDocument | null>(null);
  const [activeAssets, setActiveAssets] = useState<Record<string, PaperAssetRecord>>({});
  const [activeAudioMap, setActiveAudioMap] = useState<Record<string, PaperAudioRecord>>({});
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [highlightedSymbol, setHighlightedSymbol] = useState<string | null>(null);

  const [settings, setSettings] = useState<UserSettings>(loadStoredSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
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
  const [authNotice, setAuthNotice] = useState<{
    message: string;
    showStandaloneLink?: boolean;
  } | null>(null);

  const inFlightAudioRef = useRef<Map<string, Promise<PaperAudioRecord | null>>>(new Map());

  // Normalize 127.0.0.1 -> localhost on initial load for Google Sign-In origin compatibility
  useEffect(() => {
    ensureLocalhostOrigin();
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.serverKeys) setServerKeys(data.serverKeys);
      })
      .catch(() => {});
  }, []);

  const verifyOwnerAccess = useCallback(async (candidate: User): Promise<boolean> => {
    try {
      const token = await candidate.getIdToken();
      const resp = await fetch('/api/auth/check', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (resp.ok) return true;
      const errBody = await resp.json().catch(() => ({}));
      await signOutUser().catch(() => {});
      setUser(null);
      setPapers([]);
      setAuthNotice({
        message:
          errBody.error ||
          'This private Smart Paper instance is restricted to the owner account. You have been signed out.',
      });
      return false;
    } catch {
      return false;
    }
  }, []);

  // Auth listener + owner-scoped Firestore subscription (strictly gated on verified owner account)
  useEffect(() => {
    let unsubPapers: (() => void) | null = null;
    let cancelled = false;
    const unsubAuth = onAuthStateChanged(auth, (nextUser) => {
      unsubPapers?.();
      unsubPapers = null;
      if (!nextUser) {
        setUser(null);
        setPapers([]);
        return;
      }
      void (async () => {
        const ok = await verifyOwnerAccess(nextUser);
        if (cancelled || !ok) return;
        setUser(nextUser);
        setAuthNotice(null);
        unsubPapers = subscribeUserPapers(
          nextUser.uid,
          (list) => setPapers(list),
          (msg) => setErrorMessage(`Could not sync library: ${msg}`)
        );
      })();
    });
    return () => {
      cancelled = true;
      unsubPapers?.();
      unsubAuth();
    };
  }, [verifyOwnerAccess]);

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

  const handleOpenPaper = useCallback(
    async (paper: PaperDocument) => {
      setErrorMessage(null);
      setIsPlaying(false);
      setActivePaper(paper);
      setActiveIndex(
        Math.min(Math.max(0, paper.progressSegmentIndex || 0), Math.max(0, paper.segments.length - 1))
      );
      setHighlightedSymbol(null);
      inFlightAudioRef.current.clear();

      if (paper.isSample) {
        setActiveAssets(SAMPLE_PAPER_ASSETS);
        setActiveAudioMap({});
        return;
      }

      if (!auth.currentUser) return;
      try {
        const [assetsMap, audioMap] = await Promise.all([
          loadPaperAssets(auth.currentUser.uid, paper.id),
          loadPaperAudioMap(auth.currentUser.uid, paper.id, settings.elevenLabsVoiceId),
        ]);
        setActiveAssets(assetsMap);
        setActiveAudioMap(audioMap);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to load paper assets.');
      }
    },
    [settings.elevenLabsVoiceId]
  );

  // Save watch progress across desktop & phone
  const handleChangeIndex = useCallback(
    (nextIndex: number) => {
      setActiveIndex(nextIndex);
      if (activePaper && !activePaper.isSample && auth.currentUser) {
        void updatePaperProgress(activePaper.id, nextIndex, activePaper.updatedAt).catch(() => {});
      }
    },
    [activePaper]
  );

  const runCompilationPipeline = useCallback(
    async (pdfBytes: ArrayBuffer, filename: string, sourceType: 'pdf' | 'arxiv', sourceRef: string) => {
      setErrorMessage(null);
      const signedUser = await ensureSignedInUser();
      if (!signedUser) return;

      try {
        const idToken = await signedUser.getIdToken();
        const { paper, assets } = await compilePdfIntoPaper({
          pdfBytes,
          filename,
          sourceType,
          sourceRef,
          ownerId: signedUser.uid,
          idToken,
          llmProvider: settings.llmProvider,
          geminiApiKey: settings.geminiApiKey,
          openaiApiKey: settings.openaiApiKey,
          hasServerLlm: serverKeys.gemini || serverKeys.openai,
          mathMode: settings.mathMode,
          figureInterludes: settings.figureInterludes,
          skipBoilerplate: settings.skipBoilerplate,
          onProgress: setCompileProgress,
        });

        setCompileProgress({
          stage: 'saving',
          label: 'Syncing to your library',
          detail: 'Saving storyboard and cropped figures so you can resume on phone or desktop…',
          percent: 90,
        });

        await saveCompiledPaper(paper, assets);

        const assetMap: Record<string, PaperAssetRecord> = {};
        for (const a of assets) assetMap[a.assetKey] = a;

        setCompileProgress({
          stage: 'done',
          label: 'Paper ready',
          detail: `${paper.segments.length} synchronized segments prepared.`,
          percent: 100,
        });

        setActivePaper(paper);
        setActiveAssets(assetMap);
        setActiveAudioMap({});
        setActiveIndex(0);
        setIsPlaying(false);
        setTimeout(
          () => setCompileProgress({ stage: 'idle', label: '', detail: '', percent: 0 }),
          600
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to compile PDF.';
        setErrorMessage(msg);
        setCompileProgress({ stage: 'error', label: 'Compilation failed', detail: msg, percent: 0 });
      }
    },
    [ensureSignedInUser, serverKeys.gemini, serverKeys.openai, settings]
  );

  const handleUploadPdfFile = useCallback(
    async (file: File) => {
      const buffer = await file.arrayBuffer();
      await runCompilationPipeline(buffer, file.name, 'pdf', file.name);
    },
    [runCompilationPipeline]
  );

  const handleSubmitArxiv = useCallback(
    async (input: string) => {
      setErrorMessage(null);
      const signedUser = await ensureSignedInUser();
      if (!signedUser) return;
      try {
        setCompileProgress({
          stage: 'reading',
          label: 'Downloading arXiv PDF',
          detail: `Fetching ${input}…`,
          percent: 6,
        });
        const idToken = await signedUser.getIdToken();
        const resp = await fetch('/api/fetch-arxiv', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ input }),
        });
        if (!resp.ok) {
          const errJson = await resp.json().catch(() => ({ error: 'Could not download arXiv paper.' }));
          throw new Error(errJson.error || `arXiv download failed (${resp.status}).`);
        }
        const arxivId = resp.headers.get('X-Arxiv-Id') || input;
        const pdfBytes = await resp.arrayBuffer();
        await runCompilationPipeline(pdfBytes, `arXiv-${arxivId}.pdf`, 'arxiv', arxivId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to import arXiv paper.';
        setErrorMessage(msg);
        setCompileProgress({ stage: 'error', label: 'Import failed', detail: msg, percent: 0 });
      }
    },
    [ensureSignedInUser, runCompilationPipeline]
  );

  // Progressive per-segment ElevenLabs TTS with word timestamps + Firestore & IndexedDB cache
  const handleEnsureAudio = useCallback(
    async (segmentIndex: number): Promise<PaperAudioRecord | null> => {
      if (!activePaper || activePaper.isSample || !auth.currentUser) return null;
      const seg = activePaper.segments[segmentIndex];
      if (!seg) return null;

      if (activeAudioMap[seg.id]?.audioBase64) {
        return activeAudioMap[seg.id];
      }

      const key = `${activePaper.id}__${seg.id}__${settings.elevenLabsVoiceId}`;
      const existingPromise = inFlightAudioRef.current.get(key);
      if (existingPromise) return existingPromise;

      const task = (async (): Promise<PaperAudioRecord | null> => {
        try {
          // 1. Check fast local IndexedDB cache first
          const localCached = await getCachedAudioLocal(key);
          if (localCached?.audioBase64) {
            setActiveAudioMap((prev) => ({ ...prev, [seg.id]: localCached }));
            return localCached;
          }

          // 2. Synthesize via ElevenLabs backend proxy with request stitching
          const idToken = await auth.currentUser!.getIdToken();
          const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          };
          if (settings.elevenLabsApiKey) {
            headers['x-elevenlabs-key'] = settings.elevenLabsApiKey;
          }

          const prevSeg = activePaper.segments[segmentIndex - 1];
          const nextSeg = activePaper.segments[segmentIndex + 1];

          const resp = await fetch('/api/tts/elevenlabs', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              text: seg.spokenText,
              voiceId: settings.elevenLabsVoiceId,
              modelId: settings.elevenLabsModelId,
              previousText: prevSeg?.spokenText || '',
              nextText: nextSeg?.spokenText || '',
              glossary: activePaper.pronunciationGlossary || [],
            }),
          });

          if (!resp.ok) {
            return null;
          }

          const data = await resp.json();
          const record: PaperAudioRecord = {
            ownerId: auth.currentUser!.uid,
            paperId: activePaper.id,
            segmentId: seg.id,
            voiceId: settings.elevenLabsVoiceId,
            modelId: settings.elevenLabsModelId,
            mimeType: data.mimeType || 'audio/mpeg',
            audioBase64: data.audioBase64,
            durationMs: data.durationMs || seg.estimatedDurationMs,
            wordTimings: Array.isArray(data.wordTimings) ? data.wordTimings : [],
            createdAt: Date.now(),
          };

          setActiveAudioMap((prev) => ({ ...prev, [seg.id]: record }));
          await setCachedAudioLocal(key, record);
          void savePaperAudioChunk(record).catch(() => {});
          return record;
        } finally {
          inFlightAudioRef.current.delete(key);
        }
      })();

      inFlightAudioRef.current.set(key, task);
      return task;
    },
    [
      activeAudioMap,
      activePaper,
      settings.elevenLabsApiKey,
      settings.elevenLabsModelId,
      settings.elevenLabsVoiceId,
    ]
  );

  const handleAskQuestion = useCallback(
    async (questionText: string): Promise<string> => {
      if (!activePaper) return 'No paper is currently open.';
      const signedUser = await ensureSignedInUser();
      if (!signedUser) {
        return 'Please sign in with Google to ask interactive questions about this paper.';
      }
      const idToken = await signedUser.getIdToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      };
      if (settings.geminiApiKey) headers['x-gemini-key'] = settings.geminiApiKey;
      if (settings.openaiApiKey) headers['x-openai-key'] = settings.openaiApiKey;

      const windowSegs = activePaper.segments.slice(
        Math.max(0, activeIndex - 2),
        Math.min(activePaper.segments.length, activeIndex + 3)
      );
      const surroundingContext = windowSegs.map((s) => `[${s.chapterTitle}] ${s.displayText}`).join('\n');

      const resp = await fetch('/api/ask', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          question: questionText,
          paperTitle: activePaper.title,
          currentSegment: activePaper.segments[activeIndex],
          symbolRegistry: activePaper.symbolRegistry,
          surroundingContext,
          provider: settings.llmProvider,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || 'Could not answer your question.');
      }
      return data.answer || 'No response received.';
    },
    [activeIndex, activePaper, ensureSignedInUser, settings]
  );

  const handleDeletePaper = useCallback(
    async (paper: PaperDocument) => {
      if (!auth.currentUser) return;
      if (!window.confirm(`Delete "${paper.title}" from your library?`)) return;
      try {
        await deletePaperCascade(auth.currentUser.uid, paper.id);
        if (activePaper?.id === paper.id) {
          setActivePaper(null);
          setIsPlaying(false);
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Failed to delete paper.');
      }
    },
    [activePaper?.id]
  );

  return (
    <div className="app-shell">
      <Header
        user={user}
        isWatching={Boolean(activePaper)}
        onBackToStudio={() => {
          setIsPlaying(false);
          setActivePaper(null);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onSignIn={() => void ensureSignedInUser()}
        onSignOut={() => void signOutUser()}
        authNotice={authNotice}
        onDismissAuthNotice={() => setAuthNotice(null)}
        settings={settings}
        serverKeys={serverKeys}
      />

      {activePaper ? (
        <div className="watch-layout">
          <CinemaPlayer
            paper={activePaper}
            assets={activeAssets}
            audioMap={activeAudioMap}
            activeIndex={activeIndex}
            isPlaying={isPlaying}
            settings={settings}
            serverKeys={serverKeys}
            onChangeIndex={handleChangeIndex}
            onChangePlaying={setIsPlaying}
            onChangePlaybackRate={(rate) => updateSettings({ playbackRate: rate })}
            onEnsureAudio={handleEnsureAudio}
            onSelectSymbol={(sym) => setHighlightedSymbol(sym)}
          />
          <CompanionDrawer
            paper={activePaper}
            assets={activeAssets}
            activeIndex={activeIndex}
            highlightedSymbol={highlightedSymbol}
            onJumpSegment={(idx) => {
              handleChangeIndex(idx);
              setIsPlaying(true);
            }}
            onAskQuestion={handleAskQuestion}
            onPauseForQuestion={() => setIsPlaying(false)}
          />
        </div>
      ) : (
        <UploadStudio
          papers={papers}
          settings={settings}
          serverKeys={serverKeys}
          compileProgress={compileProgress}
          errorMessage={errorMessage}
          onDismissError={() => setErrorMessage(null)}
          onUpdateSettings={updateSettings}
          onOpenSettings={() => setSettingsOpen(true)}
          onUploadPdfFile={handleUploadPdfFile}
          onSubmitArxiv={handleSubmitArxiv}
          onOpenPaper={handleOpenPaper}
          onDeletePaper={handleDeletePaper}
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          serverKeys={serverKeys}
          onSave={(next) => {
            updateSettings(next);
            setActiveAudioMap({});
          }}
          onClose={() => setSettingsOpen(false)}
        />
      )}
    </div>
  );
}
export default App;
