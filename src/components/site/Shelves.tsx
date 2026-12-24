import type { PaperDocument } from '../../types/paper';
import { plural } from '../../lib/paperView';
import { go } from '../../lib/route';
import { allTags, SHELVES, shelfOf } from '../../lib/shelves';
import { Cover } from './Cover';
import { useAllProjects } from './projects';

/** The first covers of a shelf or project, the later ones showing behind the first */
export function CoverStack({ papers }: { papers: PaperDocument[] }) {
  return (
    <span className="cover-stack" aria-hidden="true">
      {[0, 1, 2].map((i) => (papers[i] ? <Cover key={i} paper={papers[i]} /> : <span key={i} className="cover cover-blank" />))}
    </span>
  );
}

/** The four shelves, each with its newest covers stacked, and the projects. */
export function Shelves({ papers }: { papers: PaperDocument[] }) {
  const { status, projects } = useAllProjects();
  const inProjects = papers.filter((p) => projects.some((project) => project.paperIds.includes(p.id)));
  return (
    <div className="shelf-tiles five">
      {SHELVES.map(({ id, label }) => {
        const inside = papers.filter((p) => shelfOf(p) === id);
        return (
          <article key={id} className="card shelf-tile">
            <CoverStack papers={inside} />
            <span className="shelf-tile-text">
              <button type="button" className="cover-link" onClick={() => go({ screen: 'shelf', shelf: id })}>
                {label}
              </button>
              <span className="quiet">{plural(inside.length, 'paper')}</span>
            </span>
          </article>
        );
      })}
      <article className="card shelf-tile">
        <CoverStack papers={inProjects} />
        <span className="shelf-tile-text">
          <button type="button" className="cover-link" onClick={() => go({ screen: 'projects' })}>
            Projects
          </button>
          <span className="quiet">{status === 'ready' ? plural(projects.length, 'project') : '\u00a0'}</span>
        </span>
      </article>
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
