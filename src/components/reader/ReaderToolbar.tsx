import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AArrowDown, AArrowUp, ChevronLeft, Ellipsis, Type } from 'lucide-react';
import { ContentsIcon } from '../playbar/icons';

export type PaperView = 'read' | 'video';
export type ReaderTheme = 'white' | 'sepia' | 'dark';

export interface ReaderLook {
  theme: ReaderTheme;
  /** Body text size in pixels */
  size: number;
}

/** Each view keeps its own look on this device: a video is watched from further away than a page. */
const LOOKS: Record<PaperView, { key: string; theme: ReaderTheme; small: number; wide: number; min: number; max: number }> = {
  read: { key: 'smart_paper_reader_look_v1', theme: 'white', small: 18, wide: 20, min: 14, max: 28 },
  video: { key: 'smart_paper_video_look_v1', theme: 'white', small: 22, wide: 27, min: 16, max: 44 },
};
const THEMES: { id: ReaderTheme; name: string }[] = [
  { id: 'white', name: 'White' },
  { id: 'sepia', name: 'Sepia' },
  { id: 'dark', name: 'Dark' },
];

/** Room for the contents beside the paper, and for larger text */
export const WIDE_SCREEN = '(min-width: 1280px)';
/** Where the contents lie over the paper's lower half instead of beside it, as in reader.css */
export const NARROW_SCREEN = '(max-width: 1080px)';

/** A view's text size and page colour, kept on this device. */
export function useReaderLook(view: PaperView): [ReaderLook, (patch: Partial<ReaderLook>) => void] {
  const [look, setLook] = useState<ReaderLook>(() => {
    const { key, theme, small, wide } = LOOKS[view];
    const standard: ReaderLook = { theme, size: window.matchMedia(WIDE_SCREEN).matches ? wide : small };
    try {
      return { ...standard, ...JSON.parse(localStorage.getItem(key) ?? '{}') };
    } catch {
      return standard;
    }
  });
  const change = (patch: Partial<ReaderLook>) => {
    const next = { ...look, ...patch };
    setLook(next);
    try {
      localStorage.setItem(LOOKS[view].key, JSON.stringify(next));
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
  /** More rows for the menu, which then is about more than the look */
  menuRows?: ReactNode;
  /** More buttons, before the one for the contents */
  buttons?: ReactNode;
}

export function ReaderToolbar({ onBack, view, onChangeView, look, onChangeLook, panelOpen, onTogglePanel, menuRows, buttons }: ReaderToolbarProps) {
  const [lookOpen, setLookOpen] = useState(false);
  const menuName = menuRows ? 'Video options' : 'Text size and page colour';
  const { min, max } = LOOKS[view];
  const menu = useRef<HTMLDivElement | null>(null);

  // The menu can lead to the contents or the other view, and has done its work then
  useEffect(() => setLookOpen(false), [view, panelOpen]);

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
        <div className="rd-look" ref={menu}>
          <button type="button" className="rd-round" aria-expanded={lookOpen} aria-label={menuName} title={menuName} onClick={() => setLookOpen(!lookOpen)}>
            {menuRows ? <Ellipsis size={20} /> : <Type size={18} />}
          </button>
          {lookOpen && (
            <div className="rd-look-menu">
              <div className="rd-look-row">
                <button type="button" className="btn" aria-label="Smaller text" disabled={look.size <= min} onClick={() => onChangeLook({ size: look.size - 1 })}>
                  <AArrowDown size={18} />
                </button>
                <button type="button" className="btn" aria-label="Larger text" disabled={look.size >= max} onClick={() => onChangeLook({ size: look.size + 1 })}>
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
              {menuRows}
            </div>
          )}
        </div>
        {buttons}
        <button type="button" className="rd-round rd-contents" aria-pressed={panelOpen} aria-label="Contents and notes" title="Contents and notes" onClick={onTogglePanel}>
          <ContentsIcon />
        </button>
      </div>
    </div>
  );
}
