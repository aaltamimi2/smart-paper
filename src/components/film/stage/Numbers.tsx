import type { FilmScene } from '../../../types/film';
import type { Shown } from '../../../lib/film/state';
import { Fit } from './Fit';
import type { StageLayout } from './layout';

type NumbersScene = Extract<FilmScene, { kind: 'numbers' }>;

const NUMBER = /\d(?:[\d,.]*\d)?/;
const unitOf = (text: string) => text.replace(NUMBER, '').replace(/[~≈∼<>±\s−-]/g, '');

/** Measured values, side by side: their digits roll in, and bars show how they compare when they have the same unit. */
export function Numbers({ scene, shown, layout }: { scene: NumbersScene; shown: Shown; layout: StageLayout }) {
  const { items } = scene;
  const { window: room, em, shape } = layout;
  const hasBars = items.length > 1 && new Set(items.map((i) => unitOf(i.text))).size === 1 && items.every((i) => Number.isFinite(i.value));
  const low = Math.min(0, ...items.map((i) => i.value));
  const span = Math.max(0, ...items.map((i) => i.value)) - low || 1;
  // Upright there is no room for the labels beside the numbers
  const isTable = !hasBars && shape !== 'upright';
  const size = Math.max(1.5 * em, Math.min(shape === 'wide' ? 5 * em : 3.4 * em, room.h / items.length / (hasBars ? 2.9 : isTable ? 1.9 : 2.3), room.w / (isTable ? 14 : 7.5)));
  return (
    <section className={`fs-place fs-numbers${hasBars ? ' has-bars' : isTable ? ' is-table' : ''}`} style={{ left: room.x, top: room.y, width: room.w, height: room.h, '--size': `${size}px` } as React.CSSProperties}>
      <Fit height={room.h}>
        {items.map((item, i) => {
          const isHere = shown.items.includes(i);
          const from = (Math.min(0, item.value) - low) / span;
          return (
            <div key={i} className={`fs-value${isHere ? ' is-here' : ''}${shown.now === i ? ' is-now' : isHere && shown.now !== null ? ' is-back' : ''}`} aria-hidden={!isHere}>
              <Rolling text={item.text} isHere={isHere} />
              <p>{item.label}</p>
              {hasBars && (
                <div className="fs-bar">
                  <i style={{ left: `${from * 100}%`, width: `${(Math.abs(item.value) / span) * 100}%`, transformOrigin: item.value < 0 ? 'right' : 'left' }} />
                </div>
              )}
            </div>
          );
        })}
      </Fit>
    </section>
  );
}

/** Every digit is a strip of all ten that slides to the right one, so nothing but its position changes. */
function Rolling({ text, isHere }: { text: string; isHere: boolean }) {
  const start = text.search(/\d/);
  return (
    <strong className="fs-rolling" role="text" aria-label={text}>
      {[...text].map((letter, i) =>
        /\d/.test(letter) ? (
          <span key={i} aria-hidden="true">
            <i style={{ transform: `translateY(${isHere ? -Number(letter) * 10 : 0}%)`, transitionDuration: `${1000 + (i - start) * 160}ms` }}>{'0123456789'.split('').join('\n')}</i>
          </span>
        ) : (
          <b key={i} aria-hidden="true" className={start >= 0 && i > start && !/[\d.,]/.test(letter) ? 'is-unit' : undefined}>
            {letter === ' ' ? ' ' : letter}
          </b>
        )
      )}
    </strong>
  );
}
