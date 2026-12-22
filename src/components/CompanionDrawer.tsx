import { useEffect, useRef, useState } from 'react';
import { BookText, MessageSquare, Send, Sigma } from 'lucide-react';
import type { PaperDocument } from '../types/paper';
import { formatTimeMs, renderInlineSymbolHtml } from '../lib/mathSpeech';

interface CompanionDrawerProps {
  paper: PaperDocument;
  activeIndex: number;
  highlightedSymbol: string | null;
  onJumpSegment: (index: number) => void;
  onAskQuestion: (question: string) => Promise<string>;
  onPauseForQuestion: () => void;
}

type DrawerTab = 'script' | 'symbols' | 'ask';

interface QaMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

export function CompanionDrawer({
  paper,
  activeIndex,
  highlightedSymbol,
  onJumpSegment,
  onAskQuestion,
  onPauseForQuestion,
}: CompanionDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('script');
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  const [messages, setMessages] = useState<QaMessage[]>([]);
  const activeRowRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (highlightedSymbol) {
      setTab('symbols');
    }
  }, [highlightedSymbol]);

  useEffect(() => {
    if (tab === 'script' && activeRowRef.current) {
      activeRowRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeIndex, tab]);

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

  let runningMs = 0;
  let lastChapter = '';

  return (
    <aside className="companion-panel" aria-label="Paper chapters, symbols, and Q&A">
      <div className="companion-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'script'}
          className={`companion-tab ${tab === 'script' ? 'active' : ''}`}
          onClick={() => setTab('script')}
        >
          <BookText size={15} />
          <span>Script</span>
        </button>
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
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'ask'}
          className={`companion-tab ${tab === 'ask' ? 'active' : ''}`}
          onClick={() => setTab('ask')}
        >
          <MessageSquare size={15} />
          <span>Raise Hand</span>
        </button>
      </div>

      {tab === 'script' && (
        <div className="companion-scroll">
          {paper.segments.map((seg, idx) => {
            const stamp = formatTimeMs(runningMs);
            runningMs += seg.estimatedDurationMs;
            const showHeader = seg.chapterTitle !== lastChapter;
            lastChapter = seg.chapterTitle;
            return (
              <div key={seg.id}>
                {showHeader && <div className="chapter-divider">{seg.chapterTitle}</div>}
                <button
                  ref={idx === activeIndex ? activeRowRef : null}
                  type="button"
                  className={`segment-row ${idx === activeIndex ? 'active' : ''}`}
                  onClick={() => onJumpSegment(idx)}
                >
                  <div className="segment-row-head">
                    <span>
                      {stamp} · p.{seg.pageNumber}
                    </span>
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
                            : 'Text'}
                    </span>
                  </div>
                  <div className="segment-row-text">
                    {seg.type === 'equation' ? seg.spokenText : seg.displayText}
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'symbols' && (
        <div className="companion-scroll">
          {paper.symbolRegistry.length === 0 ? (
            <p style={{ padding: 14, fontSize: '0.86rem', color: 'var(--text-secondary)' }}>
              No dedicated mathematical symbol glossary was extracted for this paper yet. Add a
              Gemini or OpenAI key in Settings to extract full symbol tables automatically.
            </p>
          ) : (
            paper.symbolRegistry.map((sym) => {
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
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.74rem', color: 'var(--text-muted)' }}>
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
            })
          )}
        </div>
      )}

      {tab === 'ask' && (
        <div className="qa-wrap">
          <div className="qa-messages">
            {messages.length === 0 ? (
              <div style={{ padding: 10, color: 'var(--text-secondary)', fontSize: '0.86rem', lineHeight: 1.55 }}>
                Pause anytime to ask a question about the current equation, figure, or claim on
                screen—for example:
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
                  {[
                    'Break down this equation one step slower.',
                    'Why did the authors make this design choice?',
                    'What is the takeaway from this figure?',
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
