import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AArrowDown, AArrowUp, ChevronLeft, Ellipsis, Type } from 'lucide-react';
import { ContentsIcon } from '../playbar/icons';
import { useDismiss } from '../useDismiss';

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
  /** False where text size and page colour change nothing */
  hasLook?: boolean;
  /** More rows for the menu, which then is about more than the look */
  menuRows?: ReactNode;
  /** More buttons, before the one for the contents. Where the bar is tight, those with a word belong in `wordRows`. */
  buttons?: (isTight: boolean) => ReactNode;
  /** What stands in the menu, with its words, where the bar is tight */
  wordRows?: ReactNode;
  /** Something in `wordRows` is at work, or went wrong */
  news?: 'is-busy' | 'has-problem';
}

/** Below this width the bar has no room for words beside the icons */
const WORDS_FIT = 860;

export function ReaderToolbar({ onBack, view, onChangeView, look, onChangeLook, panelOpen, onTogglePanel, hasLook = true, menuRows, buttons, wordRows, news }: ReaderToolbarProps) {
  const [lookOpen, setLookOpen] = useState(false);
  const bar = useRef<HTMLDivElement | null>(null);
  const [isTight, setTight] = useState(() => window.innerWidth < WORDS_FIT);
  const extraRows = isTight && wordRows;
  const menuName = menuRows ? 'Watch options' : extraRows ? 'More' : 'Text size and page colour';
  const { min, max } = LOOKS[view];
  const menu = useDismiss<HTMLDivElement>(lookOpen, () => setLookOpen(false));

  // The menu can lead to the contents or the other view, and has done its work then
  useEffect(() => setLookOpen(false), [view, panelOpen]);

  // The bar is as wide as the paper, which the contents beside it make narrower
  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    const watcher = new ResizeObserver(() => setTight(element.clientWidth < WORDS_FIT));
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);

  return (
    <div className="rd-toolbar" ref={bar}>
      <div className="rd-side">
        <button type="button" className="rd-round" aria-label="Back" title="Back" onClick={onBack}>
          <ChevronLeft size={22} />
        </button>
      </div>
      <div className="rd-views" role="group" aria-label="View">
        <button type="button" aria-pressed={view === 'read'} onClick={() => onChangeView('read')}>Read</button>
        <button type="button" aria-pressed={view === 'video'} onClick={() => onChangeView('video')}>Watch</button>
      </div>
      <div className="rd-side">
        <div className="rd-look" ref={menu}>
          <button type="button" className={`rd-round${extraRows && news ? ` has-news ${news}` : ''}`} aria-expanded={lookOpen} aria-label={menuName} title={menuName} onClick={() => setLookOpen(!lookOpen)}>
            {menuRows || extraRows ? <Ellipsis size={20} /> : <Type size={18} />}
          </button>
          {lookOpen && (
            <div className="rd-look-menu">
              {hasLook && (
                <>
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
                </>
              )}
              {menuRows}
              {extraRows && (
                <div className="rd-word-rows" onClick={() => setLookOpen(false)}>
                  {extraRows}
                </div>
              )}
            </div>
          )}
        </div>
        {buttons?.(isTight)}
        <button type="button" className="rd-round rd-contents" aria-pressed={panelOpen} aria-label="Contents and notes" title="Contents and notes" onClick={onTogglePanel}>
          <ContentsIcon />
        </button>
      </div>
    </div>
  );
}
