import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { BookText, Highlighter, MessageSquare, Send, Sigma, Trash2, X } from 'lucide-react';
import type { Exchange, PaperAssetRecord, PaperDocument, PaperSegment } from '../types/paper';
import type { NoteDraft, PaperNotebook } from '../lib/useNotebook';
import { hasPages } from '../lib/paperView';
import {
  formatTimeMs,
  renderDisplayEquationHtml,
  renderInlineSymbolHtml,
  renderProseWithInlineMath,
} from '../lib/mathSpeech';
import { AnswerText } from './AnswerText';
import { NotesPanel } from './NotesPanel';

interface CompanionDrawerProps {
  paper: PaperDocument;
  assets: Record<string, PaperAssetRecord>;
  activeIndex: number;
  onJumpSegment: (index: number) => void;
  onAskQuestion: (question: string) => Promise<Exchange>;
  onPauseForQuestion: () => void;
  notebook: PaperNotebook;
  /** Where the voice is, down to the word */
  spot: ComponentProps<typeof NotesPanel>['spot'];
  onNote: (draft: NoteDraft) => void;
  /** Shows a passage without moving the voice */
  onShow: (at: string) => void;
  /** List sections instead of every passage, for a screen that already shows the full text */
  outline?: boolean;
  onClose?: () => void;
}

type DrawerTab = 'script' | 'symbols' | 'notes' | 'ask';
type ScriptFilter = 'all' | 'equations' | 'figures';

const rowTexts = new WeakMap<PaperSegment, string>();

/** A row's words with their formulas set as math. Kept, because every row is drawn again as the voice moves on. */
function rowText(seg: PaperSegment): string {
  let html = rowTexts.get(seg);
  if (html === undefined) {
    const isVisual = seg.type === 'figure' || seg.type === 'table';
    html = renderProseWithInlineMath(
      seg.type === 'equation' ? seg.spokenText : (isVisual && seg.figureCaption) || seg.displayText
    );
    rowTexts.set(seg, html);
  }
  return html;
}

