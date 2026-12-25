import type { FilmOptions } from '../../lib/film/useFilm';
import { useFilmScreen } from '../../lib/film/useFilmScreen';
import { PlayBar, type PlayBarProps } from '../playbar/PlayBar';
import { PaperScreen, type PaperScreenProps } from './PaperScreen';
import type { PaperView } from './ReaderToolbar';

interface ReadingScreenProps extends Omit<PaperScreenProps, 'screen'> {
  /** Read or Watch. It stays when the next paper of the queue begins. */
  view: PaperView;
  onChangeView: (view: PaperView) => void;
  film: FilmOptions;
  bar: Pick<PlayBarProps, 'chat' | 'call' | 'voiceNote'>;
}

/** An open paper with its play bar, which belongs to the film while that is on the screen. */
export function ReadingScreen({ film, bar, view, onChangeView, ...page }: ReadingScreenProps) {
  const { paper, player, playbackRate, onChangePlaybackRate, onOpenSettings } = page;
  const screen = useFilmScreen(paper, player, film, view, onChangeView);
  const { isOn, isAloud, stage, text, player: voice, guide } = screen;
  return (
    <>
      <PaperScreen {...page} screen={screen} />
      <PlayBar
        {...{ paper, player, playbackRate, onChangePlaybackRate, onOpenSettings }}
        {...bar}
        film={isOn && text && voice && guide ? { text, player: voice, guide } : undefined}
        isIdle={screen.shown === 'film' && !isOn && !isAloud && stage !== 'loading'}
      />
    </>
  );
}
