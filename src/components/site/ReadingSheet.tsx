import { useState } from 'react';
import { Plus } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { addTag, allTags, MAX_TAG_LENGTH, MAX_TAGS, moveToShelf, SHELVES, shelfOf, toDay } from '../../lib/shelves';
import { ProjectChoice } from './projects';
import { useReading } from './reading';
import { Sheet } from './Sheet';

/** Where a paper is shelved, when it was read, and its tags. Every change is saved at once. */
export function ReadingSheet({ paper, onClose }: { paper: PaperDocument; onClose: () => void }) {
  const { papers, onChange } = useReading();
  const [typedTag, setTypedTag] = useState('');
  const shelf = shelfOf(paper);
  const tags = paper.tags ?? [];
  const known = allTags(papers).map((t) => t.tag);
  const isFull = tags.length >= MAX_TAGS;
  const choices = [...new Set([...known, ...tags])];

  return (
    <Sheet title="Shelf, projects and tags" onClose={onClose}>
      <div className="shelf-choice" role="group" aria-label="Shelf">
        {SHELVES.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-pressed={shelf === s.id}
            onClick={() => s.id !== shelf && onChange(paper, moveToShelf(paper, s.id, toDay(new Date())))}
          >
            {s.label}
          </button>
        ))}
      </div>

      {shelf !== 'want' && <DateFields key={shelf} paper={paper} withFinish={shelf === 'read'} />}

      <ProjectChoice paperId={paper.id} />

      <div className="choice">
        <strong>Tags</strong>
        {choices.length > 0 && (
          <div className="tag-list">
            {choices.map((tag) => (
              <button
                key={tag}
                type="button"
                className="tag"
                aria-pressed={tags.includes(tag)}
                onClick={() =>
                  onChange(paper, {
                    tags: tags.includes(tag) ? tags.filter((t) => t !== tag) : addTag(tags, tag, known),
                  })
                }
              >
                {tag}
              </button>
            ))}
          </div>
        )}
        {isFull && <p className="quiet">A paper can have {MAX_TAGS} tags. Take one off to add another.</p>}
        <form
          className="link-field"
          onSubmit={(e) => {
            e.preventDefault();
            const next = addTag(tags, typedTag, known);
            if (next !== tags) onChange(paper, { tags: next });
            setTypedTag('');
          }}
        >
          <input
            type="text"
            placeholder="New tag"
            aria-label="New tag"
            maxLength={MAX_TAG_LENGTH}
            value={typedTag}
            onChange={(e) => setTypedTag(e.target.value)}
          />
          <button type="submit" className="round-btn round-accent" disabled={isFull || !typedTag.trim()} aria-label="Add tag">
            <Plus size={20} />
          </button>
        </form>
      </div>
    </Sheet>
  );
}

function DateFields({ paper, withFinish }: { paper: PaperDocument; withFinish: boolean }) {
  const { onChange } = useReading();
  const today = toDay(new Date());
  const [started, setStarted] = useState(paper.startedOn ?? '');
  const [finished, setFinished] = useState(paper.finishedOn ?? '');
  const problem = problemWith(started, withFinish ? finished : '', today);

  const change = (nextStarted: string, nextFinished: string) => {
    setStarted(nextStarted);
    setFinished(nextFinished);
    if (problemWith(nextStarted, withFinish ? nextFinished : '', today)) return;
    onChange(paper, {
      startedOn: nextStarted || null,
      ...(withFinish && { finishedOn: nextFinished || null }),
    });
  };

  return (
    <div className="choice">
      <div className="field-pair date-pair">
        <label>
          Started
          <input type="date" max={today} value={started} onChange={(e) => change(e.target.value, finished)} />
        </label>
        {withFinish && (
          <label>
            Finished
            <input type="date" max={today} value={finished} onChange={(e) => change(started, e.target.value)} />
          </label>
        )}
      </div>
      {problem && <p className="field-problem">{problem}</p>}
      {withFinish && !finished && (
        <p className="quiet">Add the day you finished to count this paper in your reading challenge.</p>
      )}
    </div>
  );
}

function problemWith(started: string, finished: string, today: string): string {
  // Typing a year passes through years like 0202, which are never saved.
  if ([started, finished].some((day) => day && (day < '1900' || day > today))) {
    return 'Pick a day up to today.';
  }
  if (started && finished && started > finished) return 'The start date is after the finish date.';
  return '';
}
