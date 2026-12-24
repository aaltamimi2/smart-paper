import type { Film, FilmScene } from '../../../types/film';
import type { PaperSegment } from '../../../types/paper';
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
  const lit = panels.filter((p) => shown.panels.includes(p.id));
  return (
    <section className="fs-place fs-side" style={{ left: side.x, top: side.y, width: side.w, height: side.h }}>
      {segment && <span className="fs-kicker">{segment.figureLabel || (segment.type === 'table' ? 'Table' : 'Figure')}</span>}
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
      {!hasList && shape !== 'upright' && <PanelNames names={lit} />}
      {shape === 'wide' && claim && !hasDock && (
        <p className="fs-claim">
          <b>Claim {scene.claim! + 1}</b>
          {claim.text}
        </p>
      )}
    </section>
  );
}

/** Which panels are looked at, where there is no room to list them all. Names longer than `most` letters are left out. */
export function PanelNames({ names, most = 70 }: { names: { id: string; name: string }[]; most?: number }) {
  if (!names.length) return null;
  const hasRoom = names.length < 3 && names.reduce((sum, n) => sum + n.name.length + 5, 0) <= most;
  return (
    <p key={names.map((n) => n.id).join()} className="fs-names">
      {names.map(({ id, name }) => (
        <span key={id}>
          <b>{id}</b>
          {hasRoom && name}
        </span>
      ))}
    </p>
  );
}
