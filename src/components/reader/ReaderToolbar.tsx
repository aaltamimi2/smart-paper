import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AArrowDown, AArrowUp, ChevronLeft, Ellipsis, FileText, Type } from 'lucide-react';
import { readKept, writeKept } from '../../lib/kept';
import { ContentsIcon } from '../playbar/icons';
import { useDismiss } from '../useDismiss';

export type PaperView = 'read' | 'video';
type ReaderTheme = 'white' | 'sepia' | 'dark';

export interface ReaderLook {
  theme: ReaderTheme;
  /** Body text size in pixels */
  size: number;
}

/** Each view keeps its own look on this device: a video is watched from further away than a page. */
const LOOKS: Record<PaperView, { key: string; small: number; wide: number; min: number; max: number }> = {
  read: { key: 'smart_paper_reader_look_v1', small: 18, wide: 20, min: 14, max: 28 },
  video: { key: 'smart_paper_video_look_v1', small: 22, wide: 27, min: 16, max: 44 },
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
    const { key, small, wide } = LOOKS[view];
    const standard: ReaderLook = { theme: 'white', size: window.matchMedia(WIDE_SCREEN).matches ? wide : small };
    return { ...standard, ...readKept(key, {}) };
  });
  const change = (patch: Partial<ReaderLook>) => {
    const next = { ...look, ...patch };
    setLook(next);
    writeKept(LOOKS[view].key, next);
  };
  return [look, change];
}

const LAYOUT_KEY = 'smart_paper_reader_layout_v1';

/** How the paper is laid out in Read */
export interface ReaderLayout {
  /** On the pages of its PDF, instead of as a text */
  isPdf: boolean;
  /** How much larger or smaller than by themselves those pages are */
  zoom: number;
}

/** The layout that papers open in, kept on this device. What fingers did to the size counts only for now. */
export function useReaderLayout(): [ReaderLayout, (patch: Partial<ReaderLayout>, isKept?: boolean) => void] {
  const [layout, setLayout] = useState<ReaderLayout>(() => {
    const { isPdf, zoom } = readKept<Partial<ReaderLayout>>(LAYOUT_KEY, {});
    return { isPdf: isPdf === true, zoom: typeof zoom === 'number' && zoom > 0 ? zoom : 1 };
  });
  const change = (patch: Partial<ReaderLayout>, isKept = true) => {
    const next = { ...layout, ...patch };
    setLayout(next);
    if (isKept) writeKept(LAYOUT_KEY, next);
  };
  return [layout, change];
}

const ZOOM_STEP = 1.12;
const ZOOMS = { least: 0.4, most: 4 };

interface ReaderToolbarProps {
  onBack: () => void;
  view: PaperView;
  onChangeView: (view: PaperView) => void;
  look: ReaderLook;
  onChangeLook: (patch: Partial<ReaderLook>) => void;
  panelOpen: boolean;
  onTogglePanel: () => void;
  /** False where text size and page colour change nothing */
  hasLook: boolean;
  /** Missing where the paper is always shown in the same way */
  layout?: ReaderLayout & {
    /** False for papers that have no PDF */
    isPossible: boolean;
    onChange: (patch: Partial<ReaderLayout>) => void;
  };
  /** More rows for the menu, which then is about more than the look */
  menuRows: ReactNode;
  /** Rows below those that have their say on the page, so the menu makes way for it */
  fileRows: ReactNode;
  /** More buttons, before the one for the contents. Where the bar is tight, those with a word belong in `wordRows`. */
  buttons: (isTight: boolean) => ReactNode;
  /** What stands in the menu, with its words, where the bar is tight */
  wordRows: ReactNode;
  /** Something in `wordRows` is at work, or went wrong */
  news: 'is-busy' | 'has-problem' | undefined;
}

/** Below this width the bar has no room for words beside the icons */
const WORDS_FIT = 860;

export function ReaderToolbar({ onBack, view, onChangeView, look, onChangeLook, panelOpen, onTogglePanel, hasLook, layout, menuRows, fileRows, buttons, wordRows, news }: ReaderToolbarProps) {
  const [lookOpen, setLookOpen] = useState(false);
  const bar = useRef<HTMLDivElement | null>(null);
  const [isTight, setTight] = useState(() => window.innerWidth < WORDS_FIT);
  const extraRows = isTight && wordRows;
  const menuName = menuRows ? 'Watch options' : extraRows ? 'More' : layout?.isPdf && layout.isPossible ? 'Page size and colour' : 'Text size and page colour';
  const { min, max } = LOOKS[view];
  const isPdf = Boolean(layout?.isPdf && layout.isPossible);
  const zoomBy = (factor: number) => {
    const zoom = layout!.zoom * factor;
    // Back at the usual size, it is exactly that
    layout!.onChange({ zoom: Math.abs(zoom - 1) < 0.04 ? 1 : Math.min(ZOOMS.most, Math.max(ZOOMS.least, zoom)) });
  };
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
                  {layout && (isTight || !layout.isPossible) && (
                    <label className="vd-switch rd-layout">
                      <span>
                        PDF layout
                        {!layout.isPossible && <small>This paper has no PDF</small>}
                      </span>
                      <input type="checkbox" role="switch" checked={isPdf} disabled={!layout.isPossible} onChange={(e) => layout.onChange({ isPdf: e.target.checked })} />
                    </label>
                  )}
                  {isPdf && layout ? (
                    <div className="rd-look-row">
                      <button type="button" className="btn" aria-label="Smaller pages" disabled={layout.zoom <= ZOOMS.least} onClick={() => zoomBy(1 / ZOOM_STEP)}>
                        <AArrowDown size={18} />
                      </button>
                      <button type="button" className="btn" aria-label="Fit the pages to the screen" disabled={layout.zoom === 1} onClick={() => layout.onChange({ zoom: 1 })}>
                        Fit
                      </button>
                      <button type="button" className="btn" aria-label="Larger pages" disabled={layout.zoom >= ZOOMS.most} onClick={() => zoomBy(ZOOM_STEP)}>
                        <AArrowUp size={18} />
                      </button>
                    </div>
                  ) : (
                    <div className="rd-look-row">
                      <button type="button" className="btn" aria-label="Smaller text" disabled={look.size <= min} onClick={() => onChangeLook({ size: look.size - 1 })}>
                        <AArrowDown size={18} />
                      </button>
                      <button type="button" className="btn" aria-label="Larger text" disabled={look.size >= max} onClick={() => onChangeLook({ size: look.size + 1 })}>
                        <AArrowUp size={18} />
                      </button>
                    </div>
                  )}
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
              {fileRows && <div onClick={() => setLookOpen(false)}>{fileRows}</div>}
              {extraRows && (
                <div className="rd-word-rows" onClick={() => setLookOpen(false)}>
                  {extraRows}
                </div>
              )}
            </div>
          )}
        </div>
        {layout?.isPossible && !isTight && (
          <button type="button" className="rd-round rd-worded rd-layout-button" aria-pressed={isPdf} title="Read on the pages of the PDF" onClick={() => layout.onChange({ isPdf: !isPdf })}>
            <FileText size={18} />
            PDF layout
          </button>
        )}
        {buttons(isTight)}
        <button type="button" className="rd-round rd-contents" aria-pressed={panelOpen} aria-label="Contents and notes" title="Contents and notes" onClick={onTogglePanel}>
          <ContentsIcon />
        </button>
      </div>
    </div>
  );
}
