import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { BookText, Highlighter, Sigma, X } from 'lucide-react';
import type { PaperAssetRecord, PaperDocument, PaperSegment } from '../types/paper';
import type { NoteDraft, PaperNotebook } from '../lib/useNotebook';
import { hasPages } from '../lib/paperView';
import {
  formatTimeMs,
  renderDisplayEquationHtml,
  renderInlineSymbolHtml,
  renderProseWithInlineMath,
} from '../lib/mathSpeech';
import { NotesPanel } from './NotesPanel';

interface CompanionDrawerProps {
  paper: PaperDocument;
  assets: Record<string, PaperAssetRecord>;
  activeIndex: number;
  onJumpSegment: (index: number) => void;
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

type DrawerTab = 'script' | 'symbols' | 'notes';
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
    <aside className="companion-panel" aria-label="Contents, symbols and notes">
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
                {filter === 'all' ? 'This paper has no section headings.' : `No ${filter} were found in this paper.`}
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
    </aside>
  );
}
