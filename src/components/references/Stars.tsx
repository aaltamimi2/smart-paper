import { useMemo } from 'react';
import { Loader2, Star } from 'lucide-react';
import type { References } from '../../lib/references/useReferences';
import type { KnownReference } from '../../types/references';
import { plural } from '../../lib/paperView';

const MEANING = ['No star', 'Important in its field', 'A landmark of its field'];

/** One or two gold stars, or nothing */
export function StarMark({ stars, size = 14 }: { stars?: number; size?: number }) {
  if (!stars) return null;
  return (
    <span className="rf-stars" role="img" aria-label={`${plural(stars, 'star')}: ${MEANING[stars].toLowerCase()}`}>
      {Array.from({ length: stars }, (_, i) => (
        <Star key={i} size={size} fill="currentColor" strokeWidth={1.5} />
      ))}
    </span>
  );
}

/** Underlines the starred works where the text names them: one line for a star, two for a landmark */
export function StarsInText({ references: { list, known } }: { references: References }) {
  const rules = useMemo(() => {
    const marked = [1, 2].map((stars) => list.flatMap(({ index }) => (known(index)?.stars === stars ? [`.rd-cite[data-refs~="${index}"]`] : [])));
    return marked.flatMap((places, i) => (places.length ? [`:is(${places}) { text-decoration: underline ${i ? 'double' : 'solid'} var(--rf-gold); }`] : [])).join('\n');
  }, [known, list]);
  return rules && <style>{rules}</style>;
}

/** How much one work matters in its field, or the way to find out for the whole list */
export function StarsOfWork({ references, known, asks = true }: { references: References; known?: KnownReference; asks?: boolean }) {
  if (known?.stars === undefined) return asks ? <RateButton references={references} /> : null;
  const { stars, why, ratedBy } = known;
  return (
    <p className={`rf-verdict${stars ? '' : ' is-none'}`}>
      <StarMark stars={stars} size={16} />
      <span>
        <strong>{MEANING[stars]}</strong>
        {!stars ? ': not among the key papers of its field' : why && ratedBy !== 'counts' ? `. ${why}` : ''}
      </span>
    </p>
  );
}

/** Asks for the stars of all references at once, and shows how far that is */
export function RateButton({ references }: { references: References }) {
  const { enabled, list, stars } = references;
  if (!enabled) return null;
  if (stars.step) {
    return (
      <p className="rf-rating" role="status">
        <Loader2 size={17} className="spin" />
        {stars.step === 'find' ? `Looking up all ${plural(list.length, 'reference')}` : 'Weighing them against their field'}
      </p>
    );
  }
  return (
    <div className="rf-rate">
      <button type="button" className="btn" onClick={() => stars.start()}>
        <Star size={17} />
        Star the key papers
      </button>
      <span className="quiet">{list.length > 1 ? `AI rates all ${list.length} references of this paper, once.` : 'AI rates it once.'}</span>
      {stars.problem && (
        <p className="rs-problem" role="alert">
          {stars.problem}
        </p>
      )}
    </div>
  );
}
