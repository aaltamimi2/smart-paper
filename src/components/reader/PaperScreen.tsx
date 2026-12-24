import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Gauge, ListMusic, Maximize2, Minimize2, X } from 'lucide-react';
import type { ExchangeSource, PaperAudioRecord, PaperDocument, PaperNote } from '../../types/paper';
import { passageAt } from '../../lib/reader/document';
import { placeKey, spokenWordAt } from '../../lib/reader/notes';
import { go } from '../../lib/route';
import type { Annotations } from '../../lib/annotate/useAnnotations';
import type { Labs } from '../../lib/readers/useLabs';
import type { ChatDoor } from '../../lib/useChatDoor';
import type { NoteDraft, PaperNotebook } from '../../lib/useNotebook';
import { NoteStrip } from '../annotate/NoteStrip';
import type { NotesOnPage } from '../annotate/PaperNotes';
import { figuresOf, type PaperPictures } from '../../lib/usePaperPictures';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { SpeedPicker } from '../playbar/Speed';
import { ContentsPanel, type ContentsTab } from '../contents/ContentsPanel';
import { LabNoteStrip } from '../labs/LabNoteStrip';
import { LabsMenu } from '../labs/LabsMenu';
import { ContentsIcon } from '../playbar/icons';
import { FinishButton } from '../site/FinishButton';
import { useQueue } from '../site/queue';
import type { TheaterExtra } from '../video/TheaterControls';
import { useDownloads } from '../video/useDownloads';
import { useTheater } from '../video/useTheater';
import { VideoView } from '../video/VideoView';
import { ReaderToolbar, NARROW_SCREEN, useReaderLook, WIDE_SCREEN, type PaperView } from './ReaderToolbar';
import { noteLink, ReaderView } from './ReaderView';

interface PaperScreenProps {
  paper: PaperDocument;
  pictures: PaperPictures;
  audioMap: Record<string, PaperAudioRecord>;
  player: PaperPlayer;
  /** The passage being read */
  activeIndex: number;
  /** Reads on from another passage */
  onJump: (index: number) => void;
  notebook: PaperNotebook;
  annotations: Annotations;
  /** The AI labs that read along */
  labs: Labs;
  onOpenSettings: () => void;
  /** What stays at hand in a phone's full screen, such as a call */
  extras?: (TheaterExtra | undefined)[];
  /** A passage to show first, from a link to it */
  showAt?: string;
  chat: ChatDoor;
  playbackRate: number;
  onChangePlaybackRate: (rate: number) => void;
  /** Read or Video. It stays when the next paper of the queue begins. */
  view: PaperView;
  onChangeView: (view: PaperView) => void;
  onBack: () => void;
}

