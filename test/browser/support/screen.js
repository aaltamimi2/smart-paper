// An open paper, as a test sees and touches it.

import assert from 'node:assert/strict';
import { longPaper } from './paper.js';

const PLAY = '#play-pause-btn';
const PASSAGES = longPaper('').segments.map((s) => s.spokenText.trim().split(/\s+/));

/** The sizes of window that the player has to fit */
export const SCREENS = {
  'a phone': {},
  'a small phone': { context: { viewport: { width: 320, height: 568 } } },
  'a phone held sideways': { context: { viewport: { width: 750, height: 340 } } },
  'a tablet': { context: { viewport: { width: 820, height: 1100 } } },
  'a computer': { desktop: true, context: { viewport: { width: 1440, height: 900 } } },
};

/** Whether something is on the screen as a whole, with nothing over it */
export const isInSight = (locator) =>
  locator.evaluate((el) => {
    const { top, bottom, left, right } = el.getBoundingClientRect();
    const middle = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
    return top >= 0 && bottom <= innerHeight && el.contains(middle);
  });

/** Numbers the words of the long paper from its beginning */
export function wordNumber({ passage, word }) {
  return PASSAGES.slice(0, passage).reduce((sum, words) => sum + words.length, 0) + Math.max(0, word);
}

/** Where a text the voice was given stands in the paper. Short ones stand in several places, so the nearest one counts. */
function findText(text, near) {
  const words = text.split(' ');
  const places = PASSAGES.flatMap((passage, p) =>
    passage.flatMap((_, w) => (words.every((word, i) => word === passage[w + i]) ? [wordNumber({ passage: p, word: w })] : []))
  );
  assert(places.length > 0, `The voice said something that is not in the paper: ${text}`);
  return places.reduce((best, place) => (Math.abs(place - near) < Math.abs(best - near) ? place : best));
}

export class Screen {
  constructor(page, device) {
    this.page = page;
    this.device = device;
  }

  async ready() {
    await this.page.waitForSelector(PLAY);
    await this.page.waitForFunction(() => document.querySelector('.rd-run, .vd [data-segment]'));
    // A paper is drawn in steps, and tests reach for any part of it
    await this.page.waitForFunction(() => !document.querySelector('[data-waits]'));
    await this.wait(400);
  }

  wait(ms) {
    return this.page.waitForTimeout(ms);
  }

  async reload() {
    await this.page.reload();
    await this.ready();
  }

  close() {
    return this.page.close();
  }

  /** The highlighted passage and the word marked in it (-1 where a passage has no marked word), and whether they can be seen */
  spot() {
    return this.page.evaluate(() => {
      const word = document.querySelector('.is-word');
      const lit = word ?? document.querySelector('.rd-run .is-now, .rd-equation.is-active, .pl-equation.is-active');
      const passage = lit?.closest('[data-segment]');
      const view = document.querySelector('.rd-scroll, .vd-scroll').getBoundingClientRect();
      // On a PDF's page the words have boxes of their own
      const box = (lit?.querySelector('.pl-b') ?? lit)?.getBoundingClientRect();
      return {
        passage: passage ? Number(passage.dataset.segment) : -1,
        word: word ? Number(word.dataset.w) : -1,
        isVisible: Boolean(box) && box.top >= view.top && box.bottom <= innerHeight,
      };
    });
  }

  async assertSpot(expected, message) {
    const { passage, word } = await this.spot();
    assert.deepEqual({ passage, word }, { passage: expected.passage, word: expected.word }, message);
  }

  /** The page may still be on its way, but not for long */
  async assertVisible(message) {
    const end = Date.now() + 3000;
    for (;;) {
      const spot = await this.spot();
      // Equations have no word to look for, but something has to be marked
      if (spot.isVisible || (spot.word < 0 && spot.passage >= 0)) return;
      assert(Date.now() < end, message);
      await this.wait(100);
    }
  }

  async isPlaying() {
    return (await this.page.getAttribute(PLAY, 'aria-label')) === 'Pause';
  }

  async play() {
    assert(!(await this.isPlaying()), 'It is playing already');
    await this.page.click(PLAY);
  }

  async pause() {
    assert(await this.isPlaying(), 'It is not playing');
    await this.page.click(PLAY);
  }

  /** Listens for a moment from the start of a passage, and answers where it was paused */
  async listenFrom(passage, ms = 1500, which = 'first') {
    await this.tapSentence(passage, which);
    await this.wait(ms);
    await this.pause();
    return this.spot();
  }

  waitUntilStopped(timeout = 15_000) {
    return this.page.waitForFunction((play) => document.querySelector(play)?.getAttribute('aria-label') === 'Play', PLAY, { timeout });
  }

  /** Plays from the start of a sentence, the first of its passage unless told otherwise. Answers how many words were said before. */
  tapSentence(passage, which = 'first') {
    return this.page.evaluate(
      ([passage, which]) => {
        const sentences = [...document.querySelectorAll(`.rd-run[data-segment="${passage}"] .rd-sentence`)];
        const sentence = sentences.at(which === 'last' ? -1 : 0);
        sentence.scrollIntoView();
        const said = window.testSaid.length;
        sentence.click();
        return said;
      },
      [passage, which]
    );
  }

