import { useEffect, useLayoutEffect, useMemo, type RefObject } from 'react';
import type { PaperSegment } from '../../types/paper';
import { shownText } from '../../lib/reader/notes';
import { topicKey, wordsOf, type AskedThread, type AskedTopic } from '../../lib/reader/asked';
import { linesOf } from '../../lib/reader/lines';
import { rangeOfWords } from '../../lib/reader/wordRange';
import type { ChatDoor } from '../../lib/useChatDoor';

/** Where the margin's room for a chat begins, below the floating buttons, as in margin.css */
const TOP = 72;

/** The first line of what a topic is about, as it stands on the page now */
function lineOf(page: HTMLElement, segments: PaperSegment[], topic: AskedTopic, words: AskedThread['words']): DOMRect | undefined {
  const at = topic.segmentIndex;
  const run = page.querySelector<HTMLElement>(`.rd-run[data-segment="${at}"]`);
  const range = run && words && rangeOfWords(run, shownText(segments[at]), words.from[1], words.to[0] === at ? words.to[1] : Infinity);
  // A paragraph that isn't drawn yet has no passages
  const place = range ?? run ?? page.querySelector(`[data-segment="${at}"], [data-waits~="${at}"]`);
  return place ? (range ? [...range.getClientRects()] : linesOf(place as Element))[0] : undefined;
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

/**
 * Marks the words that the open chat is about. In the margin, also puts the chat at their height, where it stays
 * while the paper moves on.
 */
export function useMarginChat(scroller: RefObject<HTMLElement | null>, segments: PaperSegment[], chat: ChatDoor, isInMargin: boolean, activeIndex: number): void {
  const { isOpen, place, topic } = chat;
  const key = topic && topicKey(topic);

  useLayoutEffect(() => {
    const box = scroller.current;
    const page = box?.querySelector<HTMLElement>('.rd-page');
    if (!isOpen || !isInMargin || !place || !topic || !box || !page) return;
    const view = box.getBoundingClientRect();
    const inView = (line?: DOMRect) => (line && line.bottom > view.top + TOP && line.top < view.bottom ? line : undefined);
    // Of a passage that began above the page, the sentence that is being read
    const sentence = topic.text ? null : page.querySelector(`[data-segment="${topic.segmentIndex}"] .is-now`);
    const spoken = sentence ? linesOf(sentence)[0] : undefined;
    const line = inView(spoken) ?? inView(lineOf(page, segments, topic, wordsOf(topic, segments)));
    place.style.setProperty('--rd-chat-down', `${Math.round(Math.max(0, line ? line.top - view.top - 14 - TOP : 0))}px`);
    // Only a new topic moves it, not the page that scrolls under it
  }, [isInMargin, isOpen, key, place]);

  // A tablet's keyboard lies over the page, and the browser may move the page up under it
  useEffect(() => {
    const view = window.visualViewport;
    const box = scroller.current;
    if (!isOpen || !isInMargin || !place || !view || !box) return;
    const fit = () => {
      const isPinched = view.scale > 1.01;
      const covered = box.getBoundingClientRect().bottom - view.offsetTop - view.height;
      place.style.setProperty('--rd-chat-shift', `${isPinched ? 0 : Math.round(view.offsetTop)}px`);
      place.style.setProperty('--rd-chat-covered', `${isPinched ? 0 : Math.max(0, Math.round(covered))}px`);
    };
    fit();
    view.addEventListener('resize', fit);
    view.addEventListener('scroll', fit);
    return () => {
      view.removeEventListener('resize', fit);
      view.removeEventListener('scroll', fit);
    };
  }, [isInMargin, isOpen, place, scroller]);

  // The words it is about are marked without a change to the page. The voice's own marks rewrite the passage it enters.
  const isHere = topic?.segmentIndex === activeIndex;
  useEffect(() => {
    const marks = CSS.highlights as HighlightRegistry | undefined;
    const page = scroller.current?.querySelector<HTMLElement>('.rd-page');
    const words = topic && wordsOf(topic, segments);
    if (!marks || !isOpen || !place || !page || !topic || !words) return;
    const runs = Array.from({ length: words.to[0] - words.from[0] + 1 }, (_, i) => words.from[0] + i);
    const ranges = runs.flatMap((at) => {
      const run = page.querySelector<HTMLElement>(`.rd-run[data-segment="${at}"]`);
      const [from, to] = [at === words.from[0] ? words.from[1] : 0, at === words.to[0] ? words.to[1] : Infinity];
      return (run && rangeOfWords(run, shownText(segments[at]), from, to)) ?? [];
    });
    marks.set('rd-asked', new Highlight(...ranges));
    return () => void marks.delete('rd-asked');
  }, [isHere, isOpen, key, place, segments]);
}

/** Room that the play bar's edge needs below the chat */
const BELOW = 10;

/** Keeps a chat that stands in the text in sight when it opens and as it grows, until the reader scrolls on. */
export function useChatInSight(scroller: RefObject<HTMLElement | null>, { isOpen, place, topic }: ChatDoor, isInText: boolean): void {
  const key = topic && topicKey(topic);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!isOpen || !isInText || !place || !box) return;
    let questions = -1;
    let isDeep = false;
    let isLeft = false;
    const show = () => {
      const card = place.firstElementChild;
      if (!card) return;
      const all = card.querySelectorAll('.exchange');
      // Asking again brings a reader who scrolled off back to the answer
      if (all.length > questions) isLeft = false;
      questions = all.length;
      // So does the choice to search the literature, which puts more above the field
      const start = card.querySelector('.rs-start, .rs-earlier');
      if (start && !isDeep) isLeft = false;
      isDeep = Boolean(start);
      if (isLeft) return;
      const view = box.getBoundingClientRect();
      const seen = window.visualViewport;
      // The chat's own line with its close button stays above what is said
      const top = view.top + TOP + (card.querySelector('header')?.clientHeight ?? 0);
      const bottom = Math.min(view.bottom, seen ? seen.offsetTop + seen.height : Infinity) - BELOW;
      // The latest question with its answer, down to where the next one is written
      const from = (start ?? [...all].at(-1) ?? card).getBoundingClientRect().top;
      const to = card.getBoundingClientRect().bottom;
      const isTall = to - from > bottom - top;
      // Before the first question of a search, the field matters more than the ideas above it
      const by = isTall && start ? to - bottom : from < top || isTall ? from - top : Math.max(0, to - bottom);
      if (Math.abs(by) > 1) box.scrollTo({ top: box.scrollTop + by, behavior: 'auto' });
    };
    const leave = () => (isLeft = true);
    show();
    const resized = new ResizeObserver(show);
    resized.observe(place);
    // The play bar grows when it has something to say. The field stays above it, also for a reader who scrolled.
    let end = box.getBoundingClientRect().bottom;
    const shortened = new ResizeObserver(() => {
      const [before, field] = [end, place.querySelector('.pb-compose')?.getBoundingClientRect().bottom];
      end = box.getBoundingClientRect().bottom;
      if (field && end < before && field <= before && field > end - BELOW) box.scrollTop += field - end + BELOW;
    });
    shortened.observe(box);
    window.visualViewport?.addEventListener('resize', show);
    box.addEventListener('wheel', leave, { passive: true });
    box.addEventListener('touchmove', leave, { passive: true });
    return () => {
      resized.disconnect();
      shortened.disconnect();
      window.visualViewport?.removeEventListener('resize', show);
      box.removeEventListener('wheel', leave);
      box.removeEventListener('touchmove', leave);
    };
  }, [isInText, isOpen, key, place, scroller]);
}
