import { sentencesHtml } from './render';
import { tokenizeDisplay } from './wordMap';

/** Where each word of a passage starts and ends in its text on the page, which is in `run`. */
export function wordEnds(run: HTMLElement, text: string): { start: number; end: number }[] {
  if (run.matches('.pl-run')) {
    // On a PDF's page there is one space between two words and no other
    let at = 0;
    return (run.textContent ?? '').split(' ').map((word) => {
      const start = at;
      at += word.length + 1;
      return { start, end: at - 1 };
    });
  }
  const box = document.createElement('div');
  box.innerHTML = sentencesHtml(tokenizeDisplay(text), true);
  let at = 0;
  return [...box.querySelectorAll('[data-w]')].map((word) => {
    const start = at;
    const end = start + (word.textContent ?? '').length;
    at = end + 1;
    return { start, end };
  });
}

/** Words `from` up to and including `to` of a passage, whose text on the page is in `run`. */
export function rangeOfWords(run: HTMLElement, text: string, from: number, to: number): Range | null {
  const words = wordEnds(run, text);
  const [first, last] = [words[from], words[Math.min(to, words.length - 1)]];
  if (!first || !last) return null;
  const range = document.createRange();
  const walker = document.createTreeWalker(run, NodeFilter.SHOW_TEXT);
  let before = 0;
  let hasStart = false;
  while (walker.nextNode()) {
    const { length } = walker.currentNode as Text;
    if (!hasStart && before + length > first.start) {
      range.setStart(walker.currentNode, first.start - before);
      hasStart = true;
    }
    if (hasStart && before + length >= last.end) {
      range.setEnd(walker.currentNode, last.end - before);
      return range;
    }
    before += length;
  }
  return null;
}
