import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  Download,
  FileText,
  Film,
  Maximize2,
  Minimize2,
  SplitSquareHorizontal,
} from 'lucide-react';
import type {
  PaperAssetRecord,
  PaperAudioRecord,
  PaperDocument,
  VisualMode,
} from '../types/paper';
import {
  renderDisplayEquationHtml,
  renderInlineSymbolHtml,
  renderProseWithInlineMath,
  resolveActiveCueIndex,
} from '../lib/mathSpeech';
import {
  buildSrtCaptions,
  buildYouTubeChaptersText,
  exportPaperVideoWebm,
  triggerTextDownload,
} from '../lib/videoExporter';
import type { PaperPlayer } from '../lib/playback/PaperPlayer';
import { usePlaybackPosition } from '../lib/playback/usePaperPlayer';
import { hasPages } from '../lib/paperView';

interface CinemaPlayerProps {
  paper: PaperDocument;
  player: PaperPlayer;
  assets: Record<string, PaperAssetRecord>;
  audioMap: Record<string, PaperAudioRecord>;
  onSelectSymbol: (symbol: string) => void;
}

export function CinemaPlayer({
  paper,
  player,
  assets,
  audioMap,
  onSelectSymbol,
}: CinemaPlayerProps) {
  const frameRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const captionsRef = useRef<HTMLDivElement | null>(null);

  const [visualMode, setVisualMode] = useState<VisualMode>('lecture');
  const [showCaptions, setShowCaptions] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const {
    segmentIndex: activeIndex,
    wordIndex: activeWordIdx,
    elapsedMs,
    durationMs: segDurationMs,
    isPlaying,
  } = usePlaybackPosition(player);
  const segment = paper.segments[activeIndex] || paper.segments[0];
  const wordTimings = player.wordTimingsOf(activeIndex);

  // Track fullscreen changes
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Keep the spoken word visible when the text is taller than its box
  useEffect(() => {
    if (!isPlaying) return;
    for (const pane of [stageRef.current, captionsRef.current]) {
      const word = pane?.querySelector('.word-token.active');
      if (!pane || !word) continue;
      const box = pane.getBoundingClientRect();
      const at = word.getBoundingClientRect();
      if (at.top < box.top || at.bottom > box.bottom - 8) {
        pane.scrollBy({ top: at.top - box.top - box.height / 3, behavior: 'smooth' });
      }
    }
  }, [activeIndex, activeWordIdx, isPlaying]);

  useEffect(() => {
    stageRef.current?.scrollTo({ top: 0 });
    captionsRef.current?.scrollTo({ top: 0 });
  }, [activeIndex]);

  // Keyboard shortcuts on desktop. Playback keys live in TransportBar.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'c' || e.key === 'C') {
        setShowCaptions((v) => !v);
      } else if (e.key === 'm' || e.key === 'M') {
        setVisualMode((m) => (m === 'lecture' ? 'paper' : 'lecture'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const toggleFullscreen = async () => {
    // The playback bar sits outside this frame, so the whole workspace goes fullscreen with it.
    const workspace = frameRef.current?.closest('.watch-workspace');
    if (!workspace) return;
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    } else {
      await workspace.requestFullscreen().catch(() => {});
    }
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
    player.pause();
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

  const activeTermIdx = resolveActiveCueIndex(
    segment.spokenText,
    segment.equationTerms,
    elapsedMs,
    segDurationMs,
    wordTimings
  );

  const activeCalloutIdx = resolveActiveCueIndex(
    segment.spokenText,
    segment.callouts,
    elapsedMs,
    segDurationMs,
    wordTimings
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
                    : hasPages(paper)
                      ? `p. ${segment.pageNumber}`
                      : 'Text'}
            </span>
            <strong>{segment.chapterTitle}</strong>
          </div>
        </div>

        {/* Main Cinema Stage */}
        <div ref={stageRef} className="stage-body">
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
                {hasPages(paper) && `Page ${segment.pageNumber} · `}
                {paper.title}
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
                    {hasPages(paper) && `Page ${segment.pageNumber} · `}Verbatim Caption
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
          <div ref={captionsRef} className="captions-strip" aria-live="off">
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

        {/* View options */}
        <div className="stage-tools">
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

          {document.fullscreenEnabled && (
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={toggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              title="Fullscreen"
            >
              {isFullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
            </button>
          )}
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
            {[paper.authors, paper.venue].filter(Boolean).join(' · ')}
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