export function CompanionDrawer({
  paper,
  assets,
  activeIndex,
  onJumpSegment,
  onAskQuestion,
  onPauseForQuestion,
  notebook,
  spot,
  onNote,
  onShow,
  outline = false,
  onClose,
}: CompanionDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('script');
  const [filter, setFilter] = useState<ScriptFilter>('all');
  const hasSymbols = paper.symbolRegistry.length > 0;
  const [question, setQuestion] = useState('');
  /** The question that waits for its answer */
  const [asking, setAsking] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const { exchanges, addExchange, removeExchange } = notebook;
  const activeRowRef = useRef<HTMLButtonElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const row = activeRowRef.current;
    const list = scrollRef.current;
    if (tab !== 'script' || filter !== 'all' || !row || !list) return;
    // Scroll only this list. scrollIntoView would also scroll the page, hiding the player on phones.
    const rowBox = row.getBoundingClientRect();
    const listBox = list.getBoundingClientRect();
    if (rowBox.top < listBox.top) {
      list.scrollBy({ top: rowBox.top - listBox.top - 8, behavior: 'smooth' });
    } else if (rowBox.bottom > listBox.bottom) {
      list.scrollBy({ top: rowBox.bottom - listBox.bottom + 8, behavior: 'smooth' });
    }
  }, [activeIndex, filter, tab]);

  const counts = useMemo(() => {
    let equations = 0;
    let figures = 0;
    for (const s of paper.segments) {
      if (s.type === 'equation') equations += 1;
      if (s.type === 'figure' || s.type === 'table') figures += 1;
    }
    return { equations, figures };
  }, [paper.segments]);

  const segmentTimestamps = useMemo(() => {
    const out: string[] = [];
    let ms = 0;
    for (const s of paper.segments) {
      out.push(formatTimeMs(ms));
      ms += s.estimatedDurationMs;
    }
    return out;
  }, [paper.segments]);

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (!q || asking) return;
    onPauseForQuestion();
    setQuestion('');
    setProblem('');
    setAsking(q);
    try {
      addExchange(await onAskQuestion(q));
    } catch (err) {
      // The question goes back into its field, ready to be sent again
      setQuestion((typed) => typed || q);
      setProblem(err instanceof Error ? err.message : 'Your question could not be sent. Check your connection.');
    } finally {
      setAsking(null);
    }
  };

  // The latest answer is in view when the tab opens and when one arrives
  const messagesRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const list = messagesRef.current;
    const last = list?.querySelector<HTMLElement>('.exchange:last-of-type');
    if (list && last) list.scrollTop = last.offsetTop - list.offsetTop;
  }, [asking, exchanges, tab]);

  let lastChapter = '';
  const visibleSegments = paper.segments
    .map((seg, idx) => ({ seg, idx }))
    .filter(({ seg }) => {
      if (filter === 'equations') return seg.type === 'equation';
      if (filter === 'figures') return seg.type === 'figure' || seg.type === 'table';
      return !outline || seg.type === 'heading';
    });
  // The sections list marks the section being read, not only its heading
  const activeRow =
    outline && filter === 'all' ? visibleSegments.filter(({ idx }) => idx <= activeIndex).pop()?.idx : activeIndex;

  return (
    <aside className="companion-panel" aria-label="Paper read-along, symbols, and Q&A">
      <div className="companion-tabs" role="tablist" style={{ gridTemplateColumns: `repeat(${hasSymbols ? 4 : 3}, 1fr)${onClose ? ' auto' : ''}` }}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'script'}
          className={`companion-tab ${tab === 'script' ? 'active' : ''}`}
          onClick={() => setTab('script')}
        >
          <BookText size={15} />
          <span>{outline ? 'Contents' : 'Read Along'}</span>
        </button>
        {hasSymbols && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'symbols'}
            className={`companion-tab ${tab === 'symbols' ? 'active' : ''}`}
            onClick={() => setTab('symbols')}
          >
            <Sigma size={15} />
            <span>Symbols</span>
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'notes'}
          className={`companion-tab ${tab === 'notes' ? 'active' : ''}`}
          onClick={() => setTab('notes')}
        >
          <Highlighter size={15} />
          <span>Notes</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ask'}
          className={`companion-tab ${tab === 'ask' ? 'active' : ''}`}
          onClick={() => setTab('ask')}
        >
          <MessageSquare size={15} />
          <span>Ask</span>
        </button>
        {onClose && (
          <button type="button" className="companion-tab" onClick={onClose} aria-label="Close panel">
            <X size={17} />
          </button>
        )}
      </div>

      {tab === 'script' && (
        <>
          <div className="drawer-filter-bar" role="group" aria-label="Filter paper beats">
            <button
              type="button"
              className={`filter-pill ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              {outline ? 'Sections' : `All (${paper.segments.length})`}
            </button>
            <button
              type="button"
              className={`filter-pill ${filter === 'equations' ? 'active' : ''}`}
              onClick={() => setFilter('equations')}
            >
              Equations ({counts.equations})
            </button>
            <button
              type="button"
              className={`filter-pill ${filter === 'figures' ? 'active' : ''}`}
              onClick={() => setFilter('figures')}
            >
              Figures ({counts.figures})
            </button>
          </div>

          <div ref={scrollRef} className="companion-scroll">
            {visibleSegments.length === 0 ? (
              <p style={{ padding: 14, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
                No {filter} detected in this paper yet.
              </p>
            ) : (
              visibleSegments.map(({ seg, idx }) => {
                const showHeader = !outline && filter === 'all' && seg.chapterTitle !== lastChapter;
                lastChapter = seg.chapterTitle;
                const figAsset =
                  (seg.type === 'figure' || seg.type === 'table') && seg.assetKey
                    ? assets[seg.assetKey]
                    : null;

                return (
                  <div key={seg.id}>
                    {showHeader && <div className="chapter-divider">{seg.chapterTitle}</div>}
                    <button
                      ref={idx === activeRow ? activeRowRef : null}
                      type="button"
                      className={`segment-row ${idx === activeRow ? 'active' : ''}`}
                      onClick={() => onJumpSegment(idx)}
                    >
                      <div className="segment-row-head">
                        <span>
                          {segmentTimestamps[idx]}
                          {hasPages(paper) && ` · p.${seg.pageNumber}`}
                        </span>
                        {!(outline && seg.type === 'heading') && (
                          <span
                            className={`chip ${
                              seg.type === 'equation'
                                ? 'chip-amber'
                                : seg.type === 'figure' || seg.type === 'table'
                                  ? 'chip-sage'
                                  : ''
                            }`}
                            style={{ padding: '1px 6px', fontSize: '0.68rem' }}
                          >
                            {seg.type === 'equation'
                              ? seg.equationLabel || 'Eq'
                              : seg.type === 'figure'
                                ? seg.figureLabel || 'Fig'
                                : seg.type === 'table'
                                  ? seg.figureLabel || 'Table'
                                  : seg.type === 'heading'
                                    ? 'Section'
                                    : 'Verbatim'}
                          </span>
                        )}
                      </div>

                      {figAsset && (
                        <div className="drawer-fig-thumb">
                          <img src={figAsset.dataUrl} alt={seg.figureLabel || 'Figure'} />
                        </div>
                      )}

                      {seg.type === 'equation' && seg.latex && filter === 'equations' && (
                        <div
                          className="drawer-eq-preview"
                          dangerouslySetInnerHTML={{
                            __html: renderDisplayEquationHtml(seg.latex, null),
                          }}
                        />
                      )}

                      <div className="segment-row-text" dangerouslySetInnerHTML={{ __html: rowText(seg) }} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}

      {tab === 'symbols' && (
        <div className="companion-scroll">
          {paper.symbolRegistry.map((sym) => {
              const firstSegIdx = paper.segments.findIndex(
                (s) =>
                  s.activeSymbols?.includes(sym.symbol) ||
                  s.chapterTitle === sym.firstChapter
              );
              return (
                <div key={sym.symbol} className="symbol-row">
                  <div className="symbol-row-top">
                    <span
                      className="symbol-math"
                      dangerouslySetInnerHTML={{ __html: renderInlineSymbolHtml(sym.symbol) }}
                    />
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '0.74rem',
                        color: 'var(--text-muted)',
                      }}
                    >
                      “{sym.spoken}”
                    </span>
                  </div>
                  <p className="symbol-meaning">{sym.meaning}</p>
                  {firstSegIdx >= 0 && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ alignSelf: 'flex-start', paddingLeft: 0 }}
                      onClick={() => onJumpSegment(firstSegIdx)}
                    >
                      Jump to introduction →
                    </button>
                  )}
                </div>
              );
            })}
        </div>
      )}

      {tab === 'notes' && <NotesPanel {...{ paper, notebook, spot, onNote, onShow }} />}

      {tab === 'ask' && (
        <div className="qa-wrap">
          <div className="qa-messages" ref={messagesRef}>
            {notebook.enabled && notebook.status === 'error' && (
              <p className="panel-note">
                Your earlier questions could not be loaded.{' '}
                <button type="button" className="text-btn" onClick={notebook.retry}>
                  Try again
                </button>
              </p>
            )}
            {exchanges.length === 0 && !asking ? (
              <div
                style={{
                  padding: 10,
                  color: 'var(--text-secondary)',
                  fontSize: '0.86rem',
                  lineHeight: 1.55,
                }}
              >
                Pause anytime to ask a question about the current equation, figure, or paragraph on
                screen—for example:
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                  {[
                    'Break down this equation one step slower.',
                    'Why did the authors make this design choice?',
                    'What is the key takeaway from this figure?',
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="btn btn-sm"
                      style={{ justifyContent: 'flex-start', textAlign: 'left' }}
                      onClick={() => setQuestion(prompt)}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              exchanges.map((e) => (
                <div key={e.id} className="exchange">
                  <div className="qa-bubble user">
                    {e.placeLabel && (
                      <button
                        type="button"
                        className="exchange-place one-line"
                        disabled={e.segmentIndex === undefined}
                        onClick={() => onShow(String(e.segmentIndex))}
                      >
                        {e.placeLabel}
                      </button>
                    )}
                    {e.question}
                  </div>
                  <div className="qa-bubble assistant">
                    <AnswerText answer={e.answer} />
                    <button
                      type="button"
                      className="exchange-remove"
                      aria-label="Delete this question and its answer"
                      onClick={() => {
                        if (!window.confirm('Delete this question and its answer?')) return;
                        removeExchange(e).catch(() => setProblem('This could not be deleted. Check your connection and try again.'));
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))
            )}
            {asking && (
              <div className="exchange">
                <div className="qa-bubble user">{asking}</div>
                <div className="qa-bubble assistant" role="status">
                  Thinking through the paper…
                </div>
              </div>
            )}
          </div>
          {problem && (
            <p className="qa-problem" role="alert">
              {problem}
            </p>
          )}

          <form className="qa-form" onSubmit={handleAsk}>
            <input
              type="text"
              className="text-input"
              placeholder="Ask about this moment…"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={asking !== null}
            />
            <button
              type="submit"
              className="btn btn-primary btn-icon"
              disabled={asking !== null || !question.trim()}
              aria-label="Send question"
            >
              <Send size={16} />
            </button>
          </form>
        </div>
      )}
    </aside>
  );
}
