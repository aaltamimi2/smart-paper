import { useEffect, useRef, useState } from 'react';
import { BookOpen, Play, RotateCcw } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import type { FilmScreen } from '../../lib/film/useFilmScreen';
import type { PaperPlayer, PlayerSnapshot } from '../../lib/playback/PaperPlayer';
import { useCurrentWord, usePlaybackPosition } from '../../lib/playback/usePaperPlayer';
import type { PaperPictures } from '../../lib/usePaperPictures';
import { TheaterControls, type TheaterExtra } from '../video/TheaterControls';
import { useControls } from '../video/useControls';
import { Whereabouts } from '../video/VideoView';
import { FilmStage } from './stage/FilmStage';
import './film.css';

interface FilmViewProps {
  paper: PaperDocument;
  pictures: PaperPictures;
  screen: FilmScreen;
  /** A phone, where the film fills the window and has controls of its own instead of the play bar */
  isTheater: boolean;
  extras?: (TheaterExtra | undefined)[];
}

const nobody = () => {};

/** The explainer film: the stage, with the controls around it. */
export function FilmView({ paper, pictures, screen, isTheater, extras }: FilmViewProps) {
  const { film, text, player, captions, open, stayInText: read, changeView } = screen;
  const rootRef = useRef<HTMLDivElement | null>(null);
  if (!film || !text || !player) return null;
  return (
    <div ref={rootRef} className="vd fv" data-theme="dark">
      <Fading root={rootRef} player={player} />
      <Stage {...{ film, paper, pictures, player, captions }} onOpenSource={(source) => open({ at: String(source.segment), source })} />
      <Cover player={player} onRead={() => (screen.view === 'read' ? read() : changeView('read'))} />
      <Whereabouts paper={text} player={player} />
      {isTheater && <TheaterControls {...{ player, extras }} paper={text} away={null} onReturn={nobody} />}
    </div>
  );
}

/** Its own component, so that the root is there when it looks for it */
function Fading({ root, player }: { root: React.RefObject<HTMLElement | null>; player: PaperPlayer }) {
  useControls(root, player);
  return null;
}

type StageProps = Omit<React.ComponentProps<typeof FilmStage>, 'beat' | 'word' | 'isPlaying'> & { player: PaperPlayer };

function Stage({ player, ...stage }: StageProps) {
  const { segmentIndex, wordIndex } = useCurrentWord(player);
  const isPlaying = usePlaying(player);
  const word = Math.max(0, wordIndex);
  return (
    <div className="fv-stage" data-beat={segmentIndex} data-word={word}>
      <FilmStage {...stage} beat={segmentIndex} word={word} isPlaying={isPlaying} />
    </div>
  );
}

function usePlaying(player: PaperPlayer): boolean {
  const [isPlaying, setPlaying] = useState(player.getSnapshot().isPlaying);
  useEffect(() => {
    const read = () => setPlaying(player.getSnapshot().isPlaying);
    read();
    return player.subscribe(read);
  }, [player]);
  return isPlaying;
}

const isAtStart = ({ segmentIndex, wordIndex }: PlayerSnapshot) => segmentIndex === 0 && wordIndex <= 0;

/** What lies over the stage while nothing plays: the button to begin with, and what to do at the end. */
function Cover({ player, onRead }: { player: PaperPlayer; onRead: () => void }) {
  const now = usePlaybackPosition(player);
  if (now.isPlaying) return null;
  if (player.isFinished()) {
    return (
      <div className="fv-cover is-end">
        <h2>That was the video.</h2>
        <div className="fv-choices">
          <button type="button" className="btn btn-primary" onClick={onRead}>
            <BookOpen size={18} />
            Read the paper
          </button>
          <button type="button" className="btn" onClick={player.play}>
            <RotateCcw size={18} />
            Watch again
          </button>
        </div>
      </div>
    );
  }
  if (!isAtStart(now)) return null;
  return (
    <div className="fv-cover">
      <button type="button" className="fv-play" onClick={player.play} aria-label="Play the video">
        <Play size={38} fill="currentColor" strokeWidth={1} />
      </button>
    </div>
  );
}