  /** A computer opens a paper with its contents beside it */
  async closePanel() {
    const close = this.button('Close panel');
    if (await close.count()) await close.click();
  }

  /** Clicks on the timeline, at a share of the way along it */
  async clickTimeline(part) {
    const line = await this.page.locator('.timeline-track:visible').boundingBox();
    await this.page.mouse.click(line.x + line.width * part, line.y + line.height / 2);
    await this.wait(300);
  }

  /** One small step faster. The choice stays open. */
  async changeSpeed() {
    if (!(await this.page.locator('.speed').count())) await this.page.click('.transport-speed');
    await this.button('Faster').click();
  }

  refuseMicrophone() {
    return this.page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('', 'NotAllowedError');
      };
    });
  }

  /** What a call says about itself, or nothing without one */
  async callWords() {
    return (await this.page.locator('.call-words').first().textContent({ timeout: 1000 }).catch(() => '')) ?? '';
  }

  /** Talks into the microphone, once it is open */
  async talk(ms = 1300) {
    await this.page.waitForFunction(() => window.testMicrophones.length > 0);
    await this.wait(400);
    await this.page.evaluate((ms) => window.testTalk(ms), ms);
  }

  /** Selects letters of a passage, as with a mouse */
  async select(passage, from, to) {
    await this.page.evaluate(
      ([passage, from, to]) => {
        const run = document.querySelector(`.rd-run[data-segment="${passage}"]`);
        run.scrollIntoView({ block: 'center' });
        const walker = document.createTreeWalker(run, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        let before = 0;
        let hasStart = false;
        while (walker.nextNode()) {
          const { length } = walker.currentNode;
          if (!hasStart && before + length > from) {
            range.setStart(walker.currentNode, from - before);
            hasStart = true;
          }
          if (before + length >= to) {
            range.setEnd(walker.currentNode, to - before);
            break;
          }
          before += length;
        }
        getSelection().removeAllRanges();
        getSelection().addRange(range);
      },
      [passage, from, to]
    );
    await this.page.waitForSelector('.rd-select');
    await this.wait(200);
  }

  button(name) {
    return this.page.getByRole('button', { name, exact: true });
  }

  /** The button that brings the page back to the voice */
  get backToVoice() {
    return this.page.locator('.rd-return');
  }

  async show(view) {
    // The buttons fade while a video plays
    await this.page.mouse.move(200, 300);
    await this.page.mouse.move(210, 310);
    await this.page.getByRole('button', { name: view, exact: true }).click();
    await this.page.waitForSelector(view === 'Watch' ? '.vd-scroll' : '.rd-scroll');
    await this.wait(900);
  }

  /** Scrolls as a finger would, to a part of the page from 0 to 1 */
  async scrollTo(part) {
    await this.page.evaluate((part) => {
      const box = document.querySelector('.rd-scroll, .vd-scroll');
      box.dispatchEvent(new Event('touchmove'));
      box.scrollTop = box.scrollHeight * part;
    }, part);
    await this.wait(400);
  }

  /** What stands at the top of the page: a block, and how far into it the top is, from 0 to 1 */
  pageTop() {
    return this.page.evaluate(() => {
      const box = document.querySelector('.rd-scroll, .vd-scroll');
      const line = box.getBoundingClientRect().top + 64;
      const block = [...document.querySelectorAll('[data-block]')].filter((b) => b.getBoundingClientRect().top <= line).at(-1);
      const { top, height } = block.getBoundingClientRect();
      return { block: block.dataset.block, part: (line - top) / height, isAtEnd: box.scrollTop + box.clientHeight >= box.scrollHeight - 2 };
    });
  }

  /** Puts the app in the background, or brings it back */
  hide(hidden) {
    return this.page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
      Object.defineProperty(document, 'visibilityState', { value: hidden ? 'hidden' : 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  }

  wordsSaid() {
    return this.page.evaluate(() => window.testSaid.length);
  }

  /** The numbers of the words the device's voice said, leaving out the first `skip`. `near` is about where it began. */
  async said(near, skip = 0) {
    const list = await this.page.evaluate((skip) => window.testSaid.slice(skip), skip);
    let text = null;
    let start = 0;
    let last = wordNumber(near);
    return list.map((entry) => {
      if (entry.text !== text || entry.word === 0) {
        text = entry.text;
        start = findText(text, last);
      }
      last = start + entry.word;
      return last;
    });
  }

  /** Does something that starts the voice, and answers the number of the first word it says */
  async firstWordAfter(act, near) {
    const before = await this.wordsSaid();
    // A voice that is reading can say another word before the tap
    const skip = (await act()) ?? before;
    await this.page.waitForFunction((skip) => window.testSaid.length > skip, skip);
    return (await this.said(near, skip))[0];
  }

  /** Waits until a recording is `seconds` in. The silence that holds its place until it is there is a loop. */
  recordingPlays(seconds = 0.3) {
    const isOn = (seconds) => window.testAudio && !window.testAudio.loop && !window.testAudio.paused && window.testAudio.currentTime > seconds;
    return this.page.waitForFunction(isOn, seconds, { timeout: 20_000 });
  }

  /** The recorded voice */
  sound() {
    return this.page.evaluate(() => {
      const { currentTime: time, src: file } = window.testAudio ?? {};
      return { time, file, voice: document.querySelector('.transport-voice')?.textContent };
    });
  }
}
