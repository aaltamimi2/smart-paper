import { ArrowDown, ArrowUp } from 'lucide-react';

export function ReturnButton({ away, onClick, className = 'rd-return' }: { away: 'above' | 'below'; onClick: () => void; className?: string }) {
  return (
    <button type="button" className={className} onClick={onClick}>
      {away === 'below' ? <ArrowDown size={15} /> : <ArrowUp size={15} />}
      Back to the voice
    </button>
  );
}
