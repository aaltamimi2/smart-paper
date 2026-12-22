import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  Download,
  FileText,
  Film,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  SplitSquareHorizontal,
  Volume2,
} from 'lucide-react';
import type {
  PaperAssetRecord,
  PaperAudioRecord,
  PaperDocument,
  ServerKeyStatus,
  UserSettings,
  VisualMode,
} from '../types/paper';
import {
  computeSegmentStartOffsets,
  formatTimeMs,
  renderDisplayEquationHtml,
  renderInlineSymbolHtml,
  renderProseWithInlineMath,
  resolveActiveCueIndex,
  resolveActiveWordIndex,
} from '../lib/mathSpeech';
import {
  buildSrtCaptions,
  buildYouTubeChaptersText,
  exportPaperVideoWebm,
  triggerTextDownload,
} from '../lib/videoExporter';

interface CinemaPlayerProps {
  paper: PaperDocument;
  assets: Record<string, PaperAssetRecord>;
  audioMap: Record<string, PaperAudioRecord>;
  activeIndex: number;
  isPlaying: boolean;
  settings: UserSettings;
  serverKeys: ServerKeyStatus;
  onChangeIndex: (index: number) => void;
  onChangePlaying: (playing: boolean) => void;
  onChangePlaybackRate: (rate: number) => void;
  onEnsureAudio: (segmentIndex: number) => Promise<PaperAudioRecord | null>;
  onSelectSymbol: (symbol: string) => void;
}

const SPEEDS = [0.85, 1, 1.25, 1.5, 1.75, 2];

