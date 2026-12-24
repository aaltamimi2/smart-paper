import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { Prose } from '../Prose';
import type { NoteNews } from '../../lib/annotate/useAnnotations';

const STAYS_MS = 8000;

/** Whether the reader can see the note on the page, between the buttons above and the play bar below */
export function isInSight(id: string): boolean {
  const note = document.querySelector(`[data-note-id="${CSS.escape(id)}"]`)?.getBoundingClientRect();
  if (!note?.height) return false;
  const bar = parseFloat(document.documentElement.style.getPropertyValue('--player-height')) || 0;
  return note.top > 0 && note.top + Math.min(note.height, 40) < window.innerHeight - bar;
}

/**
 * Says for some seconds what became of a note: the words of a spoken one that landed out of sight, or that
 * one was deleted, with a way back.
 */
export function NoteStrip({ news, onShow, onClose }: { news: NoteNews; onShow: () => void; onClose: () => void }) {
  const { id, title, text, undo } = news;
  const [isShown, setShown] = useState(Boolean(undo));

  useEffect(() => {
    if (undo) return setShown(true);
    // The page has put the note in its place by then
    const frame = requestAnimationFrame(() => (isInSight(id) ? onClose() : setShown(true)));
    return () => cancelAnimationFrame(frame);
  }, [id, onClose, text, undo]);

  // Time counts only while someone can see it
  useEffect(() => {
    let left = STAYS_MS;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      left -= 500;
      if (left <= 0) onClose();
    }, 500);
    return () => window.clearInterval(timer);
  }, [news, onClose]);

  if (!isShown) return null;
  const words = (
    <>
      <strong>{title}</strong>
      <Prose text={text} />
    </>
  );
  return (
    <div className="rd-notice is-news" role="status">
      {undo ? (
        <>
          <span className="rd-news-words">{words}</span>
          <button type="button" className="rd-news-undo" onClick={undo}>
            Undo
          </button>
        </>
      ) : (
        <button type="button" className="rd-news-words" onClick={onShow} aria-label={`${title}. ${text} Show it on the page`}>
          {words}
        </button>
      )}
      <button type="button" onClick={onClose} aria-label="Dismiss">
        <X size={16} />
      </button>
    </div>
  );
}
