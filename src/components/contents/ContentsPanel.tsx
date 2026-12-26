import { useEffect, useMemo, useRef, type ComponentProps, type ReactNode } from 'react';
import { Image, Table, X } from 'lucide-react';
import type { PaperAssetRecord, PaperDocument, PaperSegment } from '../../types/paper';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { useCurrentPassage, usePassageInView } from '../../lib/playback/usePaperPlayer';
import { formatTimeMs } from '../../lib/speechTime';
import { hasPages } from '../../lib/paperView';
import { equationNumber, figureName, isFloat } from '../../lib/reader/document';
import { proseHtml, texHtml } from '../../lib/tex';
import { NotesPanel } from '../NotesPanel';
import { ReferencesTab } from '../references/ReferencesTab';
import type { ReferencesHome } from '../references/SourceDetails';
import { FitMath } from '../site/Cover';
import { SectionList } from './SectionList';
import { useSwipeDown } from './useSwipeDown';
import './contents.css';

export type ContentsTab = 'sections' | 'figures' | 'equations' | 'references' | 'notes';

interface ContentsPanelProps extends ComponentProps<typeof NotesPanel> {
  assets: Record<string, PaperAssetRecord>;
  tab: ContentsTab;
  onChangeTab: (tab: ContentsTab) => void;
  /** Knows where the voice is, and what the reader looks at */
  player: PaperPlayer;
  /** How long a passage takes, in milliseconds */
  lengthOf: (index: number) => number;
  onJump: (index: number) => void;
  onClose: () => void;
  /** The works that the paper cites */
  sources: ReferencesHome;
  /** Shows a passage where the paper names one of them */
  onShowCited: (index: number, ref: number) => void;
}

interface Item {
  segment: PaperSegment;
  index: number;
  /** When it comes up, and on which page */
  where: string;
}

/** What is in the open paper: its sections, figures and equations, and the reader's notes. */
export function ContentsPanel({ assets, tab, onChangeTab, player, lengthOf, onJump, onClose, sources, onShowCited, ...notes }: ContentsPanelProps) {
  const { paper } = notes;
  const inView = usePassageInView(player);
  const spoken = useCurrentPassage(player);
  const panel = useRef<HTMLElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);
  const swipe = useSwipeDown(panel, onClose);

  const hasReferences = sources.references.list.length > 0;
  const tabs = useMemo(() => {
    const has = { sections: true, figures: paper.segments.some(isFloat), equations: hasEquations(paper), references: hasReferences, notes: true };
    return TABS.filter(({ id }) => has[id]);
  }, [hasReferences, paper]);
  const shown = tabs.some(({ id }) => id === tab) ? tab : 'sections';

  // The list opens at the section on the screen, and then follows it from one section to the next
  const followed = useRef<Element | null>(null);
  useEffect(() => {
    const here = shown === 'sections' ? list.current?.querySelector<HTMLElement>('[aria-current]') : null;
    const before = followed.current;
    followed.current = here ?? null;
    if (!list.current || !here || here === before) return;
    // Only this list may move. scrollIntoView would scroll the page too.
    const top = here.offsetTop - list.current.clientHeight / 3;
    list.current.scrollTo({ top, behavior: before ? 'smooth' : 'instant' });
  }, [inView, shown]);

  const itemsOf = (wanted: (s: PaperSegment) => boolean): Item[] => {
    const items: Item[] = [];
    let ms = 0;
    paper.segments.forEach((segment, index) => {
      const page = hasPages(paper) ? ` · Page ${segment.pageNumber}` : '';
      if (wanted(segment)) items.push({ segment, index, where: formatTimeMs(ms) + page });
      ms += lengthOf(index);
    });
    return items;
  };
  const pictureOf = ({ assetKey }: PaperSegment) => (assetKey ? assets[assetKey] : undefined);

  return (
    <aside ref={panel} className="companion-panel" aria-label="Contents and notes">
      <header className="cp-head" {...swipe}>
        <div className="cp-tabs" role="tablist">
          {tabs.map(({ id, name }) => (
            <button key={id} type="button" role="tab" aria-selected={shown === id} onClick={() => onChangeTab(id)}>
              {name}
            </button>
          ))}
        </div>
        <button type="button" className="cp-close" onClick={onClose} aria-label="Close panel">
          <X size={20} strokeWidth={2.4} />
        </button>
      </header>

      <div key={shown} ref={list} className={`cp-list cp-${shown}`} role="tabpanel">
        {shown === 'sections' && <SectionList {...{ paper, lengthOf }} activeIndex={inView} voiceIndex={spoken} onOpen={onJump} />}
        {shown === 'figures' &&
          itemsOf(isFloat).map((item) => <FigureCard key={item.index} {...item} picture={pictureOf(item.segment)} onJump={onJump} />)}
        {shown === 'equations' && (
          <>
            {itemsOf((s) => s.type === 'equation').map((item) => (
              <EquationCard key={item.index} {...item} picture={pictureOf(item.segment)} onJump={onJump} />
            ))}
            <Symbols paper={paper} onJump={onJump} />
          </>
        )}
        {shown === 'references' && <ReferencesTab paper={paper} home={sources} onShowCited={onShowCited} />}
        {shown === 'notes' && <NotesPanel {...notes} />}
      </div>
    </aside>
  );
}

