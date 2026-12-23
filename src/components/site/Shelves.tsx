import type { PaperDocument } from '../../types/paper';
import { plural } from '../../lib/paperView';
import { go } from '../../lib/route';
import { allTags, SHELVES, shelfOf } from '../../lib/shelves';
import { Cover } from './Cover';

/** The four shelves, each with its newest covers stacked. */
export function Shelves({ papers }: { papers: PaperDocument[] }) {
  return (
    <div className="shelf-tiles">
      {SHELVES.map(({ id, label }) => {
        const inside = papers.filter((p) => shelfOf(p) === id);
        return (
          <article key={id} className="card shelf-tile">
            <span className="cover-stack" aria-hidden="true">
              {[0, 1, 2].map((i) =>
                inside[i] ? <Cover key={i} paper={inside[i]} /> : <span key={i} className="cover cover-blank" />
              )}
            </span>
            <span className="shelf-tile-text">
              <button type="button" className="cover-link" onClick={() => go({ screen: 'shelf', shelf: id })}>
                {label}
              </button>
              <span className="quiet">{plural(inside.length, 'paper')}</span>
            </span>
          </article>
        );
      })}
    </div>
  );
}

export function TagLinks({ papers }: { papers: PaperDocument[] }) {
  const tags = allTags(papers);
  if (tags.length === 0) return null;
  return (
    <section className="shelf">
      <h2>Tags</h2>
      <div className="tag-list">
        {tags.map(({ tag, count }) => (
          <button key={tag} type="button" className="tag" onClick={() => go({ screen: 'tag', tag })}>
            {tag} <span className="quiet">{count}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
