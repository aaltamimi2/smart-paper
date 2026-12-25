import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AskedTopic } from './reader/asked';

/** Words of the paper that a question is about */
export interface AskedQuote extends AskedTopic {
  text: string;
}

/** Whether the chat of the open paper is open, for the play bar that holds it and for the page beside it. */
export interface ChatDoor {
  isOpen: boolean;
  /** Words the next question is about */
  quote: AskedQuote | null;
  /** What the open chat is about, where it stands on the page beside that place */
  topic: AskedTopic | null;
  /** Whether the page holds the chat, in its margin or under the paragraph. Otherwise the play bar does. */
  isOnPage: boolean;
  /** Where on the page the chat goes, once that is there */
  place: HTMLElement | null;
  setPlace: (isOnPage: boolean, place: HTMLElement | null) => void;
  /** With a quote, the next question is about it */
  open: (quote?: AskedQuote) => void;
  /** Opens what was asked about a place, to read it or to ask more */
  openAt: (topic: AskedTopic) => void;
  close: () => void;
  dropQuote: () => void;
}

/**
 * `paperId` is the paper on the screen. When there is none, the chat closes. It opens again where it was when the
 * reader comes back from an `isAside` screen, one that the chat leads to.
 */
export function useChatDoor(paperId: string | undefined, isAside: boolean): ChatDoor {
  const [isOpen, setOpen] = useState(false);
  const [quote, setQuote] = useState<AskedQuote | null>(null);
  const [topic, setTopic] = useState<AskedTopic | null>(null);
  const [{ isOnPage, place }, putPlace] = useState<Pick<ChatDoor, 'isOnPage' | 'place'>>({ isOnPage: false, place: null });
  const setPlace = useCallback((isOnPage: boolean, place: HTMLElement | null) => putPlace({ isOnPage, place }), []);
  const shown = useRef<{ paperId: string; topic: AskedTopic | null } | null>(null);
  const left = useRef<typeof shown.current>(null);
  useEffect(() => {
    const back = paperId && left.current?.paperId === paperId ? left.current : null;
    left.current = !paperId && isAside ? shown.current : null;
    setQuote(null);
    setTopic(back?.topic ?? null);
    if (back) setOpen(true);
    else if (!paperId) setOpen(false);
  }, [isAside, paperId]);
  useEffect(() => {
    shown.current = paperId && isOpen ? { paperId, topic } : null;
  }, [isOpen, paperId, topic]);
  const open = useCallback((about?: AskedQuote) => {
    setOpen(true);
    setTopic(about ?? null);
    if (about) setQuote(about);
  }, []);
  const openAt = useCallback((about: AskedTopic) => {
    setOpen(true);
    setTopic(about);
    setQuote(null);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const dropQuote = useCallback(() => setQuote(null), []);
  return useMemo(
    () => ({ isOpen, quote, topic, isOnPage, place, setPlace, open, openAt, close, dropQuote }),
    [close, dropQuote, isOnPage, isOpen, open, openAt, place, quote, setPlace, topic]
  );
}