export function CinemaPlayer({
  paper,
  assets,
  audioMap,
  activeIndex,
  isPlaying,
  settings,
  serverKeys,
  onChangeIndex,
  onChangePlaying,
  onChangePlaybackRate,
  onEnsureAudio,
  onSelectSymbol,
}: CinemaPlayerProps) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const fallbackStartRef = useRef<number>(0);
  const blobUrlCacheRef = useRef<Map<string, string>>(new Map());

  const [visualMode, setVisualMode] = useState<VisualMode>('lecture');
  const [showCaptions, setShowCaptions] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [isBuffering, setIsBuffering] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const segment = paper.segments[activeIndex] || paper.segments[0];
  const currentAudio = segment ? audioMap[segment.id] : undefined;
  const hasElevenLabs = Boolean(settings.elevenLabsApiKey || serverKeys.elevenlabs);

  const durationsById = useMemo(() => {
    const map: Record<string, number> = {};
    for (const [id, rec] of Object.entries(audioMap)) {
      map[id] = rec.durationMs;
    }
    return map;
  }, [audioMap]);

  const { starts: segStarts, totalMs } = useMemo(
    () => computeSegmentStartOffsets(paper.segments, durationsById),
    [paper.segments, durationsById]
  );

  const segDurationMs = currentAudio?.durationMs || segment?.estimatedDurationMs || 6000;
  const globalCurrentMs = (segStarts[activeIndex] || 0) + Math.min(elapsedMs, segDurationMs);

  // Cleanup cached Blob URLs on unmount
  useEffect(() => {
    const cache = blobUrlCacheRef.current;
    return () => {
      cache.forEach((url) => URL.revokeObjectURL(url));
      cache.clear();
    };
  }, []);

  // Track fullscreen changes
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Reset per-segment elapsed timer when changing segment
  useEffect(() => {
    setElapsedMs(0);
    fallbackStartRef.current = performance.now();
  }, [activeIndex, paper.id]);

  // Update HTML audio playback rate live
  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.playbackRate = settings.playbackRate;
    }
  }, [settings.playbackRate]);

  // Pre-synthesize upcoming segments 1 and 2 ahead when ElevenLabs is enabled
  useEffect(() => {
    if (!hasElevenLabs || !isPlaying || paper.isSample) return;
    const lookahead = [activeIndex + 1, activeIndex + 2].filter(
      (idx) => idx < paper.segments.length
    );
    lookahead.forEach((idx) => {
      void onEnsureAudio(idx);
    });
  }, [activeIndex, hasElevenLabs, isPlaying, onEnsureAudio, paper.isSample, paper.segments.length]);

  const advanceNext = useCallback(() => {
    if (activeIndex < paper.segments.length - 1) {
      onChangeIndex(activeIndex + 1);
    } else {
      onChangePlaying(false);
    }
  }, [activeIndex, onChangeIndex, onChangePlaying, paper.segments.length]);

  // Master playback effect: ElevenLabs MP3 audio element OR Web Speech API / timed fallback
  useEffect(() => {
    let cancelled = false;
    const audioEl = audioElRef.current;

    const stopSpeech = () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };

    const stopRaf = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };

    if (!isPlaying || !segment) {
      stopRaf();
      stopSpeech();
      if (audioEl && !audioEl.paused) {
        audioEl.pause();
      }
      setIsBuffering(false);
      return;
    }

    const startElevenLabsAudio = (rec: PaperAudioRecord) => {
      if (!audioEl || cancelled) return;
      const cacheKey = `${paper.id}_${rec.segmentId}_${rec.voiceId}`;
      let blobUrl = blobUrlCacheRef.current.get(cacheKey);
      if (!blobUrl) {
        const bin = atob(rec.audioBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const blob = new Blob([bytes], { type: rec.mimeType || 'audio/mpeg' });
        blobUrl = URL.createObjectURL(blob);
        blobUrlCacheRef.current.set(cacheKey, blobUrl);
      }

      if (audioEl.src !== blobUrl) {
        audioEl.src = blobUrl;
      }
      audioEl.playbackRate = settings.playbackRate;
      audioEl.onended = () => {
        if (!cancelled) advanceNext();
      };
      audioEl.onerror = () => {
        if (!cancelled) startBrowserSpeechFallback();
      };

      audioEl
        .play()
        .then(() => {
          if (cancelled) return;
          const tick = () => {
            if (cancelled || !audioEl) return;
            setElapsedMs(Math.round(audioEl.currentTime * 1000));
            rafRef.current = requestAnimationFrame(tick);
          };
          rafRef.current = requestAnimationFrame(tick);
        })
        .catch(() => {
          if (!cancelled) startBrowserSpeechFallback();
        });
    };

    const startBrowserSpeechFallback = () => {
      if (cancelled) return;
      stopSpeech();
      const targetDuration = Math.max(
        2600,
        Math.round(segment.estimatedDurationMs / settings.playbackRate)
      );
      let speechFinished = false;
      let utteranceActive = false;

      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          const utt = new SpeechSynthesisUtterance(segment.spokenText);
          utt.rate = Math.min(2, Math.max(0.7, settings.playbackRate));
          const voices = window.speechSynthesis.getVoices();
          const preferred =
            voices.find((v) => /en[-_]US|en[-_]GB/i.test(v.lang) && /natural|samantha|daniel|google/i.test(v.name)) ||
            voices.find((v) => v.lang.startsWith('en'));
          if (preferred) utt.voice = preferred;
          utt.onend = () => {
            speechFinished = true;
            if (!cancelled) advanceNext();
          };
          utt.onerror = () => {
            utteranceActive = false;
          };
          utteranceActive = true;
          window.speechSynthesis.speak(utt);
        } catch {
          utteranceActive = false;
        }
      }

      const startPerf = performance.now() - elapsedMs / settings.playbackRate;
      const tick = () => {
        if (cancelled || speechFinished) return;
        const rawElapsed = (performance.now() - startPerf) * settings.playbackRate;
        setElapsedMs(Math.min(segment.estimatedDurationMs, Math.round(rawElapsed)));
        if (!utteranceActive && rawElapsed >= segment.estimatedDurationMs) {
          advanceNext();
          return;
        }
        // Safety cap if speechSynthesis stalls on mobile Safari
        if (performance.now() - startPerf > targetDuration + 9000) {
          advanceNext();
          return;
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    };

    (async () => {
      if (currentAudio?.audioBase64) {
        setIsBuffering(false);
        startElevenLabsAudio(currentAudio);
        return;
      }
      if (hasElevenLabs && !paper.isSample) {
        setIsBuffering(true);
        const rec = await onEnsureAudio(activeIndex);
        if (cancelled) return;
        setIsBuffering(false);
        if (rec?.audioBase64) {
          startElevenLabsAudio(rec);
          return;
        }
      }
      startBrowserSpeechFallback();
    })();

    return () => {
      cancelled = true;
      stopRaf();
      stopSpeech();
      if (audioEl && !audioEl.paused) {
        audioEl.pause();
      }
    };
  }, [
    activeIndex,
    advanceNext,
    currentAudio,
    hasElevenLabs,
    isPlaying,
    onEnsureAudio,
    paper.id,
    paper.isSample,
    segment,
    settings.playbackRate,
  ]);

  // Mobile Lock-Screen / Headphone Media Session API integration
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator) || !segment) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `${segment.chapterTitle} — ${paper.title}`,
        artist: paper.authors || 'Smart Paper',
        album: paper.venue || 'Research Lecture',
      });
      navigator.mediaSession.setActionHandler('play', () => onChangePlaying(true));
      navigator.mediaSession.setActionHandler('pause', () => onChangePlaying(false));
      navigator.mediaSession.setActionHandler('previoustrack', () =>
        onChangeIndex(Math.max(0, activeIndex - 1))
      );
      navigator.mediaSession.setActionHandler('nexttrack', () =>
        onChangeIndex(Math.min(paper.segments.length - 1, activeIndex + 1))
      );
    } catch {
      // Unsupported mediaSession action on older browser
    }
  }, [activeIndex, onChangeIndex, onChangePlaying, paper, segment]);

  // Keyboard shortcuts on desktop
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        e.preventDefault();
        onChangePlaying(!isPlaying);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        onChangeIndex(Math.min(paper.segments.length - 1, activeIndex + 1));
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        onChangeIndex(Math.max(0, activeIndex - 1));
      } else if (e.key === 'c' || e.key === 'C') {
        setShowCaptions((v) => !v);
      } else if (e.key === 'm' || e.key === 'M') {
        setVisualMode((m) => (m === 'lecture' ? 'paper' : 'lecture'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, isPlaying, onChangeIndex, onChangePlaying, paper.segments.length]);

  const toggleFullscreen = async () => {
    if (!frameRef.current) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    } else {
      await frameRef.current.requestFullscreen?.().catch(() => {});
    }
  };

  const cycleSpeed = () => {
    const curIdx = SPEEDS.indexOf(settings.playbackRate);
    const next = SPEEDS[(curIdx + 1) % SPEEDS.length];
    onChangePlaybackRate(next);
  };

  const handleExportSrt = () => {
    setExportMenuOpen(false);
    const srt = buildSrtCaptions(paper, audioMap);
    triggerTextDownload(`${paper.title.slice(0, 48).replace(/[^a-z0-9]+/gi, '_')}.srt`, srt, 'text/plain');
  };

  const handleCopyChapters = async () => {
    setExportMenuOpen(false);
    const text = buildYouTubeChaptersText(paper, audioMap);
    try {
      await navigator.clipboard.writeText(text);
      setExportStatus('YouTube chapters copied to clipboard.');
      setTimeout(() => setExportStatus(null), 3000);
    } catch {
      triggerTextDownload('chapters.txt', text);
    }
  };

  const handleExportWebm = async () => {
    setExportMenuOpen(false);
    onChangePlaying(false);
    try {
      setExportStatus('Preparing 16:9 video export…');
      const blob = await exportPaperVideoWebm({
        paper,
        assets,
        audioMap,
        onProgress: (pct, label) => setExportStatus(`${label} (${pct}%)`),
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${paper.title.slice(0, 48).replace(/[^a-z0-9]+/gi, '_')}.webm`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setExportStatus('Video exported.');
      setTimeout(() => setExportStatus(null), 3500);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Video export failed.');
      setTimeout(() => setExportStatus(null), 4500);
    }
  };

  if (!segment) return null;

  const activeWordIdx = resolveActiveWordIndex(
    segment.spokenText,
    elapsedMs,
    segDurationMs,
    currentAudio?.wordTimings
  );

  const activeTermIdx = resolveActiveCueIndex(
    segment.spokenText,
    segment.equationTerms,
    elapsedMs,
    segDurationMs,
    currentAudio?.wordTimings
  );

  const activeCalloutIdx = resolveActiveCueIndex(
    segment.spokenText,
    segment.callouts,
    elapsedMs,
    segDurationMs,
    currentAudio?.wordTimings
  );

  const activeTermLatex =
    activeTermIdx >= 0 && segment.equationTerms?.[activeTermIdx]
      ? segment.equationTerms[activeTermIdx].latex
      : null;

  const activeFigureAsset =
    (segment.assetKey && assets[segment.assetKey]) ||
    (segment.pageAssetKey && assets[segment.pageAssetKey]) ||
    null;

  const activePageAsset =
    (segment.pageAssetKey && assets[segment.pageAssetKey]) || activeFigureAsset;

  const activeSymbols = useMemo(() => {
    const keys = segment.activeSymbols || [];
    if (keys.length === 0) return [];
    return keys
      .map((sym) =>
        paper.symbolRegistry.find(
          (s) => s.symbol === sym || s.symbol.replace(/\\/g, '') === sym.replace(/\\/g, '')
        )
      )
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
  }, [paper.symbolRegistry, segment.activeSymbols]);

  const spokenWords = useMemo(
    () => segment.spokenText.trim().split(/\s+/).filter(Boolean),
    [segment.spokenText]
  );

  const hasInlineLatex = /\$[^$\n]+\$/.test(segment.displayText);

  return (
    <div className="cinema-column">
      <audio ref={audioElRef} preload="auto" style={{ display: 'none' }} />

      <div ref={frameRef} className="cinema-frame" aria-label="Interactive paper video player">
        <div className="stage-topbar">
          <div className="stage-chapter">
            <span className="chip chip-amber">
              {segment.type === 'equation'
                ? segment.equationLabel || 'Equation'
                : segment.type === 'figure'
                  ? segment.figureLabel || 'Figure'
                  : segment.type === 'table'
                    ? segment.figureLabel || 'Table'
                    : `p. ${segment.pageNumber}`}
            </span>
            <strong>{segment.chapterTitle}</strong>
          </div>
          <div className="audio-engine-pill">
            {isBuffering ? (
              <>
                <Loader2 size={13} className="spin" />
                <span>Synthesizing voice…</span>
              </>
            ) : (
              <>
                <Volume2 size={13} />
                <span>
                  {currentAudio?.audioBase64
                    ? 'ElevenLabs Studio'
                    : hasElevenLabs && !paper.isSample
                      ? 'ElevenLabs Ready'
                      : 'Built-in Voice'}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Main Cinema Stage */}
        <div className="stage-body">
          {visualMode === 'paper' && activePageAsset ? (
            <div className="paper-split">
              <div className="paper-sheet-wrap">
                <img
                  src={activePageAsset.dataUrl}
                  alt={`Page ${segment.pageNumber} of ${paper.title}`}
                />
              </div>
              <div className="paper-notes-pane">
                {segment.type === 'equation' && segment.latex && (
                  <div
                    className="equation-board"
                    style={{ padding: 14 }}
                    dangerouslySetInnerHTML={{
                      __html: renderDisplayEquationHtml(segment.latex, activeTermLatex),
                    }}
                  />
                )}
                <p
                  className="stage-prose-text"
                  style={{ fontSize: '1.08rem', lineHeight: 1.55 }}
                  dangerouslySetInnerHTML={{
                    __html: renderProseWithInlineMath(segment.displayText),
                  }}
                />
                {activeSymbols.length > 0 && (
                  <div className="symbol-strip" style={{ justifyContent: 'flex-start' }}>
                    {activeSymbols.map((sym) => (
                      <button
                        key={sym.symbol}
                        type="button"
                        className="symbol-chip"
                        onClick={() => onSelectSymbol(sym.symbol)}
                        style={{ border: '1px solid rgba(76, 156, 142, 0.35)' }}
                      >
                        <span
                          dangerouslySetInnerHTML={{ __html: renderInlineSymbolHtml(sym.symbol) }}
                        />
                        <span>{sym.meaning.slice(0, 44)}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : segment.type === 'heading' ? (
            <div className="stage-heading-card">
              <div className="stage-heading-rule" />
              <h2>{segment.displayText}</h2>
              <p style={{ color: 'var(--text-secondary)', marginTop: 10, fontSize: '0.92rem' }}>
                Page {segment.pageNumber} · {paper.title}
              </p>
            </div>
          ) : segment.type === 'equation' ? (
            <div className="stage-equation-wrap">
              <div
                className="equation-board"
                dangerouslySetInnerHTML={{
                  __html: renderDisplayEquationHtml(
                    segment.latex || segment.displayText,
                    activeTermLatex
                  ),
                }}
              />

              {segment.equationTerms && segment.equationTerms.length > 0 && (
                <div className="term-pills">
                  {segment.equationTerms.map((term, idx) => (
                    <div
                      key={term.id}
                      className={`term-pill ${idx === activeTermIdx ? 'active' : ''}`}
                    >
                      <span
                        dangerouslySetInnerHTML={{
                          __html: renderInlineSymbolHtml(term.latex),
                        }}
                      />
                      <span>{term.label}</span>
                    </div>
                  ))}
                </div>
              )}

              {activeSymbols.length > 0 && (
                <div className="symbol-strip">
                  {activeSymbols.map((sym) => (
                    <button
                      key={sym.symbol}
                      type="button"
                      className="symbol-chip"
                      onClick={() => onSelectSymbol(sym.symbol)}
                    >
                      <span
                        dangerouslySetInnerHTML={{ __html: renderInlineSymbolHtml(sym.symbol) }}
                      />
                      <span>{sym.meaning.slice(0, 48)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (segment.type === 'figure' || segment.type === 'table') && activeFigureAsset ? (
            <div className="stage-figure-wrap">
              <div className="figure-canvas">
                <img
                  src={activeFigureAsset.dataUrl}
                  alt={segment.figureLabel || segment.displayText}
                />
                {segment.callouts &&
                  activeCalloutIdx >= 0 &&
                  segment.callouts[activeCalloutIdx] && (() => {
                    const c = segment.callouts[activeCalloutIdx];
                    const [x, y, w, h] = c.box;
                    return (
                      <div
                        className="figure-callout-box"
                        style={{
                          left: `${Math.max(0, x * 100)}%`,
                          top: `${Math.max(0, y * 100)}%`,
                          width: `${Math.min(100, w * 100)}%`,
                          height: `${Math.min(100, h * 100)}%`,
                        }}
                      >
                        <span className="figure-callout-label">{c.label}</span>
                      </div>
                    );
                  })()}
              </div>
              <div className="figure-caption-card">
                <div className="figure-caption-header">
                  <span className="chip chip-sage">{segment.figureLabel || (segment.type === 'table' ? 'Table' : 'Figure')}</span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                    Page {segment.pageNumber} · Verbatim Caption
                  </span>
                </div>
                <p className="figure-caption-body">
                  {segment.figureCaption || segment.displayText}
                </p>
              </div>
            </div>
          ) : (() => {
            const dockedFigureAsset =
              segment.referencedFigureKey && assets[segment.referencedFigureKey]
                ? assets[segment.referencedFigureKey]
                : null;
            return (
              <div className={dockedFigureAsset ? 'prose-with-figure' : 'stage-prose-wrap'}>
                <div className="stage-prose-wrap" style={dockedFigureAsset ? { maxWidth: 'none' } : undefined}>
                  {hasInlineLatex ? (
                    <p
                      className="stage-prose-text"
                      dangerouslySetInnerHTML={{
                        __html: renderProseWithInlineMath(segment.displayText),
                      }}
                    />
                  ) : (
                    <p className="stage-prose-text">
                      {spokenWords.map((word, idx) => (
                        <span
                          key={`${segment.id}_w_${idx}`}
                          className={`word-token ${
                            isPlaying && idx === activeWordIdx
                              ? 'active'
                              : isPlaying && idx < activeWordIdx
                                ? 'spoken'
                                : ''
                          }`}
                        >
                          {word}{' '}
                        </span>
                      ))}
                    </p>
                  )}

                  {(segment.citations?.length || activeSymbols.length > 0) && (
                    <div className="citation-strip">
                      {segment.citations?.map((cit) => (
                        <span key={cit} className="chip">
                          Ref {cit}
                        </span>
                      ))}
                      {activeSymbols.map((sym) => (
                        <button
                          key={sym.symbol}
                          type="button"
                          className="symbol-chip"
                          onClick={() => onSelectSymbol(sym.symbol)}
                        >
                          <span
                            dangerouslySetInnerHTML={{ __html: renderInlineSymbolHtml(sym.symbol) }}
                          />
                          <span>{sym.meaning.slice(0, 42)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {dockedFigureAsset && (
                  <div className="docked-figure-card">
                    <div className="docked-figure-img-wrap">
                      <img
                        src={dockedFigureAsset.dataUrl}
                        alt={segment.referencedFigureLabel || 'Referenced figure'}
                      />
                    </div>
                    <div className="docked-figure-meta">
                      <span className="chip chip-sage" style={{ alignSelf: 'flex-start' }}>
                        {segment.referencedFigureLabel || 'Referenced Figure'}
                      </span>
                      {segment.referencedFigureCaption && (
                        <p className="docked-figure-caption">{segment.referencedFigureCaption}</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        {/* Synchronized Narration Subtitles */}
        {showCaptions && (segment.type === 'equation' || segment.type === 'figure' || segment.type === 'table' || visualMode === 'paper' || hasInlineLatex) && (
          <div className="captions-strip" aria-live="off">
            {spokenWords.map((word, idx) => (
              <span
                key={`cap_${segment.id}_${idx}`}
                className={`word-token ${isPlaying && idx === activeWordIdx ? 'active' : ''}`}
              >
                {word}{' '}
              </span>
            ))}
          </div>
        )}

        {/* Transport Bar */}
        <div className="transport-bar">
          <div className="scrubber-wrap" role="slider" aria-label="Video timeline" aria-valuenow={activeIndex + 1} aria-valuemax={paper.segments.length}>
            {paper.segments.map((s, idx) => {
              const weight = Math.max(1, durationsById[s.id] || s.estimatedDurationMs);
              const fillPct =
                idx < activeIndex
                  ? 100
                  : idx === activeIndex
                    ? Math.min(100, Math.round((elapsedMs / Math.max(1, segDurationMs)) * 100))
                    : 0;
              return (
                <div
                  key={s.id}
                  className="scrubber-seg"
                  style={{ flex: weight }}
                  title={`${s.chapterTitle} — ${s.type}`}
                  onClick={() => {
                    setElapsedMs(0);
                    onChangeIndex(idx);
                  }}
                >
                  <div className="scrubber-seg-fill" style={{ width: `${fillPct}%` }} />
                </div>
              );
            })}
          </div>

          <div className="transport-controls">
            <div className="transport-group">
              <button
                type="button"
                id="play-pause-btn"
                className="play-btn"
                onClick={() => onChangePlaying(!isPlaying)}
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" style={{ marginLeft: 2 }} />}
              </button>

              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => onChangeIndex(Math.max(0, activeIndex - 1))}
                disabled={activeIndex === 0}
                aria-label="Previous segment"
                title="Previous segment (Left arrow)"
              >
                <SkipBack size={17} />
              </button>

              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => onChangeIndex(Math.min(paper.segments.length - 1, activeIndex + 1))}
                disabled={activeIndex >= paper.segments.length - 1}
                aria-label="Next segment"
                title="Next segment (Right arrow)"
              >
                <SkipForward size={17} />
              </button>

              <span className="time-readout">
                {formatTimeMs(globalCurrentMs)} / {formatTimeMs(totalMs)}
              </span>
            </div>

            <div className="transport-group">
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={cycleSpeed}
                title="Playback speed"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                {settings.playbackRate}x
              </button>

              <button
                type="button"
                className={`btn btn-sm ${visualMode === 'paper' ? 'btn-primary' : 'btn-ghost'}`}
                onClick={() => setVisualMode((m) => (m === 'lecture' ? 'paper' : 'lecture'))}
                title="Switch between Lecture Stage and Annotated Paper view (M)"
              >
                <SplitSquareHorizontal size={15} />
                <span className="hide-mobile">{visualMode === 'lecture' ? 'Paper' : 'Stage'}</span>
              </button>

              <button
                type="button"
                className={`btn btn-ghost btn-icon`}
                onClick={() => setShowCaptions((v) => !v)}
                aria-label="Toggle captions"
                title="Toggle captions (C)"
                style={{ color: showCaptions ? 'var(--accent-bright)' : undefined }}
              >
                <Captions size={17} />
              </button>

              <div className="export-menu-wrap">
                <button
                  type="button"
                  className="btn btn-ghost btn-icon"
                  onClick={() => setExportMenuOpen((v) => !v)}
                  aria-label="Export video or captions"
                  title="Export video, captions, or chapters"
                >
                  <Download size={17} />
                </button>
                {exportMenuOpen && (
                  <div className="export-menu">
                    <button type="button" onClick={handleExportWebm}>
                      <Film size={15} />
                      <span>Export Video (.webm)</span>
                    </button>
                    <button type="button" onClick={handleExportSrt}>
                      <FileText size={15} />
                      <span>Download Captions (.srt)</span>
                    </button>
                    <button type="button" onClick={handleCopyChapters}>
                      <Captions size={15} />
                      <span>Copy YouTube Chapters</span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                title="Fullscreen"
              >
                {isFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {exportStatus && (
        <div
          role="status"
          style={{
            padding: '10px 14px',
            borderRadius: 10,
            background: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
            fontSize: '0.84rem',
            color: 'var(--accent-bright)',
          }}
        >
          {exportStatus}
        </div>
      )}

      <div className="video-info-bar">
        <div>
          <h1>{paper.title}</h1>
          <p className="video-info-authors">
            {paper.authors} · {paper.venue}
          </p>
        </div>
        <div className="paper-meta-row">
          <span className="chip">{paper.chapters.length} chapters</span>
          <span className="chip">{paper.segments.length} beats</span>
          {paper.symbolRegistry.length > 0 && (
            <span className="chip chip-sage">{paper.symbolRegistry.length} symbols mapped</span>
          )}
        </div>
      </div>
    </div>
  );
}
