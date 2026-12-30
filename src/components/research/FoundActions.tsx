import { useRef } from 'react';
import { Check, FileUp, FolderPlus, Loader2, Plus } from 'lucide-react';
import type { PaperDocument, Project } from '../../types/paper';
import type { FoundPaper, Research } from '../../types/research';
import { arrivalId, type FoundPapers } from '../../lib/research/useFoundPapers';
import { go } from '../../lib/route';
import { useAllProjects } from '../site/projects';
import './found.css';

/** What can be done with a found paper that the library has */
export function OwnedFoot({ owned, project }: { owned: PaperDocument; project: Project | null }) {
  const { setPaper } = useAllProjects();
  return (
    <>
      <button type="button" className="btn rs-owned" onClick={() => go({ screen: 'paper', paperId: owned.id })}>
        <Check size={18} />
        In your library
      </button>
      {project && !project.paperIds.includes(owned.id) && (
        <button type="button" className="btn" aria-label={`Add to “${project.name}”`} title={`Add to “${project.name}”`} onClick={() => setPaper(project, owned.id, true)}>
          <FolderPlus size={18} />
          Add to project
        </button>
      )}
    </>
  );
}

interface AddFootProps {
  run: Research;
  paper: FoundPaper;
  project: Project | null;
  found: FoundPapers;
}

/** The ways to have a found paper in the library, and how far it is on its way there */
export function AddFoot({ run, paper, project, found }: AddFootProps) {
  const arrival = found.arrivals.find((a) => a.id === arrivalId(run, paper));
  const input = useRef<HTMLInputElement | null>(null);
  const projectId = project?.id ?? null;
  if (arrival?.other) {
    const { title, isIt, keep, drop } = arrival.other;
    return (
      <div className="rs-other" role="alert">
        <p>
          This PDF seems to be another paper: <strong>{title}</strong>
        </p>
        <button type="button" className="btn btn-sm" onClick={isIt}>
          It is this one
        </button>
        <button type="button" className="btn btn-sm" onClick={keep}>
          Add it anyway
        </button>
        <button type="button" className="btn btn-sm" onClick={drop}>
          Leave it out
        </button>
      </div>
    );
  }
  const placed = arrival?.paperId;
  if (arrival && !arrival.failed && !placed) {
    return (
      <span className="rs-arriving" role="status">
        <Loader2 size={18} className="spin" />
        {arrival.label}
      </span>
    );
  }
  const into = project ? `Add to “${project.name}”` : 'Add to library';
  return (
    <>
      {placed && (
        <p className="rs-placed" role="status">
          <Check size={18} />
          {arrival.label}
          <button type="button" className="text-btn" onClick={() => go({ screen: 'paper', paperId: placed })}>
            Open it
          </button>
        </p>
      )}
      {/* Where it goes stands once above the papers */}
      {paper.open ? (
        <button type="button" className="btn btn-primary" aria-label={into} title={into} onClick={() => found.addOpen(run, paper, projectId)}>
          <Plus size={18} />
          Add
        </button>
      ) : null}
      {(!paper.open || arrival?.failed) && (
        <button type="button" className="btn" onClick={() => input.current?.click()}>
          <FileUp size={18} />
          Add the PDF
        </button>
      )}
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        aria-label={`PDF of ${paper.title}`}
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) found.addFiles(run, files.slice(0, 1), paper, projectId);
        }}
      />
      {arrival?.failed && (
        <p className="rs-problem" role="alert">
          {arrival.label}
        </p>
      )}
    </>
  );
}
