import { Phone } from 'lucide-react';
import { useCall } from './CallContext';

/** Starts a call with the AI about the open paper, or hangs up. */
export function CallButton() {
  const { active, toggle } = useCall();
  return (
    <button
      type="button"
      className="pb-tool call-button"
      onClick={toggle}
      aria-pressed={active}
      aria-label={active ? 'Hang up' : 'Call the AI'}
      title={active ? 'Hang up' : 'Talk with the AI while the paper is read'}
    >
      <Phone size={19} />
    </button>
  );
}
