import { useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { renderProseWithInlineMath } from '../../lib/mathSpeech';
import { plural, shortAuthors } from '../../lib/paperView';
import type { Recommendation } from '../../lib/recommend/rank';
import { useRecommendations } from '../../lib/recommend/useRecommendations';
import { formatDay } from '../../lib/shelves';
import { useReading } from './reading';

interface SuggestionsProps {
  onAdd: (paper: { ref: string; title: string }) => void;
  /** Papers being downloaded now */
  addingIds: string[];
}

const pageOf = (p: Recommendation) =>
  p.source === 'pmc' ? `https://pmc.ncbi.nlm.nih.gov/articles/${p.ref}/` : `https://arxiv.org/abs/${p.ref}`;

function factsLine(p: Recommendation): string {
  const facts = [p.venue, /^\d{4}-\d{2}-\d{2}$/.test(p.publishedOn) && formatDay(p.publishedOn)];
  if (p.votes) facts.push(plural(p.votes, 'vote'));
  if (p.citations) facts.push(plural(p.citations, 'citation'));
  return facts.filter(Boolean).join(' · ');
}

/** Recent open-access papers picked from the reader's shelves, each with a button that adds it. */
export function Suggestions({ onAdd, addingIds }: SuggestionsProps) {
  const { papers } = useReading();
  // Every paper added changes the library. Choosing from the library as it was when the list opened
  // keeps the rows in place, so that the next tap lands on the paper it was meant for.
  const [library, setLibrary] = useState(papers);
  if (library.length === 0 && papers.length > 0) setLibrary(papers);
  const { status, picks: chosen, retry } = useRecommendations(library, true);
  const added = new Set(papers.map((p) => p.sourceRef.replace(/v\d+$/, '')));
  const picks = chosen.filter((p) => !added.has(p.ref));

  if (status === 'loading') {
    return (
      <p className="quiet suggestions-note" role="status">
        <Loader2 size={18} className="spin" /> Looking for new papers like the ones on your shelves…
      </p>
    );
  }
  if (status === 'error') {
    return (
      <div className="suggestions-note" role="status">
        <p className="quiet">Suggestions could not be loaded.</p>
        <button type="button" className="btn btn-sm" onClick={retry}>
          Try again
        </button>
      </div>
    );
  }
  if (chosen.length > 0 && picks.length === 0) return <p className="quiet suggestions-note">You added them all.</p>;
  if (picks.length === 0) return <p className="quiet suggestions-note">No new papers match your shelves today.</p>;

  return (
    <ul className="suggestions">
      {picks.map((p) => {
        const adding = addingIds.includes(p.ref);
        return (
          <li key={p.ref}>
            <div className="suggestion-text">
              <a href={pageOf(p)} target="_blank" rel="noopener noreferrer">
                <span dangerouslySetInnerHTML={{ __html: renderProseWithInlineMath(p.title) }} />
              </a>
              <p className="quiet one-line">{shortAuthors(p.authors)}</p>
              <p className="quiet one-line">{factsLine(p)}</p>
              <p className="suggestion-reason">{p.reason}</p>
            </div>
            <button
              type="button"
              className="round-btn"
              disabled={adding}
              onClick={() => onAdd({ ref: p.ref, title: p.title })}
              aria-label={adding ? `Adding ${p.title}` : `Add ${p.title} to the queue`}
            >
              {adding ? <Loader2 size={20} className="spin" /> : <Plus size={20} />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
