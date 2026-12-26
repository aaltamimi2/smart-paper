import { useState, type ReactNode } from 'react';
import type { Project } from '../../types/paper';
import { ProjectNameForm, useAllProjects } from '../site/projects';
import './found.css';

const LIBRARY = '';
const NEW = 'new';

interface DestinationProps {
  project: Project | null;
  onChange: (projectId: string | null) => void;
  children?: ReactNode;
}

/** Where the papers go that the reader adds */
export function Destination({ project, onChange, children }: DestinationProps) {
  const { enabled, projects, create } = useAllProjects();
  const [isNaming, setNaming] = useState(false);
  if (!enabled) return null;
  return (
    <div className="rs-into">
      <label>
        Add papers to
        <select
          value={isNaming ? NEW : (project?.id ?? LIBRARY)}
          onChange={(e) => {
            setNaming(e.target.value === NEW);
            if (e.target.value !== NEW) onChange(e.target.value || null);
          }}
        >
          <option value={LIBRARY}>My library</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              Library and “{p.name}”
            </option>
          ))}
          <option value={NEW}>A new project…</option>
        </select>
      </label>
      {isNaming && (
        <ProjectNameForm
          label="Name of the new project"
          onSave={async (name) => {
            const made = await create(name);
            onChange(made.id);
            setNaming(false);
          }}
        />
      )}
      {children}
    </div>
  );
}
