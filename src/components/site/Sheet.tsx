import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useSwipeDown } from '../contents/useSwipeDown';

/** As in site.css: here a sheet stands at the lower edge of the screen */
const PHONE = '(max-width: 760px)';

interface SheetProps {
  title: string;
  onClose: () => void;
  /** A button beside the close button */
  action?: ReactNode;
  children: ReactNode;
}

/** A sheet that rises from the bottom on phones and sits in the centre on wider screens. */
export function Sheet({ title, onClose, action, children }: SheetProps) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const swipe = useSwipeDown(ref, onClose, PHONE);

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.focus();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className="sheet"
      tabIndex={-1}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="sheet-body">
        <header className="sheet-head" {...swipe}>
          <h2>{title}</h2>
          <span className="sheet-actions">
            {action}
            <button type="button" className="round-btn" onClick={onClose} aria-label="Close">
              <X size={20} />
            </button>
          </span>
        </header>
        {children}
      </div>
    </dialog>
  );
}
