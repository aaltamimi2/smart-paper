import type { ReactNode, RefObject } from 'react';
import { ArrowUp } from 'lucide-react';
import './chat.css';

interface AskFieldProps {
  field: RefObject<HTMLTextAreaElement | null>;
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  canSend: boolean;
  sendLabel: string;
  maxLength?: number;
  disabled?: boolean;
  /** What the question is about, above the words */
  children?: ReactNode;
  /** The choice of where to look, below them */
  mode?: ReactNode;
}

/** Where a question is written, in the chat of a paper and in that of a project. It grows with the words. */
export function AskField({ field, label, placeholder, value, onChange, onSend, canSend, sendLabel, maxLength, disabled, children, mode }: AskFieldProps) {
  return (
    <form
      className="pb-compose"
      onSubmit={(e) => {
        e.preventDefault();
        onSend();
      }}
    >
      {children}
      <textarea
        ref={field}
        rows={1}
        aria-label={label}
        placeholder={placeholder}
        maxLength={maxLength}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (canSend) onSend();
        }}
      />
      <button type="submit" className="pb-send" disabled={!canSend} aria-label={sendLabel}>
        <ArrowUp size={19} strokeWidth={2.4} />
      </button>
      {mode}
    </form>
  );
}
