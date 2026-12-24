// The icons for listening: solid and rounded, so that they stay clear without a button drawn around them.

export function PlayIcon() {
  return (
    <svg className="pb-play-icon" viewBox="0 0 32 32" aria-hidden="true">
      <path d="M8.5 5.6v20.8L26 16z" fill="currentColor" stroke="currentColor" strokeWidth="3.2" strokeLinejoin="round" />
    </svg>
  );
}

export function PauseIcon() {
  return (
    <svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
      <rect x="6.5" y="4" width="7" height="24" rx="2.2" />
      <rect x="18.5" y="4" width="7" height="24" rx="2.2" />
    </svg>
  );
}

/** A circle with an arrow head at its top, around the number of seconds */
export function SkipIcon({ to, seconds }: { to: 'back' | 'forward'; seconds: number }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <g transform={to === 'back' ? 'matrix(-1 0 0 1 32 0)' : undefined}>
        <path d="M23.1 9.2A11 11 0 1 1 16 6.6" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
        <path d="M15.4 3.2v6.8l5.4-3.4z" fill="currentColor" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      </g>
      <text x="16" y="21.3" textAnchor="middle" fill="currentColor" fontSize="10.4" fontWeight="800">
        {seconds}
      </text>
    </svg>
  );
}

/** Two lines of a list, each with its dot */
export function ContentsIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
      <circle cx="7" cy="10" r="3.4" />
      <circle cx="7" cy="22" r="3.4" />
      <rect x="14.5" y="8.4" width="13.5" height="3.2" rx="1.6" />
      <rect x="14.5" y="20.4" width="13.5" height="3.2" rx="1.6" />
    </svg>
  );
}
