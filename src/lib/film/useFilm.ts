import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { PaperAudioRecord, PaperDocument } from '../../types/paper';
import { editionOf } from '../again/version';
import { hasPages } from '../paperView';
import type { PaperPlayer } from '../playback/PaperPlayer';
import { usePaperPlayer } from '../playback/usePaperPlayer';
import { devicePosition, keepOnDevice, SpotKeeper } from '../position';
import { filmAsPaper, filmName } from './doc';
import { FilmGuide } from './FilmGuide';
import { filmMakerFor, type FilmStatus } from './FilmMaker';

/** The film is short, and most of it is often not watched at once. */
const AHEAD_MS = 75_000;
const START = { segmentIndex: 0, word: 0, at: 0 };
const nothing = () => {};

export interface FilmOptions {
  /** Whether this paper can have a film: not the sample, nor a paper that someone shared */
  isPossible: boolean;
  /** The paper is in the library, where its film is kept */
  isSaved: boolean;
  /** There is a key for the AI */
  hasKey: boolean;
  provider: string;
  keys: Record<string, string>;
  /** The voice, as for the paper. Its recordings are kept with the paper's, under names of their own. */
  voice: {
    audioMap: Record<string, PaperAudioRecord>;
    rate: number;
    recorded: boolean;
    voiceKey: string;
    load: (paper: PaperDocument, index: number, isAwaited: boolean) => Promise<PaperAudioRecord>;
  };
  /** The film on the screen, or null while there is none */
  onStage: (film: FilmGuide | null) => void;
}

export interface PaperFilm extends FilmStatus {
  /** The film as a paper, its beats being the passages. Null until there is a film. */
  text: PaperDocument | null;
  player: PaperPlayer | null;
  guide: FilmGuide | null;
  /** The reader's own document, which goes to the AI only when they say so */
  isOwnDocument: boolean;
  make: () => void;
  makeAgain: () => void;
  retry: () => void;
}

/** The film of the open paper, with a voice and a place of its own. Neither ever touches the reading spot. */
export function useFilm(paper: PaperDocument, { isPossible, isSaved, provider, keys, voice }: FilmOptions, isOnStage: boolean): PaperFilm {
  const maker = filmMakerFor(paper.id);
  maker.keys = { provider, headers: keys };
  const status = useSyncExternalStore(maker.subscribe, maker.getStatus);
  const edition = editionOf(paper);
  useEffect(() => {
    if (isPossible && isSaved) void maker.load(edition);
  }, [edition, isPossible, isSaved, maker]);

  const { film } = status;
  // The text of a paper can be read anew while it is open, and that must not start the film over
  const [paperId, segments] = [paper.id, paper.segments];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const text = useMemo(() => (film ? filmAsPaper(paper, film) : null), [film, paperId, segments]);
  const name = film ? filmName(film) : undefined;
  const start = useMemo(() => (name && devicePosition(name)) || START, [name]);
  const { load, ...sound } = voice;
  const player = usePaperPlayer({
    paper: text,
    name,
    start,
    ...sound,
    loadAudio: (index, isAwaited) => (text ? load(text, index, isAwaited) : Promise.reject(new Error('There is no film.'))),
    onSegmentChange: nothing,
    // The end of a film is not the end of the paper, so nothing follows by itself
    onFinish: () => false,
    isCurrent: isOnStage,
    isWatched: true,
    aheadMs: AHEAD_MS,
  });
  useFilmPlace(player, name);

  // The first words are there when play is pressed
  useEffect(() => {
    if (isOnStage) player?.prepare();
  }, [isOnStage, player]);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const guide = useMemo(() => (film && player ? new FilmGuide(film, paper, player) : null), [film, paperId, player, segments]);
  const isOwnDocument = !hasPages(paper);
  const make = useCallback(() => maker.make(isOwnDocument ? { ownDocument: true } : {}), [isOwnDocument, maker]);
  const makeAgain = useCallback(() => maker.make({ again: true, ...(isOwnDocument ? { ownDocument: true } : {}) }), [isOwnDocument, maker]);
  return { ...status, text, player, guide, isOwnDocument, make, makeAgain, retry: maker.retry };
}

/** Keeps the place in the film to the word, on this device, by the same rules as the reading spot. */
function useFilmPlace(player: PaperPlayer | null, name: string | undefined): void {
  useEffect(() => {
    if (!player || !name) return;
    const keeper = new SpotKeeper({
      opened: player.openedAt,
      toDevice: (position) => keepOnDevice(name, position),
      toLibrary: nothing,
    });
    const unsubscribe = player.subscribe(() => {
      const { segmentIndex, wordIndex, isPlaying, leftAt } = player.getSnapshot();
      keeper.follow(segmentIndex, wordIndex, isPlaying);
      keeper.leave(leftAt);
    });
    const write = () => keeper.write();
    const leave = () => document.hidden && keeper.write();
    document.addEventListener('visibilitychange', leave);
    window.addEventListener('pagehide', write);
    return () => {
      keeper.write();
      unsubscribe();
      document.removeEventListener('visibilitychange', leave);
      window.removeEventListener('pagehide', write);
    };
  }, [name, player]);
}
