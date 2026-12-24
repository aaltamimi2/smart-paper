import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentProps } from 'react';
import { Maximize2, Minimize2, X } from 'lucide-react';
import type { PaperAudioRecord, PaperDocument } from '../../types/paper';
import { spokenWordAt } from '../../lib/reader/notes';
import { go } from '../../lib/route';
import { useNotebook, type NoteDraft } from '../../lib/useNotebook';
import type { PaperPictures } from '../../lib/usePaperPictures';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { CompanionDrawer } from '../CompanionDrawer';
import { NoteSheet } from '../NoteSheet';
import { useDownloads } from '../video/useDownloads';
import { VideoView } from '../video/VideoView';
import { ReaderToolbar, useReaderLook, WIDE_SCREEN, type PaperView } from './ReaderToolbar';
import { ReaderView } from './ReaderView';

interface PaperScreenProps {
  paper: PaperDocument;
  pictures: PaperPictures;
  audioMap: Record<string, PaperAudioRecord>;
  player: PaperPlayer;
  panel: Omit<ComponentProps<typeof CompanionDrawer>, 'paper' | 'assets' | 'outline' | 'onClose' | 'notebook' | 'onNote' | 'onShow' | 'spot'>;
  /** Whether the library has the paper, so that notes on it can be saved */
  isSaved: boolean;
  /** A passage to show first, from a link to it */
  showAt?: string;
  onBack: () => void;
}

/** An open paper: the full text by default, or the video, with contents and Q&A beside it. */
export function PaperScreen({ paper, pictures, audioMap, player, panel, isSaved, showAt, onBack }: PaperScreenProps) {
  const [view, setView] = useState<PaperView>('read');
  // The video starts with the whole screen to itself
  const [panelOpen, setPanelOpen] = useState(() => ({ read: window.matchMedia(WIDE_SCREEN).matches, video: false }));
  const looks = { read: useReaderLook('read'), video: useReaderLook('video') };
  const [look, changeLook] = looks[view];
  const [subtitles, setSubtitles] = useState(true);
  const downloads = useDownloads({ paper, pictures, audioMap, player, theme: looks.video[0].theme });
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, toggleFullscreen] = useFullscreen(rootRef);
  const isVideo = view === 'video';
  const showPanel = (open: boolean) => setPanelOpen((now) => ({ ...now, [view]: open }));

  const notebook = useNotebook(paper.id, isSaved);
  const [draft, setDraft] = useState<NoteDraft | null>(null);
  const [notice, setNotice] = useState('');
  const [visit, setVisit] = useState<{ at: string } | null>(null);
  const show = useCallback((at: string) => {
    setView('read');
    setVisit({ at });
  }, []);
  useEffect(() => {
    if (!showAt) return;
    show(showAt);
    // A reload later on goes to the reader's own place, not back to the link's
    go({ screen: 'read', paperId: paper.id }, { replace: true });
  }, [paper.id, show, showAt]);

  const { notes, save, remove } = notebook;
  const highlight = useCallback(
    (wanted: NoteDraft) => {
      setNotice('');
      save(wanted).catch(() => setNotice('That highlight could not be saved. Check your connection and try again.'));
    },
    [save]
  );
  const openNote = draft?.id ? notes.find((n) => n.id === draft.id) : undefined;
  const heardAt = draft?.id && draft.place && 'from' in draft.place ? draft.place.from : undefined;

  useEffect(() => {
    if (!isVideo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || target.closest('input, textarea, select, dialog')) return;
      if (e.key === 'c') setSubtitles((on) => !on);
      if (e.key === 'f') toggleFullscreen();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isVideo, toggleFullscreen]);

  return (
    <div ref={rootRef} className={`reader-layout${panelOpen[view] ? ' has-panel' : ''}`}>
      {isVideo ? (
        <VideoView {...{ paper, pictures, player, look, subtitles }} panelOpen={panelOpen.video} />
      ) : (
        <ReaderView {...{ paper, pictures, player, look, notebook, visit }} onNote={setDraft} onHighlight={highlight} />
      )}
      <ReaderToolbar
        onBack={onBack}
        view={view}
        onChangeView={setView}
        look={look}
        onChangeLook={changeLook}
        panelOpen={panelOpen[view]}
        onTogglePanel={() => showPanel(!panelOpen[view])}
        menuRows={
          isVideo && (
            <>
              <label className="vd-switch">
                Subtitles for equations
                <input type="checkbox" role="switch" checked={subtitles} onChange={(e) => setSubtitles(e.target.checked)} />
              </label>
              {downloads.rows()}
            </>
          )
        }
        buttons={
          isVideo &&
          document.fullscreenEnabled && (
            <button type="button" className="rd-round vd-fullscreen" aria-label={isFullscreen ? 'Leave full screen' : 'Full screen'} title="Full screen (F)" onClick={toggleFullscreen}>
              {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
            </button>
          )
        }
      />
      {downloads.status}
      {panelOpen[view] && (
        <CompanionDrawer
          {...panel}
          {...{ paper, notebook }}
          assets={pictures.pictures}
          spot={player.getSnapshot}
          onNote={setDraft}
          onShow={show}
          outline
          onClose={() => showPanel(false)}
        />
      )}
      {notice && (
        <div className="rd-notice" role="alert">
          {notice}
          <button type="button" onClick={() => setNotice('')} aria-label="Dismiss">
            <X size={16} />
          </button>
        </div>
      )}
      {draft && (
        <NoteSheet
          draft={draft}
          onSave={save}
          onRemove={openNote && (() => remove(openNote))}
          onListen={
            heardAt && (() => {
              setDraft(null);
              const word = spokenWordAt(paper.segments[heardAt[0]], heardAt[1]);
              player.playFrom(heardAt[0], word, word + 1);
            })
          }
          onClose={() => setDraft(null)}
        />
      )}
    </div>
  );
}

function useFullscreen(inside: React.RefObject<HTMLElement | null>): [boolean, () => void] {
  const [isFullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement));
  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const [toggle] = useState(() => () => {
    // The playback bar sits outside this layout, so the whole workspace goes full screen with it
    const change = document.fullscreenElement ? document.exitFullscreen() : inside.current?.closest('.watch-workspace')?.requestFullscreen();
    change?.catch(() => {});
  });
  return [isFullscreen, toggle];
}
