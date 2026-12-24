import { Phone, PhoneOff } from 'lucide-react';
import { useCall } from './CallContext';
import './call.css';

/** Starts a call with the AI about the open paper, or hangs up. */
export function CallButton({ className = '' }: { className?: string }) {
  const { active, toggle } = useCall();
  return (
    <button
      type="button"
      className={`${className} call-button`}
      onClick={toggle}
      aria-pressed={active}
      aria-label={active ? 'Hang up' : 'Call the AI'}
      title={active ? 'Hang up' : 'Talk with the AI while the paper is read'}
    >
      {active ? <PhoneOff size={19} /> : <Phone size={19} />}
    </button>
  );
}
