import { useState } from 'react';
import { structureLink, type AnswerPicture as Picture } from '../lib/answer';
import type { FigureAt } from '../lib/usePaperPictures';
import { Zoom } from './reader/Zoom';

/** A figure of the paper or the structure of a molecule, in an answer. A tap shows it on the whole screen. */
export function AnswerPicture({ picture, figureAt }: { picture: Picture; figureAt?: FigureAt }) {
  if (picture.of === 'structure') return <Structure name={picture.name} id={picture.ref} />;
  const figure = figureAt?.(picture.at);
  if (!figure) return <p className="quiet">See {picture.name} in the paper.</p>;
  return (
    <figure className="answer-picture">
      <Zoomable src={figure.src} alt={figure.label} />
      <figcaption>{figure.label} of this paper</figcaption>
    </figure>
  );
}

/** The drawing comes from a database, so the entry is named with it for the reader to check. */
function Structure({ name, id }: { name: string; id: string }) {
  const [state, setState] = useState<'loading' | 'shown' | 'failed'>('loading');
  const [tries, setTries] = useState(0);
  const { database, number, url } = structureLink(id);
  return (
    <figure className={`answer-picture is-structure is-${state}`}>
      {state === 'failed' ? (
        <p>
          The drawing did not arrive.{' '}
          <button type="button" className="text-btn" onClick={() => (setTries(tries + 1), setState('loading'))}>
            Try again
          </button>
        </p>
      ) : (
        <>
          {state === 'loading' && <p role="status">Fetching the structure…</p>}
          <Zoomable
            src={`/api/structures/${id}${tries ? `?try=${tries}` : ''}`}
            alt={`Structure of ${name}`}
            onLoad={() => setState('shown')}
            onError={() => setState('failed')}
          />
        </>
      )}
      <figcaption>
        {name}{' '}
        <a href={url} target="_blank" rel="noreferrer">
          {database} {number}
        </a>
      </figcaption>
    </figure>
  );
}

function Zoomable({ src, alt, onLoad, onError }: { src: string; alt: string; onLoad?: () => void; onError?: () => void }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="answer-image" onClick={() => setOpen(true)} aria-label={`Enlarge: ${alt}`}>
        <img src={src} alt={alt} onLoad={onLoad} onError={onError} />
      </button>
      {isOpen && <Zoom src={src} alt={alt} onClose={() => setOpen(false)} />}
    </>
  );
}
