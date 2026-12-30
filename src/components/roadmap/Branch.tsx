import { useLayoutEffect, useRef } from 'react';
import { Check, Plus } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import type { BranchStep } from '../../lib/references/branch';
import { authorAndYear } from '../../lib/references/shelf';
import { go } from '../../lib/route';

/** The picked references of a paper, across the page. The roadmap itself runs down. */
export function Branch({ paper, steps }: { paper: PaperDocument; steps: BranchStep[] }) {
  const next = steps.findIndex((s) => !s.isDone);
  const line = useRef<HTMLOListElement | null>(null);
  // Of a long branch the next one is in sight, with the last that was read before it
  useLayoutEffect(() => {
    const before = line.current?.children[next - 1] as HTMLElement | undefined;
    if (line.current) line.current.scrollLeft = before ? before.offsetLeft - line.current.offsetLeft : 0;
  }, [next]);
  return (
    <ol ref={line} className="rm-branch" aria-label={`Picked references of ${paper.title}`}>
      {steps.map(({ entry, key, pick, owned, isDone }, i) => {
        const name = authorAndYear(entry, pick.work);
        const title = pick.work?.title ?? entry.text;
        return (
          <li key={key} className={`${isDone ? 'is-done' : owned ? 'is-owned' : ''}${i === next ? ' is-next' : ''}`}>
            <button type="button" title={title} aria-label={`${isDone ? 'Read' : i === next ? 'Next' : 'To read'}: ${title}${owned ? ', in your library' : ''}`} onClick={() => go({ screen: 'references', paperId: paper.id, at: key })}>
              <span className="rm-leaf">{isDone ? <Check size={15} /> : entry.label || entry.index + 1}</span>
              <span>{name}</span>
            </button>
          </li>
        );
      })}
      <li className="is-more">
        <button type="button" onClick={() => go({ screen: 'references', paperId: paper.id })}>
          <span className="rm-leaf">
            <Plus size={15} />
          </span>
          <span>See all</span>
        </button>
      </li>
    </ol>
  );
}
