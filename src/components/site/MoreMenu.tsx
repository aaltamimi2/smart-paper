import { useState } from 'react';
import { Ellipsis, type LucideIcon } from 'lucide-react';
import { useDismiss } from '../useDismiss';

export interface MoreAction {
  label: string;
  icon: LucideIcon;
  /** Where a link leads */
  href?: string;
  onClick?: () => void;
  isDanger?: boolean;
}

/** A menu that opens under the last row on the screen would be behind the tabs */
const showWhole = (list: HTMLElement | null) => list?.scrollIntoView({ block: 'nearest' });

/** What is needed now and then, behind one button. */
export function MoreMenu({ actions, label = 'More' }: { actions: MoreAction[]; label?: string }) {
  const [open, setOpen] = useState(false);
  const menu = useDismiss<HTMLDivElement>(open, () => setOpen(false));
  if (actions.length === 0) return null;
  return (
    <div className={`page-menu ${open ? 'is-open' : ''}`} ref={menu}>
      <button type="button" className="round-btn" aria-expanded={open} aria-label={label} title="More" onClick={() => setOpen(!open)}>
        <Ellipsis size={20} />
      </button>
      {open && (
        <div className="page-menu-list" ref={showWhole}>
          {actions.map(({ label, icon: Icon, href, onClick, isDanger }) => {
            const inside = (
              <>
                <Icon size={18} />
                {label}
              </>
            );
            const act = () => {
              setOpen(false);
              onClick?.();
            };
            return href ? (
              <a key={label} href={href} target="_blank" rel="noopener noreferrer" onClick={act}>
                {inside}
              </a>
            ) : (
              <button key={label} type="button" className={isDanger ? 'is-danger' : undefined} onClick={act}>
                {inside}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
