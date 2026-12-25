import type { Film, FilmPanel, FilmScene } from '../../../types/film';
import type { PaperSegment } from '../../../types/paper';
import { figureName } from '../../../lib/reader/document';
import type { Shown } from '../../../lib/film/state';
import type { StageLayout } from './layout';

interface SideProps {
  film: Film;
  scene: Extract<FilmScene, { kind: 'figure' | 'numbers' }>;
  shown: Shown;
  segment?: PaperSegment;
  layout: StageLayout;
  hasDock: boolean;
}

/** The words beside a figure or numbers: what this is about, which panel is looked at, and which claim it serves. */
export function Side({ film, scene, shown, segment, layout, hasDock }: SideProps) {
  const { side, shape } = layout;
  const panels = scene.kind === 'figure' ? scene.panels : [];
  const claim = scene.claim === undefined ? undefined : film.claims[scene.claim];
  const hasList = shape === 'wide' && panels.length > 1 && panels.length <= (hasDock ? 4 : 7);
  const lit = panelsInFocus(panels, shown);
  return (
    <section className={`fs-place fs-side${scene.heading.length > 36 ? ' is-long' : ''}`} style={{ left: side.x, top: side.y, width: side.w, height: side.h }}>
      {segment && <span className="fs-kicker">{figureName(segment)}</span>}
      <h2 className="fs-heading">{scene.heading}</h2>
      {hasList && (
        <ul className={lit.length ? 'has-lit' : ''}>
          {panels.map((panel, i) => (
            <li key={i} className={lit.includes(panel) ? 'is-lit' : ''}>
              <b>{panel.id}</b>
              <span>{panel.name}</span>
            </li>
          ))}
        </ul>
      )}
      {!hasList && shape !== 'upright' && <PanelNames names={lit} most={shape === 'low' && lit.length > 1 ? 24 : 70} />}
      {shape === 'wide' && claim && !hasDock && (
        <p className="fs-claim">
          <b>Claim {scene.claim! + 1}</b>
          {claim.text}
        </p>
      )}
    </section>
  );
}

/** The panels in focus. The only panel of a figure has no letter printed on it, so it is named without one. */
export const panelsInFocus = (panels: FilmPanel[], shown: Shown) => (panels.length > 1 ? panels.filter((p) => shown.panels.includes(p.id)) : panels.map((p) => ({ ...p, id: '' })));

/** Which panels are looked at, where there is no room to list them all. Names longer than `most` letters are left out. */
export function PanelNames({ names, most = 70 }: { names: { id: string; name: string }[]; most?: number }) {
  if (!names.length) return null;
  const hasRoom = names.length < 3 && names.reduce((sum, n) => sum + n.name.length + 5, 0) <= most;
  return (
    <p key={names.map((n) => n.id).join()} className="fs-names">
      {names.map(({ id, name }) => (
        <span key={id}>
          {id && <b>{id}</b>}
          {hasRoom && name}
        </span>
      ))}
    </p>
  );
}
