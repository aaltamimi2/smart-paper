import { useCallback, useEffect, useMemo, useState } from 'react';

/** Words of the paper that a question is about */
export interface AskedQuote {
  text: string;
  /** The passage they stand in */
  segmentIndex: number;
}

/** Whether the chat of the open paper is open, for the play bar that holds it and for the page beside it. */
export interface ChatDoor {
  isOpen: boolean;
  quote: AskedQuote | null;
  /** With a quote, the next question is about it */
  open: (quote?: AskedQuote) => void;
  close: () => void;
  dropQuote: () => void;
}

/** `paperId` is the paper on the screen. When there is none, the chat closes. */
export function useChatDoor(paperId: string | undefined): ChatDoor {
  const [isOpen, setOpen] = useState(false);
  const [quote, setQuote] = useState<AskedQuote | null>(null);
  useEffect(() => {
    setQuote(null);
    if (!paperId) setOpen(false);
  }, [paperId]);
  const open = useCallback((about?: AskedQuote) => {
    setOpen(true);
    if (about) setQuote(about);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const dropQuote = useCallback(() => setQuote(null), []);
  return useMemo(() => ({ isOpen, quote, open, close, dropQuote }), [close, dropQuote, isOpen, open, quote]);
}
