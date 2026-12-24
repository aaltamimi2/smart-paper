import type { Film, FilmSource } from '../../../types/film';
import type { PaperDocument } from '../../../types/paper';
import { beatsOf, wordsOf } from '../../../lib/film/script';
import type { PaperPictures } from '../../../lib/usePaperPictures';

export interface FilmStageProps {
  film: Film;
  paper: PaperDocument;
  pictures: PaperPictures;
  beat: number;
  word: number;
  isPlaying: boolean;
  captions: boolean;
  onOpenSource: (source: FilmSource) => void;
}

/** A plain stand-in until the real stage is merged: the heading, the picture and the caption. */
export function FilmStage({ film, paper, pictures, beat, word, captions, onOpenSource }: FilmStageProps) {
  const now = beatsOf(film)[beat];
  if (!now) return null;
  const { scene } = now;
  const key = scene.kind === 'figure' ? paper.segments[scene.segment]?.assetKey : undefined;
  const picture = key ? pictures.pictures[key] : undefined;
  const heading = 'heading' in scene ? scene.heading : scene.kind === 'statement' ? scene.text : film.title;
  return (
    <div className="film-stand-in" style={{ boxSizing: 'border-box', height: '100%', display: 'flex', flexDirection: 'column', gap: 12, justifyContent: 'center', alignItems: 'center', padding: 'calc(var(--film-head) + 8px) calc(var(--film-side, 0px) + 16px) calc(var(--film-foot) + 8px)', color: '#f4f8f7', textAlign: 'center' }}>
      <h2 style={{ margin: 0, fontSize: '1.3rem' }}>{heading}</h2>
      {picture && <img src={picture.dataUrl} alt={heading} style={{ minHeight: 0, flex: '0 1 auto', maxWidth: '100%', objectFit: 'contain', background: '#fff' }} />}
      {captions && (
        <p className="film-stand-in-caption" style={{ margin: 0 }}>
          {wordsOf(now.beat.say).map((w, i) => (
            <span key={i} style={{ opacity: i <= word ? 1 : 0.5 }}>{w} </span>
          ))}
        </p>
      )}
      {now.beat.sources[0] && <button type="button" aria-label="Open the source" onClick={() => onOpenSource(now.beat.sources[0])}>In the paper</button>}
    </div>
  );
}
