import { ArrowDownUp } from 'lucide-react';
import type { SortChoice } from '../../lib/useSort';

/** The two directions in words, for what isn't sorted by date */
const ORDERS: Record<string, [string, string]> = {
  title: ['A to Z', 'Z to A'],
  name: ['A to Z', 'Z to A'],
  rating: ['Best first', 'Best last'],
};
const BY_DATE = ['Newest first', 'Oldest first'];

/** What a list is sorted by, and in which direction. The button says how the list stands, and turns it round. */
export function SortRow<S extends string>({ choice, labels }: { choice: SortChoice<S>; labels: Record<S, string> }) {
  const { sort, reversed, sorts, change } = choice;
  return (
    <div className="sort-row">
      <label>
        <span>Sort by</span>
        <select value={sort} onChange={(e) => change(e.target.value as S, reversed)}>
          {sorts.map((s) => (
            <option key={s} value={s}>
              {labels[s]}
            </option>
          ))}
        </select>
      </label>
      <button type="button" className="btn btn-sm" title="Turn the order round" onClick={() => change(sort, !reversed)}>
        <ArrowDownUp size={16} />
        {(ORDERS[sort] ?? BY_DATE)[reversed ? 1 : 0]}
      </button>
    </div>
  );
}
