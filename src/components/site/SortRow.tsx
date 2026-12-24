import { ArrowDownUp } from 'lucide-react';
import type { SortChoice } from '../../lib/useSort';

/** What a list is sorted by, and in which direction */
export function SortRow<S extends string>({ choice, labels }: { choice: SortChoice<S>; labels: Record<S, string> }) {
  const { sort, reversed, sorts, change } = choice;
  return (
    <div className="sort-row">
      <label>
        Sort by
        <select value={sort} onChange={(e) => change(e.target.value as S, reversed)}>
          {sorts.map((s) => (
            <option key={s} value={s}>
              {labels[s]}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="btn btn-sm" aria-pressed={reversed} onClick={() => change(sort, !reversed)}>
        <ArrowDownUp size={16} />
        Reverse
      </button>
    </div>
  );
}
