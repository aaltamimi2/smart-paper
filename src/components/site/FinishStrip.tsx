import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { PaperDocument } from '../../types/paper';
import { isReadingUnsent } from '../../lib/paperStore';
import { useReading } from './reading';
import { StarInput } from './Stars';

const STAYS_MS = 20_000;
const STAYS_AFTER_RATING_MS = 2500;

/** Asks for a rating above the player while the next paper reads on, and goes away by itself. */
export function FinishStrip({ paper, onOpen, onClose }: { paper: PaperDocument; onOpen: () => void; onClose: () => void }) {
  const { onChange } = useReading();
  const [isRated, setRated] = useState(false);

  // Time counts only while someone can see it, so it is still there when a locked phone is picked up
  useEffect(() => {
    let left = isRated ? STAYS_AFTER_RATING_MS : STAYS_MS;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      left -= 500;
      if (left <= 0) onClose();
    }, 500);
    return () => window.clearInterval(timer);
  }, [isRated, onClose, paper.id]);

  return (
    <section className="finish-strip" role="status" aria-label="Finished paper">
      <button type="button" className="finish-strip-text" onClick={onOpen}>
        <span className="quiet">{isReadingUnsent(paper.id) ? 'You finished this. No connection right now, so it’s kept here' : 'You finished'}</span>
        <strong className="one-line">{paper.title}</strong>
      </button>
      <StarInput
        value={paper.rating}
        onRate={(rating) => {
          onChange(paper, { rating });
          setRated(rating !== null);
        }}
        size={26}
      />
      <button type="button" className="round-btn" onClick={onClose} aria-label="Dismiss">
        <X size={18} />
      </button>
    </section>
  );
}
