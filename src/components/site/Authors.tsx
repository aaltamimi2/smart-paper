import { shortAuthors } from '../../lib/paperView';

/** The first authors on one line. Where they don't fit, the names are cut and not the number of further ones. */
export function Authors({ authors, keep }: { authors: string; keep?: number }) {
  const [, names, more] = shortAuthors(authors, keep).match(/^(.*?)( \+\d+)?$/s)!;
  return (
    <span className="quiet authors">
      <span className="one-line">{names}</span>
      {more && <span>{more}</span>}
    </span>
  );
}
