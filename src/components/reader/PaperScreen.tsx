import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Captions, Clapperboard, Gauge, ListMusic, Maximize2, Minimize2, Play, RefreshCw, Text, X } from 'lucide-react';
import type { ExchangeSource, PaperAudioRecord, PaperDocument, PaperNote } from '../../types/paper';
import { isOwnDocument } from '../../lib/paperView';
import { passageAt } from '../../lib/reader/document';
import type { FilmScreen } from '../../lib/film/useFilmScreen';
import { placeKey, spokenWordAt } from '../../lib/reader/notes';
import { placeQuote } from '../../lib/readers/placeQuote';
import { go, openSource } from '../../lib/route';
import type { Annotations } from '../../lib/annotate/useAnnotations';
import type { Labs } from '../../lib/readers/useLabs';
import { asSearch } from '../../lib/references/shelf';
import { useReferences } from '../../lib/references/useReferences';
import type { Literature } from '../../lib/research/literature';
import type { ChatDoor } from '../../lib/useChatDoor';
import type { NoteDraft, PaperNotebook } from '../../lib/useNotebook';
import { NoteStrip } from '../annotate/NoteStrip';
import type { NotesOnPage } from '../annotate/PaperNotes';
import { figuresOf, type PaperPictures } from '../../lib/usePaperPictures';
import type { PaperPlayer } from '../../lib/playback/PaperPlayer';
import { topicOf } from '../../lib/reader/asked';
import { SpeedPicker } from '../playbar/Speed';
import { ContentsPanel, type ContentsTab } from '../contents/ContentsPanel';
import { LabNoteStrip } from '../labs/LabNoteStrip';
import { labsNews, LabsMenu, LabsRow } from '../labs/LabsMenu';
import { FilmCard } from '../film/FilmCard';
import { FilmView } from '../film/FilmView';
import { ContentsIcon } from '../playbar/icons';
import { ResearchStrip } from '../research/ResearchStrip';
import type { ReferencesHome } from '../references/SourceDetails';
import { FinishButton } from '../site/FinishButton';
import { ErrorContext } from '../site/PageHead';
import { useQueue } from '../site/queue';
import type { BarExtra } from '../playbar/PlayBar';
import { useDownloads } from '../video/useDownloads';
import { useTheater } from '../video/useTheater';
import { VideoView } from '../video/VideoView';
import { ReaderToolbar, NARROW_SCREEN, useReaderLayout, useReaderLook, WIDE_SCREEN } from './ReaderToolbar';
import { LOOKED_UP, noteLink, ReaderView } from './ReaderView';
import { SheetsWait } from './SheetsWait';
import { useSheets, type PdfSource } from './useSheets';

export interface PaperScreenProps {
  paper: PaperDocument;
  pictures: PaperPictures;
  /** The paper's PDF. Null for one that never had any. */
  pdf: PdfSource | null;
  audioMap: Record<string, PaperAudioRecord>;
  player: PaperPlayer;
  /** Reads on from another passage */
  onJump: (index: number) => void;
  notebook: PaperNotebook;
  annotations: Annotations;
  /** The AI labs that read along */
  labs: Labs;
  /** The reader's searches of the literature, and the way of a found paper into the library */
  literature: Literature;
  /** Who gives the stars to references */
  ai: { provider: string; keys: Record<string, string> };
  /** Chooses the project that the papers of a search go into */
  onChangeInto: (searchId: string, projectId: string | null) => void;
  onOpenSettings: () => void;
  onOpenReaders: () => void;
  /** What stays at hand in a phone's full screen, such as a call */
  extras?: (BarExtra | undefined)[];
  /** A passage to show first, from a link to it */
  showAt?: string;
  chat: ChatDoor;
  playbackRate: number;
  onChangePlaybackRate: (rate: number) => void;
  /** Which view is open, and the explainer film that Watch shows */
  screen: FilmScreen;
  /** The line of the play bar for what there is to say */
  saidIn: HTMLElement | null;
  onBack: () => void;
}

