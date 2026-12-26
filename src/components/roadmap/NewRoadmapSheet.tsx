import { useMemo, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import type { ReadingList, Roadmap } from '../../types/roadmap';
import { plural } from '../../lib/paperView';
import { MOST_STEPS, readList } from '../../lib/roadmap/readList';
import { Destination } from '../research/Destination';
import { useAllProjects } from '../site/projects';
import { useAllRoadmaps } from '../site/roadmaps';
import { Sheet } from '../site/Sheet';

export const LONGEST_NAME = 160;

/** "50 papers in 5 parts, 4 of them marked as read" */
function summary({ papers, parts }: ReadingList): string {
  const read = papers.filter((p) => p.isDone).length;
  return `${plural(papers.length, 'paper')}${parts.length ? ` in ${plural(parts.length, 'part')}` : ''}${read ? `, ${read} of them marked as read` : ''}`;
}

/** Makes a roadmap from any list of papers. It shows what was read from the list before it is saved. */
export function NewRoadmapSheet({ onClose, onMade }: { onClose: () => void; onMade: (roadmap: Roadmap) => void }) {
  const { create } = useAllRoadmaps();
  const { projects } = useAllProjects();
  const [text, setText] = useState('');
  const [typedName, setTypedName] = useState<string | null>(null);
  const [into, setInto] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const file = useRef<HTMLInputElement | null>(null);
  const list = useMemo(() => readList(text), [text]);
  const count = list.papers.length;
  const name = typedName ?? list.name.slice(0, LONGEST_NAME);

  const save = async () => {
    setSaving(true);
    setProblem('');
    try {
      onMade(await create(text, name.trim(), into));
    } catch (err) {
      setProblem(err instanceof Error && 'status' in err ? err.message : 'This could not be saved. Check your connection and try again.');
      setSaving(false);
    }
  };

  return (
    <Sheet title="New roadmap" onClose={onClose}>
      <div className="rm-new">
        <label className="rm-field">
          The list of papers, in the order to read them
          <textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder={'1. Attention Is All You Need, Vaswani et al. (2017)\n2. …'} />
        </label>
        <button type="button" className="btn rm-pick" onClick={() => file.current?.click()}>
          <FileUp size={18} />
          Choose a text file
        </button>
        <input
          ref={file}
          type="file"
          accept=".md,.markdown,.txt,text/markdown,text/plain"
          aria-label="File with the list"
          hidden
          onChange={(e) => {
            const [chosen] = e.target.files ?? [];
            e.target.value = '';
            if (chosen) void chosen.text().then(setText, () => setProblem('This file could not be read.'));
          }}
        />
        {!text.trim() ? (
          <p className="quiet">No list yet? Ask an AI for the papers to read to master a topic, most important first, with title, authors and year. Then paste its answer here.</p>
        ) : count ? (
          <div className="rm-preview" role="status">
            <p>
              <strong>{summary(list)}</strong>
            </p>
            <ol>
              {list.papers.slice(0, 3).map((p) => (
                <li key={p.number}>{p.title}</li>
              ))}
            </ol>
            {count > 3 && <p className="quiet">and {count === MOST_STEPS ? `${count - 3} more, which is the most a roadmap can have` : `${count - 3} more`}</p>}
          </div>
        ) : (
          <p className="rs-problem" role="status">
            No papers were found in this text. Put each one on a line of its own, with its title.
          </p>
        )}
        {count > 0 && (
          <>
            <label className="rm-field">
              Name
              <input type="text" value={name} maxLength={LONGEST_NAME} onChange={(e) => setTypedName(e.target.value)} placeholder="Such as Transformers from the beginning" />
            </label>
            <Destination project={projects.find((p) => p.id === into) ?? null} onChange={setInto} />
          </>
        )}
        {problem && (
          <p className="rs-problem" role="alert">
            {problem}
          </p>
        )}
        <button type="button" className="btn btn-primary btn-lg" disabled={!count || !name.trim() || isSaving} onClick={() => void save()}>
          {isSaving ? 'Making the roadmap…' : 'Make roadmap'}
        </button>
      </div>
    </Sheet>
  );
}
