import { useRef, useState } from 'react';
import {
  Clock,
  FileUp,
  Link2,
  Play,
  SlidersHorizontal,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  CompileProgress,
  MathMode,
  PaperDocument,
  ServerKeyStatus,
  UserSettings,
} from '../types/paper';
import { formatTimeMs } from '../lib/mathSpeech';
import { SAMPLE_PAPER, SAMPLE_PAPER_ASSETS } from '../lib/samplePaper';

interface UploadStudioProps {
  papers: PaperDocument[];
  settings: UserSettings;
  serverKeys: ServerKeyStatus;
  compileProgress: CompileProgress;
  errorMessage: string | null;
  onDismissError: () => void;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  onOpenSettings: () => void;
  onUploadPdfFile: (file: File) => void;
  onSubmitArxiv: (input: string) => void;
  onOpenPaper: (paper: PaperDocument) => void;
  onDeletePaper: (paper: PaperDocument) => void;
}

export function UploadStudio({
  papers,
  settings,
  serverKeys,
  compileProgress,
  errorMessage,
  onDismissError,
  onUpdateSettings,
  onOpenSettings,
  onUploadPdfFile,
  onSubmitArxiv,
  onOpenPaper,
  onDeletePaper,
}: UploadStudioProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [arxivInput, setArxivInput] = useState('');

  const isBusy =
    compileProgress.stage !== 'idle' &&
    compileProgress.stage !== 'done' &&
    compileProgress.stage !== 'error';

  const hasAiKey = Boolean(
    settings.geminiApiKey || settings.openaiApiKey || serverKeys.gemini || serverKeys.openai
  );
  const hasVoiceKey = Boolean(settings.elevenLabsApiKey || serverKeys.elevenlabs);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0 || isBusy) return;
    const pdf = files[0];
    if (!pdf.name.toLowerCase().endsWith('.pdf') && pdf.type !== 'application/pdf') {
      return;
    }
    onUploadPdfFile(pdf);
  };

  const handleArxivSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!arxivInput.trim() || isBusy) return;
    onSubmitArxiv(arxivInput.trim());
  };

  const mathModes: { id: MathMode; label: string }[] = [
    { id: 'professor', label: 'Professor' },
    { id: 'guided', label: 'Guided' },
    { id: 'strict', label: 'Strict Math' },
  ];

  return (
    <main className="studio-main">
      <section className="hero-intro">
        <h1>Audible &amp; Kindle, built for scientific papers.</h1>
        <p>
          Drop in any PDF or arXiv link to read and listen word-for-word—with equations translated
          into natural professor speech, term-by-term math spotlighting, and crisp figures with
          their full captions synchronized right as they&apos;re cited.
        </p>
      </section>

      <section className="upload-panel" aria-label="Upload research paper">
        <div
          id="pdf-dropzone"
          className={`dropzone ${isDragging ? 'dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            if (!isBusy) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            handleFiles(e.dataTransfer.files);
          }}
        >
          <input
            ref={fileInputRef}
            id="pdf-file-input"
            type="file"
            accept="application/pdf,.pdf"
            style={{ display: 'none' }}
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <span className="dropzone-icon" aria-hidden="true">
            <FileUp size={24} />
          </span>
          <p className="dropzone-title">Drop a research PDF here, or tap to choose from device</p>
          <p className="dropzone-sub">
            100% literal body prose extracted in column order—never summarized into a podcast.
            Equations and figures are enriched surgically and synced across desktop and phone.
          </p>
          <button
            type="button"
            id="choose-pdf-btn"
            className="btn btn-primary"
            disabled={isBusy}
            onClick={() => fileInputRef.current?.click()}
          >
            <FileUp size={16} />
            <span>Choose PDF</span>
          </button>
        </div>

        <form className="arxiv-row" onSubmit={handleArxivSubmit}>
          <input
            id="arxiv-url-input"
            type="text"
            className="text-input"
            placeholder="Or paste an arXiv URL or ID (e.g. 1706.03762 or https://arxiv.org/abs/2305.18290)"
            value={arxivInput}
            onChange={(e) => setArxivInput(e.target.value)}
            disabled={isBusy}
          />
          <button
            type="submit"
            id="fetch-arxiv-btn"
            className="btn"
            disabled={isBusy || !arxivInput.trim()}
            style={{ whiteSpace: 'nowrap' }}
          >
            <Link2 size={16} />
            <span>Import arXiv</span>
          </button>
        </form>

        <div className="options-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.82rem', color: 'var(--text-muted)' }}>Equations:</span>
            <div className="segmented" role="group" aria-label="Equation narration mode">
              {mathModes.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className={settings.mathMode === m.id ? 'active' : ''}
                  onClick={() => onUpdateSettings({ mathMode: m.id })}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="toggle-group">
            <label className="toggle-label" title="Off: reads exact figure captions verbatim. On: adds a brief visual walkthrough.">
              <input
                type="checkbox"
                checked={settings.figureInterludes}
                onChange={(e) => onUpdateSettings({ figureInterludes: e.target.checked })}
              />
              <span>Extra figure commentary</span>
            </label>
            <label className="toggle-label">
              <input
                type="checkbox"
                checked={settings.skipBoilerplate}
                onChange={(e) => onUpdateSettings({ skipBoilerplate: e.target.checked })}
              />
              <span>Skip references</span>
            </label>
          </div>
        </div>

        {(!hasAiKey || !hasVoiceKey) && (
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              padding: '10px 14px',
              borderRadius: 10,
              background: 'rgba(245, 241, 232, 0.03)',
              border: '1px solid var(--border-subtle)',
              fontSize: '0.83rem',
              color: 'var(--text-secondary)',
            }}
          >
            <span>
              <Sparkles
                size={14}
                style={{ verticalAlign: '-2px', marginRight: 6, color: 'var(--accent-bright)' }}
              />
              {!hasAiKey && !hasVoiceKey
                ? 'Works immediately with literal PDF extraction & built-in voice. Add Gemini/OpenAI + ElevenLabs keys for professor-spoken equations, cropped figures, and studio audio.'
                : !hasVoiceKey
                  ? 'Add your ElevenLabs API key in Settings for studio narration with word-level spotlighting.'
                  : 'Add a Gemini or OpenAI API key in Settings for crisp KaTeX equations, professor math speech, and figure cropping.'}
            </span>
            <button type="button" className="btn btn-sm" onClick={onOpenSettings}>
              <SlidersHorizontal size={14} />
              <span>Configure Keys</span>
            </button>
          </div>
        )}

        {isBusy && (
          <div className="compile-progress" role="status" aria-live="polite">
            <div className="compile-progress-head">
              <span>{compileProgress.label}</span>
              <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--accent-bright)' }}>
                {compileProgress.percent}%
              </span>
            </div>
            <div className="progress-track">
              <div
                className="progress-fill"
                style={{ width: `${Math.max(4, compileProgress.percent)}%` }}
              />
            </div>
            <div className="compile-detail">{compileProgress.detail}</div>
          </div>
        )}

        {errorMessage && (
          <div className="error-alert" role="alert">
            <span>{errorMessage}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onDismissError}>
              Dismiss
            </button>
          </div>
        )}
      </section>

      {papers.length > 0 && (
        <section aria-label="Your paper library">
          <div className="section-head">
            <h2>Your Library</h2>
            <span className="section-sub">
              {papers.length} {papers.length === 1 ? 'paper' : 'papers'} synced to your account
            </span>
          </div>

          <div className="paper-grid">
            {papers.map((paper) => {
              const watchedPct =
                paper.segments.length > 0
                  ? Math.round(((paper.progressSegmentIndex || 0) / paper.segments.length) * 100)
                  : 0;
              return (
                <article key={paper.id} className="paper-card">
                  <div>
                    <div className="paper-meta-row" style={{ marginBottom: 8 }}>
                      <span className="chip">{paper.pageCount} pp</span>
                      <span className="chip">
                        <Clock size={12} />
                        {formatTimeMs(paper.estimatedDurationMs)}
                      </span>
                      {watchedPct > 0 && <span className="chip chip-amber">{watchedPct}% watched</span>}
                    </div>
                    <h3 className="paper-card-title">{paper.title}</h3>
                    <p className="paper-card-authors">{paper.authors}</p>
                  </div>

                  <div className="paper-card-foot">
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => onOpenPaper(paper)}
                    >
                      <Play size={14} fill="currentColor" />
                      <span>{watchedPct > 0 ? 'Resume' : 'Read & Watch'}</span>
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Delete ${paper.title}`}
                      onClick={() => onDeletePaper(paper)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <section aria-label="Featured sample paper">
        <div className="section-head">
          <h2>Try It Right Now</h2>
          <span className="section-sub">2m 40s excerpt preview, or import the full 15-page paper verbatim</span>
        </div>

        <article className="paper-card paper-card-featured">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="paper-meta-row">
              <span className="chip chip-amber">Excerpt Preview</span>
              <span className="chip">3 Equations</span>
              <span className="chip">Docked Figure + Caption</span>
              <span className="chip">
                <Clock size={12} />
                {formatTimeMs(SAMPLE_PAPER.estimatedDurationMs)}
              </span>
            </div>
            <h3 className="paper-card-title" style={{ fontSize: '1.5rem' }}>
              {SAMPLE_PAPER.title}
            </h3>
            <p className="paper-card-authors">{SAMPLE_PAPER.authors}</p>
            <p style={{ margin: 0, fontSize: '0.9rem', lineHeight: 1.55, color: 'var(--text-secondary)' }}>
              Preview verbatim reading with live word tracking, professor-spoken equations, and
              Figure 2 docked alongside the prose—or import the complete 15-page PDF from arXiv for
              every word.
            </p>
            <div style={{ paddingTop: 4, display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              <button
                type="button"
                id="watch-sample-btn"
                className="btn btn-primary"
                onClick={() => onOpenPaper(SAMPLE_PAPER)}
              >
                <Play size={16} fill="currentColor" />
                <span>Watch 2m Excerpt</span>
              </button>
              <button
                type="button"
                id="import-full-sample-btn"
                className="btn"
                disabled={isBusy}
                onClick={() => onSubmitArxiv('1706.03762')}
              >
                <Link2 size={16} />
                <span>Read Full 15-Page Paper (1706.03762)</span>
              </button>
            </div>
          </div>

          <div className="featured-thumb">
            <img
              src={SAMPLE_PAPER_ASSETS.fig_2.dataUrl}
              alt="Scaled Dot-Product and Multi-Head Attention diagram preview"
            />
          </div>
        </article>
      </section>
    </main>
  );
}