/** An open paper: the full text by default, or the video, with contents and notes beside it. */
export function PaperScreen({ paper, pictures, audioMap, player, activeIndex, onJump, notebook, annotations: allAnnotations, labs, onOpenSettings, extras, showAt, chat, playbackRate, onChangePlaybackRate, view: chosen, onChangeView: setView, onBack }: PaperScreenProps) {
  const view = useAfterPaint(chosen);
  const queue = useQueue();
  // The video starts with the whole screen to itself
  const [panelOpen, setPanelOpen] = useState(() => ({ read: window.matchMedia(WIDE_SCREEN).matches, video: false }));
  const [tab, setTab] = useState<ContentsTab>('sections');
  const looks = { read: useReaderLook('read'), video: useReaderLook('video') };
  const [look, changeLook] = looks[view];
  const [subtitles, setSubtitles] = useState(true);
  const downloads = useDownloads({ paper, pictures, audioMap, player, theme: looks.video[0].theme });
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, toggleFullscreen] = useFullscreen(rootRef);
  const isVideo = view === 'video';
  const { isPhone, isTheater } = useTheater(rootRef, isVideo);
  const isFull = isTheater || isFullscreen;
  // On a phone the video always has the whole window, and leaving that means reading
  const toggleFull = isTheater ? () => setView('read') : toggleFullscreen;
  const hasPanel = panelOpen[view] && !isTheater;
  /** The contents were opened from the video, which goes on once they are closed */
  const fromVideo = useRef(false);
  const showPanel = (open: boolean) => {
    // Nothing lies over the video on a phone, so there the contents open beside the text
    if (isTheater) setView('read');
    if (open) fromVideo.current = isTheater;
    else if (fromVideo.current) {
      fromVideo.current = false;
      setView('video');
    }
    if (open && window.matchMedia(NARROW_SCREEN).matches) chat.close();
    setPanelOpen((now) => ({ ...now, [isTheater ? 'read' : view]: open }));
  };

  /** On a phone the contents make way for the place that was picked in them */
  const pick = <T,>(goTo: (place: T) => void) => (place: T) => {
    goTo(place);
    if (fromVideo.current || window.matchMedia(NARROW_SCREEN).matches) showPanel(false);
  };

  // On a phone the contents and the chat have the same place, so one makes way for the other
  useEffect(() => {
    if (chat.isOpen && window.matchMedia(NARROW_SCREEN).matches) setPanelOpen({ read: false, video: false });
  }, [chat.isOpen]);

  const { shown } = labs;
  const annotations = useMemo(() => ({ ...allAnnotations, notes: shown(allAnnotations.notes) }), [allAnnotations, shown]);
  const { notes, write, notice, dismissNotice, news, dismissNews } = annotations;
  /** A film has room for the reader's own notes only */
  const filmNotes = useMemo(() => notes.filter((n) => !n.lab && !n.replyTo), [notes]);
  const listed = useMemo(() => ({ ...notebook, notes: shown(notebook.notes) }), [notebook, shown]);
  const [visit, setVisit] = useState<{ at: string } | null>(null);
  const show = useCallback((at: string) => {
    setView('read');
    setVisit({ at });
  }, [setView]);
  useEffect(() => {
    if (!showAt) return;
    show(showAt);
    // A reload later on goes to the reader's own place, not back to the link's
    go({ screen: 'read', paperId: paper.id }, { replace: true });
  }, [paper.id, show, showAt]);

  const listen = useCallback(
    ({ place }: PaperNote) => {
      if (!place || !('from' in place)) return;
      const [segment, shown] = place.from;
      const word = spokenWordAt(paper.segments[segment], shown);
      player.playFrom(segment, word, word + 1);
    },
    [paper.segments, player]
  );
  const openSource = useCallback((source: ExchangeSource) => {
    if (source.url) window.open(source.url, '_blank', 'noopener');
    else if (source.paperId === paper.id && source.at) show(source.at);
    else if (source.paperId) go({ screen: 'read', paperId: source.paperId, at: source.at });
  }, [paper.id, show]);
  const [tappedNote, setTappedNote] = useState<string | null>(null);
  const leaveTapped = useCallback(() => setTappedNote(null), []);
  useEffect(leaveTapped, [leaveTapped, paper.id, view]);
  const [opened, setOpened] = useState<{ id: string } | null>(null);
  const { jot, finish, remove, retry, speak, stopSpeaking, recording } = annotations;
  const figureAt = useMemo(() => figuresOf(paper, pictures), [paper, pictures]);
  const page = useMemo(
    (): NotesOnPage => ({ write, jot, finish, remove, retry, speak, stopSpeaking, recording, onListen: listen, onOpenSource: openSource, opened, figureAt }),
    [figureAt, finish, jot, listen, opened, openSource, recording, remove, retry, speak, stopSpeaking, write]
  );
  const askAbout = useCallback(
    ({ quote, place }: NoteDraft) => {
      const segmentIndex = !place ? null : 'from' in place ? place.from[0] : passageAt(paper, { block: place.block, offset: 0 });
      chat.open({ text: quote, segmentIndex: segmentIndex ?? player.getSnapshot().segmentIndex });
    },
    [chat, paper, player]
  );
  /** From the list of notes or the video: the note opens at its place in the text */
  const writeAt = useCallback(
    (draft: NoteDraft) => {
      const at = placeKey(draft.place);
      if (at !== undefined) show(at);
      if (!window.matchMedia(WIDE_SCREEN).matches) setPanelOpen((now) => ({ ...now, read: false }));
      write(draft);
    },
    [show, write]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || target.closest('input, textarea, select, dialog')) return;
      if (e.key === 'c' && isVideo) setSubtitles((on) => !on);
      if (e.key === 'f') toggleFull();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isVideo, toggleFull]);

  return (
    <div ref={rootRef} className={`reader-layout${hasPanel ? ' has-panel' : ''}`}>
      {isVideo ? (
        <VideoView
          {...{ paper, pictures, player, look, subtitles, isTheater, extras }}
          notes={filmNotes}
          page={{ ...page, write: writeAt }}
          panelOpen={hasPanel}
          onStage={isFull}
        />
      ) : (
        <ReaderView {...{ paper, pictures, player, look, annotations, page, visit, chat }} conversation={notebook.conversation} onAsk={askAbout} onLabNote={setTappedNote} />
      )}
      {isPhone && chosen === 'video' && !isVideo && <div className="vd-curtain" />}
      <ReaderToolbar
        onBack={onBack}
        view={chosen}
        onChangeView={setView}
        look={look}
        onChangeLook={changeLook}
        panelOpen={panelOpen[view]}
        onTogglePanel={() => showPanel(!panelOpen[view])}
        menuRows={
          isVideo && (
            <>
              {isTheater && (
                <>
                  <SpeedPicker
                    rate={playbackRate}
                    onChange={onChangePlaybackRate}
                    label={
                      <span>
                        <Gauge size={18} />
                        Speed
                      </span>
                    }
                  />
                  {queue.enabled && (
                    <button type="button" className="vd-row" onClick={queue.openSheet}>
                      <ListMusic size={18} />
                      Queue
                      <small>{queue.papers.length ? `${queue.papers.length} waiting` : ''}</small>
                    </button>
                  )}
                </>
              )}
              <label className="vd-switch">
                Subtitles for equations
                <input type="checkbox" role="switch" checked={subtitles} onChange={(e) => setSubtitles(e.target.checked)} />
              </label>
              <button type="button" className="vd-contents" onClick={() => showPanel(true)}>
                <ContentsIcon size={18} />
                Contents and notes
              </button>
              {downloads.rows()}
            </>
          )
        }
        buttons={
          <>
            {!isTheater && <FinishButton paper={paper} round />}
            {!isVideo && <LabsMenu labs={labs} notes={notebook.notes} onOpenSettings={onOpenSettings} />}
            {(document.fullscreenEnabled || isTheater) && (
              <button type="button" className="rd-round vd-fullscreen" aria-label={isTheater ? 'Leave the video' : isFull ? 'Leave full screen' : 'Full screen'} title="Full screen (F)" onClick={toggleFull}>
                {isFull ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
              </button>
            )}
          </>
        }
      />
      {downloads.status}
      {hasPanel && (
        <ContentsPanel
          {...{ paper, tab, activeIndex }}
          notebook={listed}
          onChangeTab={setTab}
          lengthOf={(index) => player.durationOf(index)}
          assets={pictures.pictures}
          spot={player.getSnapshot}
          onNote={writeAt}
          onShow={pick((at: string) => {
            // A note stands in the text
            fromVideo.current = false;
            show(at);
          })}
          onJump={pick(onJump)}
          onClose={() => showPanel(false)}
        />
      )}
      {tappedNote && !news && !notice && (
        <LabNoteStrip
          key={tappedNote}
          notes={notes}
          id={tappedNote}
          onShow={(id) => {
            setOpened({ id });
            show(noteLink(id));
            leaveTapped();
          }}
          onListen={(note) => {
            listen(note);
            leaveTapped();
          }}
          onClose={leaveTapped}
        />
      )}
      {news && !notice && (
        <NoteStrip
          news={news}
          onShow={() => {
            show(noteLink(news.id));
            dismissNews();
          }}
          onClose={dismissNews}
        />
      )}
      {notice && (
        <div className="rd-notice" role="alert">
          {notice}
          <button type="button" onClick={dismissNotice} aria-label="Dismiss">
            <X size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * A long paper takes a moment to build. The switch answers first, and the other view follows once that is
 * on the screen. Not useDeferredValue: the words that light up as they are read would hold it up.
 */
function useAfterPaint<T>(value: T): T {
  const [shown, setShown] = useState(value);
  useEffect(() => {
    let timer = 0;
    const frame = requestAnimationFrame(() => (timer = window.setTimeout(() => setShown(value))));
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [value]);
  return shown;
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