/** An open paper: the full text by default, or its film, or its text as a video, with contents and notes beside it. */
export function PaperScreen({ paper, pictures, pdf, audioMap, player, onJump, notebook, annotations: allAnnotations, labs, literature, ai, onChangeInto, onOpenSettings, onOpenReaders, extras, showAt, chat, playbackRate, onChangePlaybackRate, screen, saidIn, onBack }: PaperScreenProps) {
  const { shown: drawn, changeView: setView, isOn: isFilm, open: lookUp, visit: lookUpAt } = screen;
  const view = drawn === 'read' ? 'read' : 'video';
  const queue = useQueue();
  const { research } = literature;
  const isSaved = queue.enabled && !paper.isSample && literature.papers.some((p) => p.id === paper.id);
  const references = useReferences(paper, { papers: literature.papers, enabled: isSaved && !isOwnDocument(paper), ...ai });
  const sources: ReferencesHome = { references, literature, onChangeInto: (projectId) => onChangeInto(asSearch(paper).id, projectId) };
  // The video starts with the whole screen to itself
  const [panelOpen, setPanelOpen] = useState(() => ({ read: window.matchMedia(WIDE_SCREEN).matches, video: false }));
  const [tab, setTab] = useState<ContentsTab>('sections');
  const { captions, setCaptions } = screen;
  const looks = { read: useReaderLook('read'), video: useReaderLook('video') };
  const [look, changeLook] = looks[view];
  const [layout, changeLayout] = useReaderLayout();
  const isPdf = layout.isPdf && pdf !== null;
  const { state: pages, retry: openPdfAgain, choose: choosePdf } = useSheets(paper, pdf, isPdf && view === 'read');
  const sheets = isPdf && pages.step === 'ready' ? pages.sheets : undefined;
  const [subtitles, setSubtitles] = useState(true);
  const [labsOpen, setLabsOpen] = useState(false);
  const downloads = useDownloads({ paper, pictures, audioMap, player, theme: looks.video[0].theme });
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [isFullscreen, toggleFullscreen] = useFullscreen(rootRef);
  const isVideo = view === 'video';
  const isCard = drawn === 'film' && !isFilm;
  const { isPhone, isTheater } = useTheater(rootRef, isVideo && (!isCard || (screen.stage === 'loading' && !screen.isAloud)));
  const isFull = isTheater || isFullscreen;
  // On a phone the video always has the whole window, and leaving that means reading
  const toggleFull = isTheater ? () => setView('read') : toggleFullscreen;
  const hasPanel = panelOpen[view] && !isTheater;
  /** The contents were opened from the video, which goes on once they are closed */
  const fromVideo = useRef<false | 'text' | 'film'>(false);
  const showPanel = (open: boolean) => {
    // Nothing lies over the video on a phone, so there the contents open beside the text
    if (isTheater) setView('read');
    if (open) fromVideo.current = isTheater && (drawn === 'film' ? 'film' : 'text');
    else if (fromVideo.current) {
      fromVideo.current = false;
      setView('video');
    }
    if (open && window.matchMedia(NARROW_SCREEN).matches) chat.close();
    setPanelOpen((now) => ({ ...now, [isTheater ? 'read' : view]: open }));
  };

  /** On a phone the contents make way for the place that was picked in them */
  const pick = <T,>(goTo: (place: T) => void) => (place: T) => {
    // The film knows nothing of the paper's sections, so the voice reads from there and the text is shown
    if (fromVideo.current === 'film') fromVideo.current = false;
    if (isFilm) setView('read');
    goTo(place);
    if (fromVideo.current || window.matchMedia(NARROW_SCREEN).matches) showPanel(false);
  };

  // On a phone the contents and the chat have the same place, so one makes way for the other
  useEffect(() => {
    if (chat.isOpen && window.matchMedia(NARROW_SCREEN).matches) setPanelOpen({ read: false, video: false });
  }, [chat.isOpen]);

  /** A chat in the margin has the place of the contents too. They are back when it closes. */
  const isChatWide = hasPanel && chat.isOpen && Boolean(chat.place?.closest('.rd-chat-rail')) && !window.matchMedia(NARROW_SCREEN).matches;

  const { shown } = labs;
  const annotations = useMemo(() => ({ ...allAnnotations, notes: shown(allAnnotations.notes) }), [allAnnotations, shown]);
  const { notes, write, notice, dismissNotice, news, dismissNews } = annotations;
  /** The video has no room for what was answered */
  const filmNotes = useMemo(() => notes.filter((n) => !n.replyTo), [notes]);
  const listed = useMemo(() => ({ ...notebook, notes: shown(notebook.notes) }), [notebook, shown]);
  const [visit, setVisit] = useState<{ at: string; ref?: number } | null>(null);
  const show = useCallback((at: string, ref?: number) => {
    if (isFilm) return lookUp({ at });
    setView('read');
    setVisit({ at, ref });
  }, [isFilm, lookUp, setView]);
  /** The passage that is looked up from the film, with the words that the film rests on */
  const lookedUp = useMemo(() => {
    if (!lookUpAt) return null;
    const { source } = lookUpAt;
    const found = source && placeQuote(paper.segments, source.segment, source.quote);
    return { at: (found && placeKey(found.place)) || lookUpAt.at, words: { id: LOOKED_UP, paperId: paper.id, quote: '', note: '', place: found?.place, createdAt: 0, updatedAt: 0 } };
  }, [lookUpAt, paper.id, paper.segments]);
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
  const showSource = useCallback((source: ExchangeSource) => {
    if (!source.url && source.paperId === paper.id && source.at) show(source.at);
    else openSource(source);
  }, [paper.id, show]);
  const [tappedNote, setTappedNote] = useState<string | null>(null);
  const leaveTapped = useCallback(() => setTappedNote(null), []);
  useEffect(leaveTapped, [leaveTapped, paper.id, view]);
  const [opened, setOpened] = useState<{ id: string } | null>(null);
  const { jot, finish, remove, retry, speak, recording } = annotations;
  const figureAt = useMemo(() => figuresOf(paper, pictures), [paper, pictures]);
  const page = useMemo(
    (): NotesOnPage => ({ write, jot, finish, remove, retry, speak, recording, onListen: listen, onOpenSource: showSource, opened, figureAt }),
    [figureAt, finish, jot, listen, opened, recording, remove, retry, showSource, speak, write]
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
      if (e.key === 'c' && isFilm) setCaptions(!captions);
      else if (e.key === 'c' && isVideo) setSubtitles((on) => !on);
      if (e.key === 'f') toggleFull();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [captions, isFilm, isVideo, setCaptions, toggleFull]);

  const { message: problem, tell } = useContext(ErrorContext);
  const said = notice || problem ? (
    <div className="rd-notice" role="alert">
      <span className="rd-news-words">{notice || problem}</span>
      <button type="button" onClick={notice ? dismissNotice : () => tell(null)} aria-label="Dismiss">
        <X size={16} />
      </button>
    </div>
  ) : news ? (
    <NoteStrip
      news={news}
      onShow={() => {
        show(noteLink(news.id));
        dismissNews();
      }}
      onClose={dismissNews}
    />
  ) : research.finished ? (
    <ResearchStrip
      research={research}
      onShow={({ id, exchange }) => {
        if (exchange?.paperId !== paper.id) go({ screen: 'research', researchId: id });
        else if (chat.isOnPage) chat.openAt(topicOf(exchange));
        else chat.open();
      }}
    />
  ) : null;

  return (
    <div ref={rootRef} className={`reader-layout${hasPanel ? ' has-panel' : ''}${isChatWide ? ' has-wide-chat' : ''}`}>
      {isFilm ? (
        <FilmView {...{ paper, screen, isTheater, extras, pictures }} />
      ) : isCard ? (
        <FilmCard paper={paper} screen={screen} onOpenSettings={onOpenSettings} />
      ) : isVideo ? (
        <VideoView
          {...{ paper, pictures, player, look, subtitles, isTheater, extras }}
          notes={filmNotes}
          page={{ ...page, write: writeAt, onLabNote: setTappedNote }}
          panelOpen={hasPanel}
          onStage={isFull}
        />
      ) : isPdf && pages.step !== 'ready' ? (
        <SheetsWait state={pages} look={look} onRetry={openPdfAgain} onChoose={choosePdf} onReadText={() => changeLayout({ isPdf: false })} />
      ) : (
        // Another layout is another page, which finds the reader's spot as when the paper is opened
        <ReaderView key={sheets ? 'pdf' : 'text'} {...{ paper, pictures, player, look, annotations, page, chat, sources, sheets }} zoom={layout.zoom} onPinch={(zoom) => changeLayout({ zoom }, false)} keepsMargin={queue.enabled && !paper.isSample} visit={lookedUp ?? visit} lookedUp={lookedUp?.words} conversation={notebook.conversation} onAsk={askAbout} onLabNote={setTappedNote} />
      )}
      {!isVideo && (screen.wanted === 'film' || (isPhone && screen.wanted === 'text')) && <div className="vd-curtain" />}
      {lookUpAt && !isVideo && (
        <div className="fv-back-bar">
          <button type="button" onClick={screen.backToFilm}>
            <Play size={17} fill="currentColor" strokeWidth={1} />
            Back to the video
          </button>
          <button type="button" onClick={screen.stayInText} aria-label="Stay in the text">
            <X size={18} />
          </button>
        </div>
      )}
      <ReaderToolbar
        onBack={onBack}
        view={screen.view}
        onChangeView={setView}
        hasLook={drawn !== 'film'}
        look={look}
        onChangeLook={changeLook}
        layout={isVideo ? undefined : { ...layout, isPossible: pdf !== null, onChange: changeLayout }}
        panelOpen={panelOpen[view] && !isChatWide}
        onTogglePanel={() => (isChatWide ? chat.close() : showPanel(!panelOpen[view]))}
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
              {drawn === 'text' && (
                <label className="vd-switch">
                  Subtitles for equations
                  <input type="checkbox" role="switch" checked={subtitles} onChange={(e) => setSubtitles(e.target.checked)} />
                </label>
              )}
              {isFilm && (
                <button type="button" className="vd-row" onClick={() => window.confirm('Make a new video about this paper? It takes the place of this one and costs about as much again.') && screen.makeAgain()}>
                  <RefreshCw size={18} />
                  Make the video again
                </button>
              )}
              {drawn === 'film' ? (
                <button type="button" className="vd-row" onClick={() => screen.followText(true)}>
                  <Text size={18} />
                  Follow the text instead
                </button>
              ) : (
                screen.options.isPossible && (
                  <button type="button" className="vd-row" onClick={screen.leaveText}>
                    <Clapperboard size={18} />
                    Watch the video instead
                  </button>
                )
              )}
              <button type="button" className="vd-contents" onClick={() => showPanel(true)}>
                <ContentsIcon size={18} />
                Contents and notes
              </button>
            </>
          )
        }
        fileRows={drawn === 'text' && downloads.rows()}
        wordRows={
          !isTheater && (
            <>
              <FinishButton paper={paper} look="row" />
              {!isVideo && <LabsRow labs={labs} onOpen={() => setLabsOpen(true)} />}
            </>
          )
        }
        news={isVideo ? undefined : labsNews(labs)}
        buttons={(isTight) => (
          <>
            {isFilm && (
              <button type="button" className="rd-round" aria-pressed={captions} aria-label="Captions" title="Captions (C)" onClick={() => setCaptions(!captions)}>
                <Captions size={19} />
              </button>
            )}
            {!isTheater && !isTight && <FinishButton paper={paper} look="bar" />}
            {!isVideo && <LabsMenu labs={labs} isOpen={labsOpen} onOpen={setLabsOpen} hasButton={!isTight} notes={notebook.notes} onOpenSettings={onOpenSettings} onOpenReaders={onOpenReaders} />}
            {(document.fullscreenEnabled || isTheater) && (
              <button type="button" className="rd-round vd-fullscreen" aria-label={isTheater ? 'Leave the video' : isFull ? 'Leave full screen' : 'Full screen'} title="Full screen (F)" onClick={toggleFull}>
                {isFull ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
              </button>
            )}
          </>
        )}
      />
      {downloads.status}
      {hasPanel && (
        <ContentsPanel
          {...{ paper, tab, player }}
          notebook={listed}
          onChangeTab={setTab}
          lengthOf={(index) => player.durationOf(index)}
          assets={pictures.pictures}
          spot={(isFilm && screen.guide ? screen.guide : player).getSnapshot}
          onNote={writeAt}
          onShow={pick((at: string) => {
            // A note stands in the text
            fromVideo.current = false;
            show(at);
          })}
          onJump={pick(onJump)}
          sources={sources}
          onShowCited={(at, ref) => pick(() => {
            fromVideo.current = false;
            show(String(at), ref);
          })(undefined)}
          onClose={() => showPanel(false)}
        />
      )}
      {tappedNote && !said && (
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
      {/* A phone's full screen has no play bar */}
      {said && saidIn && !isTheater ? createPortal(said, saidIn) : said}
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
