import { useEffect, useMemo, useRef, useState } from 'react';
import { BookText, MessageSquare, Send, Sigma, X } from 'lucide-react';
import type { PaperAssetRecord, PaperDocument, PaperSegment } from '../types/paper';
import { hasPages } from '../lib/paperView';
import {
  formatTimeMs,
  renderDisplayEquationHtml,
  renderInlineSymbolHtml,
  renderProseWithInlineMath,
} from '../lib/mathSpeech';

interface CompanionDrawerProps {
  paper: PaperDocument;
  assets: Record<string, PaperAssetRecord>;
  activeIndex: number;
  highlightedSymbol: string | null;
  onJumpSegment: (index: number) => void;
  onAskQuestion: (question: string) => Promise<string>;
  onPauseForQuestion: () => void;
  /** List sections instead of every passage, for a screen that already shows the full text */
  outline?: boolean;
  onClose?: () => void;
}

type DrawerTab = 'script' | 'symbols' | 'ask';
type ScriptFilter = 'all' | 'equations' | 'figures';

interface QaMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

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
  highlightedSymbol,
  onJumpSegment,
  onAskQuestion,
  onPauseForQuestion,
  outline = false,
  onClose,
}: CompanionDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('script');
  const [filter, setFilter] = useState<ScriptFilter>('all');
  const hasSymbols = paper.symbolRegistry.length > 0;
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [messages, setMessages] = useState<QaMessage[]>([]);
  const activeRowRef = useRef<HTMLButtonElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (highlightedSymbol && hasSymbols) {
      setTab('symbols');
    }
  }, [hasSymbols, highlightedSymbol]);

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
    setMessages((prev) => [...prev, { id: `u_${Date.now()}`, role: 'user', text: q }]);
    setAsking(true);
    try {
      const answer = await onAskQuestion(q);
      setMessages((prev) => [
        ...prev,
        { id: `a_${Date.now()}`, role: 'assistant', text: answer },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          text: err instanceof Error ? err.message : 'Could not reach the Q&A assistant.',
        },
      ]);
    } finally {
      setAsking(false);
    }
  };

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
      <div className="companion-tabs" role="tablist" style={{ gridTemplateColumns: `repeat(${hasSymbols ? 3 : 2}, 1fr)${onClose ? ' auto' : ''}` }}>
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
            <span>Symbols ({paper.symbolRegistry.length})</span>
          </button>
        )}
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
              const isFocus = highlightedSymbol === sym.symbol;
              const firstSegIdx = paper.segments.findIndex(
                (s) =>
                  s.activeSymbols?.includes(sym.symbol) ||
                  s.chapterTitle === sym.firstChapter
              );
              return (
                <div
                  key={sym.symbol}
                  className="symbol-row"
                  style={isFocus ? { borderColor: 'var(--accent)' } : undefined}
                >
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

      {tab === 'ask' && (
        <div className="qa-wrap">
          <div className="qa-messages">
            {messages.length === 0 ? (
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
              messages.map((m) => (
                <div key={m.id} className={`qa-bubble ${m.role}`}>
                  {m.text}
                </div>
              ))
            )}
            {asking && <div className="qa-bubble assistant">Thinking through the paper…</div>}
          </div>

          <form className="qa-form" onSubmit={handleAsk}>
            <input
              type="text"
              className="text-input"
              placeholder="Ask about this moment…"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={asking}
            />
            <button
              type="submit"
              className="btn btn-primary btn-icon"
              disabled={asking || !question.trim()}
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
