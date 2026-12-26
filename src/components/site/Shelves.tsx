import { useMemo } from 'react';
import type { PaperDocument } from '../../types/paper';
import { plural } from '../../lib/paperView';
import { viewSteps } from '../../lib/roadmap/steps';
import { go, type Route } from '../../lib/route';
import { allTags, SHELVES, shelfOf } from '../../lib/shelves';
import { Cover } from './Cover';
import { useAllProjects } from './projects';
import { useAllRoadmaps } from './roadmaps';

/** The first covers of a shelf or project, the later ones showing behind the first */
function CoverStack({ papers }: { papers: PaperDocument[] }) {
  return (
    <span className="cover-stack" aria-hidden="true">
      {[0, 1, 2].map((i) => (papers[i] ? <Cover key={i} paper={papers[i]} /> : <span key={i} className="cover cover-blank" />))}
    </span>
  );
}

/** A shelf, a project or all projects, with how much is in it */
export function ShelfTile({ papers, name, count, to }: { papers: PaperDocument[]; name: string; count: string; to: Route }) {
  return (
    <article className="card shelf-tile">
      <CoverStack papers={papers} />
      <span className="shelf-tile-text">
        <button type="button" className="cover-link" onClick={() => go(to)}>
          {name}
        </button>
        <span className="quiet">{count}</span>
      </span>
    </article>
  );
}

/** The four shelves, each with its newest covers stacked, the projects and the roadmaps. */
export function Shelves({ papers }: { papers: PaperDocument[] }) {
  const { status, projects } = useAllProjects();
  const { status: roadmapStatus, roadmaps } = useAllRoadmaps();
  const onRoadmaps = useMemo(() => new Set(roadmaps.flatMap((r) => viewSteps(r, papers)).map((v) => v.owned)), [papers, roadmaps]);
  const inProjects = papers.filter((p) => projects.some((project) => project.paperIds.includes(p.id)));
  return (
    <div className="shelf-tiles all">
      {SHELVES.map(({ id, label }) => {
        const inside = papers.filter((p) => shelfOf(p) === id);
        return <ShelfTile key={id} papers={inside} name={label} count={plural(inside.length, 'paper')} to={{ screen: 'shelf', shelf: id }} />;
      })}
      <ShelfTile papers={inProjects} name="Projects" count={status === 'ready' ? plural(projects.length, 'project') : '\u00a0'} to={{ screen: 'projects' }} />
      <ShelfTile papers={papers.filter((p) => onRoadmaps.has(p))} name="Roadmaps" count={roadmapStatus === 'ready' ? plural(roadmaps.length, 'roadmap') : '\u00a0'} to={{ screen: 'roadmaps' }} />
    </div>
  );
}

export function TagLinks({ papers }: { papers: PaperDocument[] }) {
  const tags = allTags(papers);
  if (tags.length === 0) return null;
  return (
    <section className="shelf">
      <h2>Tags</h2>
      <div className="tag-list tag-links">
        {tags.map(({ tag, count }) => (
          <button key={tag} type="button" className="tag" onClick={() => go({ screen: 'tag', tag })}>
            {tag} <span className="quiet">{count}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
