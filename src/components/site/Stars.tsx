import { useState } from 'react';
import { Star } from 'lucide-react';

const FIVE = [1, 2, 3, 4, 5];

function StarRow({ value, size }: { value: number; size: number }) {
  return (
    <>
      {FIVE.map((n) => (
        <span key={n} className="star" aria-hidden="true">
          <Star size={size} />
          <span className="star-fill" style={{ width: `${Math.min(1, Math.max(0, value - n + 1)) * 100}%` }}>
            <Star size={size} fill="currentColor" />
          </span>
        </span>
      ))}
    </>
  );
}

export function Stars({ value, size = 18 }: { value: number; size?: number }) {
  return (
    <span className="stars" role="img" aria-label={`Your rating: ${value} of 5 stars`}>
      <StarRow value={value} size={size} />
    </span>
  );
}

/** Tap the left half of a star for a half. Tapping the current rating again removes it. */
export function StarInput({
  value,
  onRate,
  size = 32,
}: {
  value: number | undefined;
  onRate: (rating: number | null) => void;
  size?: number;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const ratingAt = (e: React.MouseEvent<HTMLDivElement>): number => {
    const box = e.currentTarget.getBoundingClientRect();
    return Math.min(5, Math.max(0.5, Math.ceil(((e.clientX - box.left) / box.width) * 10) / 2));
  };
  const step = (by: number) => {
    const next = Math.min(5, Math.max(0, (value ?? 0) + by));
    onRate(next || null);
  };
  return (
    <div
      className="stars star-input"
      role="slider"
      tabIndex={0}
      aria-label="Your rating"
      aria-valuemin={0}
      aria-valuemax={5}
      aria-valuenow={value ?? 0}
      aria-valuetext={value ? `${value} of 5 stars` : 'Not rated'}
      onPointerMove={(e) => e.pointerType === 'mouse' && setHovered(ratingAt(e))}
      onPointerLeave={() => setHovered(null)}
      onClick={(e) => {
        const rating = ratingAt(e);
        setHovered(null);
        onRate(rating === value ? null : rating);
      }}
      onKeyDown={(e) => {
        const by = { ArrowRight: 0.5, ArrowUp: 0.5, ArrowLeft: -0.5, ArrowDown: -0.5 }[e.key];
        if (!by) return;
        e.preventDefault();
        step(by);
      }}
    >
      <StarRow value={hovered ?? value ?? 0} size={size} />
    </div>
  );
}
