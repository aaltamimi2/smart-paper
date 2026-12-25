import { useCallback, useEffect, useRef, useState } from 'react';
import type { PaperView } from '../../components/reader/ReaderToolbar';
import type { FilmSource } from '../../types/film';
import type { PaperDocument } from '../../types/paper';
import type { PaperPlayer } from '../playback/PaperPlayer';
import { useKeptChoice } from '../useKeptChoice';
import { useFilm, type FilmOptions, type PaperFilm } from './useFilm';

/** A place in the paper that is looked up from the film */
export interface Visit {
  /** As links name it: a segment's number, or the key of a block */
  at: string;
  source?: FilmSource;
}

/** What Watch shows: the film, or what there is before it, or the paper's own text gliding past */
type Shown = 'read' | 'film' | 'text';

export interface FilmScreen extends PaperFilm {
  options: FilmOptions;
  /** The view as the switch at the top shows it */
  view: PaperView;
  changeView: (view: PaperView) => void;
  /** What is chosen, and what is drawn. A long paper takes a moment to build, so the second follows the first. */
  wanted: Shown;
  shown: Shown;
  /** The film itself is on the screen, and not what comes before it */
  isOn: boolean;
  /** The paper is being read aloud, so the film doesn't take its place until it is asked for */
  isAloud: boolean;
  watch: () => void;
  followText: (on: boolean) => void;
  /** From the text that glides past to the film */
  leaveText: () => void;
  captions: boolean;
  setCaptions: (on: boolean) => void;
  visit: Visit | null;
  open: (visit: Visit) => void;
  backToFilm: () => void;
  stayInText: () => void;
}

/** Decides between the paper and its film, so that only one of them ever speaks and neither moves the other's place. */
export function useFilmScreen(paper: PaperDocument, player: PaperPlayer, options: FilmOptions, view: PaperView, onChangeView: (view: PaperView) => void): FilmScreen {
  const [followsText, setFollowsText] = useKeptChoice('smart_paper_video_follows_text', false);
  const [captions, setCaptions] = useKeptChoice('smart_paper_film_captions', true);
  const [visit, setVisit] = useState<Visit | null>(null);
  const [isAloud, setAloud] = useState(() => player.getSnapshot().isPlaying);
  /** The film was playing when a passage was looked up, so it goes on after that */
  const goesOn = useRef(false);
  const { isPossible, onStage } = options;
  const wanted: Shown = view === 'read' || visit ? 'read' : isPossible && !followsText ? 'film' : 'text';
  const shown = useAfterPaint(wanted);
  const hasStage = wanted === 'film' && shown === 'film' && !isAloud;
  const film = useFilm(paper, options, hasStage);
  const { guide, player: voice } = film;
  const isOn = hasStage && guide !== null;

  const stayInText = useCallback(() => {
    setVisit(null);
    onChangeView('read');
  }, [onChangeView]);

  // One voice at a time
  const latest = useRef({ visit, voice, stayInText });
  latest.current = { visit, voice, stayInText };
  useEffect(() => {
    let wasPlaying = player.getSnapshot().isPlaying;
    setAloud(wasPlaying);
    return player.subscribe(() => {
      const { isPlaying } = player.getSnapshot();
      if (isPlaying && !wasPlaying) {
        const { visit, voice, stayInText } = latest.current;
        voice?.pause();
        setAloud(true);
        // Listening from here on is more than looking something up
        if (visit) stayInText();
      }
      wasPlaying = isPlaying;
    });
  }, [player]);
  useEffect(() => voice?.subscribe(() => voice.getSnapshot().isPlaying && player.pause()), [player, voice]);
  // Off the screen, the film waits where it is
  useEffect(() => {
    if (!isOn) voice?.pause();
  }, [isOn, voice]);
  useEffect(() => {
    if (wanted === 'film') setAloud(player.getSnapshot().isPlaying);
  }, [player, wanted]);

  useEffect(() => {
    if (!isOn) return;
    onStage(guide);
    return () => onStage(null);
  }, [guide, isOn, onStage]);

  const paperId = paper.id;
  useEffect(() => setVisit(null), [paperId]);

  /** Shows the film. It must stay inside the tap: phones only let sound start from one. */
  const watch = useCallback(
    (plays: boolean) => {
      if (!voice) return;
      player.pause();
      setAloud(false);
      if (plays) voice.play();
    },
    [player, voice]
  );
  const backToFilm = useCallback(() => {
    setVisit(null);
    watch(goesOn.current);
  }, [watch]);
  const changeView = useCallback(
    (next: PaperView) => {
      if (visit) return next === 'video' ? backToFilm() : stayInText();
      if (next === view) return;
      // Someone who is listening goes on listening
      if (next === 'video' && isPossible && !followsText) watch(player.getSnapshot().isPlaying);
      onChangeView(next);
    },
    [backToFilm, followsText, isPossible, onChangeView, player, stayInText, view, visit, watch]
  );
  const open = useCallback(
    (place: Visit) => {
      goesOn.current = Boolean(voice?.getSnapshot().isPlaying);
      voice?.pause();
      setVisit(place);
    },
    [voice]
  );

  return {
    ...film,
    options,
    view: visit ? 'read' : view,
    changeView,
    wanted,
    shown,
    isOn,
    isAloud,
    watch: useCallback(() => watch(true), [watch]),
    followText: setFollowsText,
    leaveText: useCallback(() => {
      watch(player.getSnapshot().isPlaying);
      setFollowsText(false);
    }, [player, setFollowsText, watch]),
    captions,
    setCaptions,
    visit,
    open,
    backToFilm,
    stayInText,
  };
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
