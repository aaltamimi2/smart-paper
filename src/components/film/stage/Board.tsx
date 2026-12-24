import { Check, Minus, X } from 'lucide-react';
import type { FilmScene } from '../../../types/film';
import type { Shown, Verdict } from '../../../lib/film/state';
import { Fit } from './Fit';
import { moveTo, type StageLayout } from './layout';

const VERDICTS: Record<Verdict, string> = { yes: 'Yes', no: 'No', partly: 'Partly', open: 'Still open' };

export function VerdictMark({ is }: { is?: Verdict }) {
  return (
    <span className={`fs-verdict-mark is-${is ?? 'none'}`} aria-hidden="true">
      {is === 'yes' ? <Check strokeWidth={3.4} /> : is === 'no' ? <X strokeWidth={3.4} /> : is === 'partly' ? <Minus strokeWidth={3.8} /> : is === 'open' ? '?' : null}
    </span>
  );
}

interface BoardProps {
  scene: Extract<FilmScene, { kind: 'board' }>;
  shown: Shown;
  layout: StageLayout;
  isDocked: boolean;
}

/** Hypotheses, steps or points. While other scenes go on it shrinks to its small form at the side. */
export function Board({ scene, shown, layout, isDocked }: BoardProps) {
  const { main, dock, shape } = layout;
  const { items, style, heading } = scene;
  const isRow = shape !== 'upright';
  const columns = items.length <= 4 ? items.length : Math.ceil(items.length / 2);
  const letters = items.reduce((sum, i) => sum + i.title.length + (i.text?.length ?? 0) * 0.8, 0);
  const isDense = shape === 'wide' ? letters > 170 * items.length : letters > (shape === 'low' ? 85 * items.length : 330);
  return (
    <>
      <section
        className={`fs-place fs-board is-${style}${isRow ? ' is-row' : ''}${isDense ? ' is-dense' : ''}${isDocked ? ' is-away' : ''}`}
        style={{ left: main.x, top: main.y, width: main.w, height: main.h, transform: isDocked ? moveTo(main, dock, main) : 'none' }}
        inert={isDocked}
      >
        <Fit height={main.h}>
          <h2 className="fs-heading">{heading}</h2>
          <ol style={{ '--count': columns } as React.CSSProperties}>
            {items.map((item, i) => {
              const verdict = shown.verdicts[i];
              const isHere = shown.items.includes(i);
              return (
                <li key={i} className={`${isHere ? 'is-here' : ''}${isRow && (i + 1) % columns === 0 ? ' is-end' : ''}${shown.now === i ? ' is-now' : isHere && shown.now !== null ? ' is-back' : ''}${verdict ? ` has-verdict is-${verdict}` : ''}`} aria-hidden={!isHere}>
                  <div className="fs-card">
                    <span className="fs-number">{style === 'points' ? null : i + 1}</span>
                    <div>
                      <h3>{item.title}</h3>
                      {item.text && <p>{item.text}</p>}
                    </div>
                    {style === 'questions' && (isRow || verdict) && (
                      <span className="fs-verdict">
                        {verdict && (
                          <span key={verdict}>
                            <VerdictMark is={verdict} />
                            {VERDICTS[verdict]}
                          </span>
                        )}
                      </span>
                    )}
                    <i className="fs-lit" />
                  </div>
                </li>
              );
            })}
          </ol>
        </Fit>
      </section>
      <aside className={`fs-place fs-small-board${isDocked ? '' : ' is-away'}`} style={{ left: dock.x, top: dock.y, width: dock.w, height: dock.h || undefined }} aria-hidden={!isDocked}>
        <strong>{heading}</strong>
        <ul>
          {items.map((item, i) => (
            <li key={i} className={shown.items.includes(i) ? '' : 'is-ahead'}>
              {shown.verdicts[i] ? <VerdictMark is={shown.verdicts[i]} /> : <span className="fs-verdict-mark is-none">{i + 1}</span>}
              <span>{item.title}</span>
            </li>
          ))}
        </ul>
      </aside>
    </>
  );
}
