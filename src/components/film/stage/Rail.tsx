import { Fragment, useMemo } from 'react';
import type { Film } from '../../../types/film';
import { chaptersOf, claimsAt, progressAt } from '../../../lib/film/state';
import type { StageLayout } from './layout';

interface RailProps {
  film: Film;
  beat: number;
  word: number;
  sceneIndex: number;
  layout: StageLayout;
}

/** A quiet line along the top: the chapters, how far the story is, and which claim it is at */
export function Rail({ film, beat, word, sceneIndex, layout }: RailProps) {
  const chapters = useMemo(() => chaptersOf(film), [film]);
  const claims = useMemo(() => claimsAt(film, sceneIndex), [film, sceneIndex]);
  const progress = progressAt(film, beat, word);
  const { rail, shape } = layout;
  const now = chapters.filter((c) => c.beat <= beat).length - 1;
  // Names are only printed under all chapters where they fit
  const hasNames = shape === 'wide' && chapters.reduce((sum, c) => sum + c.name.length + 4, 0) * 0.55 * Math.max(13, 0.82 * layout.em) < rail.w * 0.86;
  return (
    <nav className="fs-rail" style={{ left: rail.x, top: rail.y, width: rail.w, height: rail.h }} aria-label="Where the film is">
      <ol className={hasNames ? 'has-names' : ''}>
        {chapters.map((chapter, i) => (
          <li key={i} className={i === now ? 'is-now' : i < now ? 'is-past' : ''} style={{ flexGrow: chapter.length + 0.04 }} aria-current={i === now ? 'step' : undefined}>
            <i>
              <i style={{ transform: `scaleX(${Math.max(0, Math.min(1, (progress - chapter.from) / chapter.length)) || 0})` }} />
            </i>
            {hasNames && <span>{chapter.name}</span>}
          </li>
        ))}
      </ol>
      {!hasNames && (
        <span className="fs-chapter" key={now}>
          {chapters[now]?.name}
        </span>
      )}
      {claims.length > 0 && (
        <p className="fs-claims">
          Claims
          {claims.map((is, i) => (
            <Fragment key={i}>
              {' '}
              <b className={`is-${is}`} title={film.claims[i].text}>
                {i + 1}
              </b>
            </Fragment>
          ))}
        </p>
      )}
    </nav>
  );
}