const TABS: { id: ContentsTab; name: string }[] = [
  { id: 'sections', name: 'Sections' },
  { id: 'figures', name: 'Figures' },
  { id: 'equations', name: 'Equations' },
  { id: 'references', name: 'Refs' },
  { id: 'notes', name: 'Notes' },
];

const hasEquations = ({ segments, symbolRegistry }: PaperDocument) => symbolRegistry.length > 0 || segments.some((s) => s.type === 'equation');

interface CardProps extends Item {
  picture?: PaperAssetRecord;
  onJump: (index: number) => void;
}

function FigureCard({ segment, index, where, picture, onJump }: CardProps) {
  const label = figureName(segment);
  // The caption starts with the label, which stands above it already
  const printed = segment.figureCaption ?? '';
  const caption = printed.slice(printed.startsWith(label) ? label.length : 0).replace(/^[\s.:|]+/, '');
  return (
    <Card {...{ index, where, onJump }} name={label}>
      <span className="cp-picture">
        {picture ? <img src={picture.dataUrl} alt="" loading="lazy" /> : segment.type === 'table' ? <Table size={26} /> : <Image size={26} />}
      </span>
      {caption && <span className="cp-caption" dangerouslySetInnerHTML={{ __html: proseHtml(caption) }} />}
    </Card>
  );
}

function EquationCard({ segment, index, where, picture, onJump }: CardProps) {
  const number = equationNumber(segment);
  return (
    <Card {...{ index, where, onJump }} name={number ? `Equation ${number}` : 'Equation'}>
      {segment.latex ? (
        <FitMath className="cp-picture" latex={segment.latex} />
      ) : (
        <span className="cp-picture">{picture ? <img src={picture.dataUrl} alt="" loading="lazy" /> : segment.displayText}</span>
      )}
    </Card>
  );
}

function Card({ index, name, where, onJump, children }: { index: number; name: string; where: string; onJump: (index: number) => void; children: ReactNode }) {
  return (
    <button type="button" className="cp-card" onClick={() => onJump(index)}>
      <span className="cp-name">{name}</span>
      <span className="cp-where">{where}</span>
      {children}
    </button>
  );
}

function Symbols({ paper, onJump }: { paper: PaperDocument; onJump: (index: number) => void }) {
  if (paper.symbolRegistry.length === 0) return null;
  return (
    <section className="cp-symbols">
      <h3>Symbols</h3>
      {paper.symbolRegistry.map(({ symbol, spoken, meaning, firstChapter }) => {
        const first = paper.segments.findIndex((s) => s.activeSymbols?.includes(symbol) || s.chapterTitle === firstChapter);
        return (
          <button key={symbol} type="button" disabled={first < 0} onClick={() => onJump(first)}>
            <span className="cp-symbol" dangerouslySetInnerHTML={{ __html: texHtml(symbol) }} />
            <span>
              {meaning}
              <small>Said “{spoken}”</small>
            </span>
          </button>
        );
      })}
    </section>
  );
}
