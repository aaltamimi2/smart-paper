import { useEffect, useLayoutEffect, useMemo, type RefObject } from 'react';
import type { PaperSegment } from '../../types/paper';
import { shownText } from '../../lib/reader/notes';
import { topicKey, wordsOf, type AskedThread, type AskedTopic } from '../../lib/reader/asked';
import { rangeOfWords } from '../../lib/reader/wordRange';
import type { ChatDoor } from '../../lib/useChatDoor';

/** Where the margin's room for a chat begins, below the floating buttons, as in margin.css */
const TOP = 72;

/** The first line of what a topic is about, as it stands on the page now */
function lineOf(page: HTMLElement, segments: PaperSegment[], topic: AskedTopic, words: AskedThread['words']): DOMRect | undefined {
  const at = topic.segmentIndex;
  const run = page.querySelector<HTMLElement>(`.rd-run[data-segment="${at}"]`);
  const range = run && words && rangeOfWords(run, shownText(segments[at]), words.from[1], words.to[0] === at ? words.to[1] : Infinity);
  const place = range ?? run ?? page.querySelector(`[data-segment="${at}"]`);
  return place?.getClientRects()[0] ?? undefined;
}

/** Where the cards with questions belong on the page, for the layout of the margin. */
export function useAskedLines(threads: AskedThread[], segments: PaperSegment[]): (page: HTMLElement, id: string) => DOMRect | undefined {
  return useMemo(() => {
    const byId = new Map(threads.map((t) => [t.id, t]));
    return (page, id) => {
      const thread = byId.get(id);
      return thread && lineOf(page, segments, thread.topic, thread.words);
    };
  }, [segments, threads]);
}

/** Puts the open chat in the margin at the height of the words it is about. It stays there while the paper moves on. */
export function useMarginChat(scroller: RefObject<HTMLElement | null>, segments: PaperSegment[], chat: ChatDoor, activeIndex: number): void {
  const { isOpen, margin, topic } = chat;
  const key = topic && topicKey(topic);

  useLayoutEffect(() => {
    const box = scroller.current;
    const page = box?.querySelector<HTMLElement>('.rd-page');
    if (!isOpen || !margin || !topic || !box || !page) return;
    const view = box.getBoundingClientRect();
    const inView = (line?: DOMRect) => (line && line.bottom > view.top + TOP && line.top < view.bottom ? line : undefined);
    // Of a passage that began above the page, the sentence that is being read
    const spoken = topic.text ? undefined : page.querySelector(`[data-segment="${topic.segmentIndex}"] .is-now`)?.getClientRects()[0];
    const line = inView(spoken) ?? inView(lineOf(page, segments, topic, wordsOf(topic, segments)));
    margin.style.setProperty('--rd-chat-down', `${Math.round(Math.max(0, line ? line.top - view.top - 14 - TOP : 0))}px`);
    // Only a new topic moves it, not the page that scrolls under it
  }, [isOpen, key, margin]);

  // A tablet's keyboard lies over the page, and the browser may move the page up under it
  useEffect(() => {
    const view = window.visualViewport;
    const box = scroller.current;
    if (!isOpen || !margin || !view || !box) return;
    const place = () => {
      const isPinched = view.scale > 1.01;
      const covered = box.getBoundingClientRect().bottom - view.offsetTop - view.height;
      margin.style.setProperty('--rd-chat-shift', `${isPinched ? 0 : Math.round(view.offsetTop)}px`);
      margin.style.setProperty('--rd-chat-covered', `${isPinched ? 0 : Math.max(0, Math.round(covered))}px`);
    };
    place();
    view.addEventListener('resize', place);
    view.addEventListener('scroll', place);
    return () => {
      view.removeEventListener('resize', place);
      view.removeEventListener('scroll', place);
    };
  }, [isOpen, margin, scroller]);

  // The words it is about are marked without a change to the page. The voice's own marks rewrite the passage it enters.
  const isHere = topic?.segmentIndex === activeIndex;
  useEffect(() => {
    const marks = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const page = scroller.current?.querySelector<HTMLElement>('.rd-page');
    const words = topic && wordsOf(topic, segments);
    if (!marks || !isOpen || !margin || !page || !topic || !words) return;
    const runs = Array.from({ length: words.to[0] - words.from[0] + 1 }, (_, i) => words.from[0] + i);
    const ranges = runs.flatMap((at) => {
      const run = page.querySelector<HTMLElement>(`.rd-run[data-segment="${at}"]`);
      const [from, to] = [at === words.from[0] ? words.from[1] : 0, at === words.to[0] ? words.to[1] : Infinity];
      return (run && rangeOfWords(run, shownText(segments[at]), from, to)) ?? [];
    });
    marks.set('rd-asked', new Highlight(...ranges));
    return () => void marks.delete('rd-asked');
  }, [isHere, isOpen, key, margin, segments]);
}
