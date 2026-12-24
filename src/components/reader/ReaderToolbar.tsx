import { useEffect, useRef, useState } from 'react';
import { AArrowDown, AArrowUp, ChevronLeft, List, Type } from 'lucide-react';

export type PaperView = 'read' | 'video';
export type ReaderTheme = 'white' | 'sepia' | 'dark';

export interface ReaderLook {
  theme: ReaderTheme;
  /** Body text size in pixels */
  size: number;
}

const LOOK_KEY = 'smart_paper_reader_look_v1';
const MIN_SIZE = 14;
const MAX_SIZE = 28;
const THEMES: { id: ReaderTheme; name: string }[] = [
  { id: 'white', name: 'White' },
  { id: 'sepia', name: 'Sepia' },
  { id: 'dark', name: 'Dark' },
];

/** Room for the contents beside the paper, and for larger text */
export const WIDE_SCREEN = '(min-width: 1280px)';

/** The reader's text size and page colour, kept on this device. */
export function useReaderLook(): [ReaderLook, (patch: Partial<ReaderLook>) => void] {
  const [look, setLook] = useState<ReaderLook>(() => {
    const standard: ReaderLook = { theme: 'white', size: window.matchMedia(WIDE_SCREEN).matches ? 20 : 18 };
    try {
      return { ...standard, ...JSON.parse(localStorage.getItem(LOOK_KEY) ?? '{}') };
    } catch {
      return standard;
    }
  });
  const change = (patch: Partial<ReaderLook>) => {
    const next = { ...look, ...patch };
    setLook(next);
    try {
      localStorage.setItem(LOOK_KEY, JSON.stringify(next));
    } catch {
      // Private browsing: the choice lasts until the page closes
    }
  };
  return [look, change];
}

interface ReaderToolbarProps {
  onBack: () => void;
  view: PaperView;
  onChangeView: (view: PaperView) => void;
  look: ReaderLook;
  onChangeLook: (patch: Partial<ReaderLook>) => void;
  panelOpen: boolean;
  onTogglePanel: () => void;
}

export function ReaderToolbar({ onBack, view, onChangeView, look, onChangeLook, panelOpen, onTogglePanel }: ReaderToolbarProps) {
  const [lookOpen, setLookOpen] = useState(false);
  const menu = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!lookOpen) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menu.current?.contains(e.target as Node)) setLookOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [lookOpen]);

  return (
    <div className="rd-toolbar">
      <div className="rd-side">
        <button type="button" className="rd-round" aria-label="Back" title="Back" onClick={onBack}>
          <ChevronLeft size={22} />
        </button>
      </div>
      <div className="rd-views" role="group" aria-label="View">
        <button type="button" aria-pressed={view === 'read'} onClick={() => onChangeView('read')}>Read</button>
        <button type="button" aria-pressed={view === 'video'} onClick={() => onChangeView('video')}>Video</button>
      </div>
      <div className="rd-side">
        {view === 'read' && (
          <div className="rd-look" ref={menu}>
            <button type="button" className="rd-round" aria-expanded={lookOpen} aria-label="Text size and page colour" title="Text size and page colour" onClick={() => setLookOpen(!lookOpen)}>
              <Type size={18} />
            </button>
            {lookOpen && (
              <div className="rd-look-menu">
                <div className="rd-look-row">
                  <button type="button" className="btn" aria-label="Smaller text" disabled={look.size <= MIN_SIZE} onClick={() => onChangeLook({ size: look.size - 1 })}>
                    <AArrowDown size={18} />
                  </button>
                  <button type="button" className="btn" aria-label="Larger text" disabled={look.size >= MAX_SIZE} onClick={() => onChangeLook({ size: look.size + 1 })}>
                    <AArrowUp size={18} />
                  </button>
                </div>
                <div className="rd-look-row">
                  {THEMES.map((t) => (
                    <button key={t.id} type="button" className="rd-swatch" data-theme={t.id} aria-pressed={look.theme === t.id} onClick={() => onChangeLook({ theme: t.id })}>
                      {t.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        <button type="button" className="rd-round" aria-pressed={panelOpen} aria-label="Contents and questions" title="Contents and questions" onClick={onTogglePanel}>
          <List size={20} />
        </button>
      </div>
    </div>
  );
}
