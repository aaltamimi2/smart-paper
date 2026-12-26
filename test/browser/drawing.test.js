// Opening a paper is quick, however long it is and however many equations it has.

import assert from 'node:assert/strict';
import { browserTest, browserTests } from './support/app.js';
import { LAST, longPaper } from './support/paper.js';
import { Screen } from './support/screen.js';

const EQUATIONS = 40;
/** Too wide for a phone, so that it is made smaller */
const WIDE = String.raw`\mathcal{L}(\theta) = \sum_{i=1}^{N} \left( x_i - \mu_i \right)^2 + \lambda \sum_{j=1}^{M} w_j^2 + \gamma \log p(z) + \beta \int_0^1 f(t) \, dt`;

/** Every fifth equation is short enough to keep its size. The rest of the paper has none. */
function paperOfEquations(id, more) {
  const paper = longPaper(id, more);
  const equation = (i) => ({ ...paper.segments[5], id: `eq_${i}`, latex: i % 5 ? WIDE : 'E = mc^2' });
  const segments = [...paper.segments.slice(0, 5), ...Array.from({ length: EQUATIONS }, (_, i) => equation(i)), ...paper.segments.slice(6).filter((s) => s.type !== 'equation')];
  return { ...paper, segments: segments.map((s, index) => ({ ...s, index })) };
}

/** Runs on the page. Keeps a paper from being drawn on until `testLetGo` is called. */
function holdSteps() {
  const later = window.setTimeout.bind(window);
  // The steps are short timers
  let kept = [];
  window.setTimeout = (run, ms = 0, ...rest) => later(() => (kept && ms <= 150 ? kept.push(run) : run(...rest)), ms);
  window.testLetGo = () => {
    const all = kept;
    kept = null;
    all?.forEach((run) => run());
  };
}

/** Opens a paper for the second time, so that its letters are there at once. Lines would move when they come. */
async function openAgain(device, id, prepare) {
  const { page } = await device.open(id);
  await page.evaluate(() => (location.hash = '#/'));
  await page.waitForFunction(() => !document.querySelector('.rd-scroll'));
  await page.evaluate(prepare);
  await page.evaluate((id) => (location.hash = `#/paper/${id}/read`), id);
  return page;
}

/** Opens a paper whose rest is not drawn until `letGo` is called */
async function openHalfDrawn(reader, passage, options) {
  const id = await reader.addPaper(longPaper, { progressSegmentIndex: passage });
  const device = await reader.device(options);
  const page = await openAgain(device, id, holdSteps);
  await page.waitForSelector('.rd-sentence');
  await page.waitForTimeout(300);
  assert((await page.locator('[data-waits]').count()) > 5, 'the whole paper was drawn at once');
  return {
    page,
    screen: new Screen(page, device),
    letGo: async () => {
      await page.evaluate(() => window.testLetGo());
      await page.waitForFunction(() => !document.querySelector('[data-waits]'));
      await page.waitForTimeout(400);
    },
  };
}

browserTests('Opening a paper', () => {
  browserTest('fits all equations to a phone without a layout of the page for each', async (reader) => {
    const device = await reader.device();
    // A size that is asked for after a change makes the browser lay the page out there and then
    await device.context.addInitScript(() => {
      window.testLayouts = 0;
      let before = '';
      const width = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollWidth');
      Object.defineProperty(Element.prototype, 'scrollWidth', {
        ...width,
        get() {
          const now = [...document.querySelectorAll('.rd-tex')].map((e) => e.style.fontSize).join();
          if (now !== before) window.testLayouts += 1;
          before = now;
          return width.get.call(this);
        },
      });
    });
    const { page } = await device.open(await reader.addPaper(paperOfEquations));
    await page.waitForFunction((n) => document.querySelectorAll('.rd-tex[style*="font-size"]').length >= n, EQUATIONS * 0.8);
    const { layouts, sizes } = await page.evaluate(() => ({ layouts: window.testLayouts, sizes: [...document.querySelectorAll('.rd-tex')].map((e) => e.style.fontSize) }));
    assert(layouts < EQUATIONS / 2, `the page was laid out ${layouts} times for ${sizes.length} equations`);
    assert(sizes.includes(''), 'a short equation was made smaller');

    // On its side the phone has room for them again
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForFunction(() => !document.querySelector('.rd-tex[style*="font-size"]'));
  });

  browserTest('draws what is seen first, and the rest without moving it', async (reader) => {
    const id = await reader.addPaper(longPaper, { progressSegmentIndex: 40 });
    const device = await reader.device();
    await device.context.addInitScript(() => {
      window.testFrames = [];
      const sentences = () => document.querySelectorAll('.rd-sentence').length;
      let before = new Map();
      const look = () => {
        const box = document.querySelector('.rd-scroll');
        if (!box || !sentences()) {
          before = new Map();
          return requestAnimationFrame(look);
        }
        const view = box.getBoundingClientRect();
        const now = new Map();
        for (const s of box.querySelectorAll('.rd-sentence')) {
          const { top, bottom } = s.getBoundingClientRect();
          if (bottom > view.top && top < view.bottom) now.set(`${s.parentElement.dataset.segment}/${s.dataset.s}`, top);
        }
        const moves = [...now].filter(([key]) => before.has(key)).map(([key, top]) => top - before.get(key));
        window.testFrames.push({ sentences: sentences(), waits: document.querySelectorAll('[data-waits]').length, isBlank: !now.size, moves });
        before = now;
        requestAnimationFrame(() => {
          // The last thing before the frame is shown
          const last = new ResizeObserver(() => (last.disconnect(), look()));
          last.observe(document.body);
        });
      };
      requestAnimationFrame(look);
    });
    // The paper's letters are there from the first time on, or lines would move when they come
    const { page } = await device.open(id);
    await page.evaluate(() => (location.hash = '#/'));
    await page.waitForFunction(() => !document.querySelector('.rd-scroll'));
    await page.evaluate(() => (window.testFrames = []));
    // Slow enough to watch
    const devtools = await device.context.newCDPSession(page);
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    await page.evaluate((id) => (location.hash = `#/paper/${id}/read`), id);
    await page.waitForSelector('.rd-sentence');
    await page.mouse.move(200, 300);
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, -200);
      await page.waitForTimeout(40);
    }
    await page.waitForFunction(() => !document.querySelector('[data-waits]'), null, { timeout: 60_000 });
    await page.waitForTimeout(600);
    const frames = await page.evaluate(() => window.testFrames);
    const all = frames.at(-1).sentences;
    assert(frames[0].sentences < all / 2, `${frames[0].sentences} of ${all} sentences were drawn before the first of them was shown`);
    assert(frames.some((f) => f.waits > 0 && f.sentences > frames[0].sentences), 'the paper was not drawn in steps');
    assert(!frames.some((f) => f.isBlank), 'the reader saw an empty page');
    // Everything in view moves together, and only down, which is where the wheel takes it
    for (const { moves } of frames.filter((f) => f.moves.length)) {
      assert(Math.max(...moves) - Math.min(...moves) < 3, `lines moved apart: ${moves}`);
      assert(!moves.some((m) => m < -2), `the text jumped back: ${moves}`);
    }
  });

  browserTest('shows the place where the page was at once, and keeps it while the rest is drawn', async (reader) => {
    const id = await reader.addPaper();
    const device = await reader.device();
    const before = await device.open(id);
    await before.scrollTo(0.6);
    await before.wait(1500);
    const place = await before.pageTop();
    await before.close();

    await device.context.addInitScript(holdSteps);
    const page = await device.visit(`paper/${id}/read`);
    await page.waitForSelector('.rd-sentence');
    const screen = new Screen(page, device);
    const assertPlace = async (when) => {
      const now = await screen.pageTop();
      assert(now.block === place.block && Math.abs(now.part - place.part) < 0.06, `${when}: the page was at ${JSON.stringify(place)} and is at ${JSON.stringify(now)}`);
    };
    const waits = () => page.locator('[data-waits]').count();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await assertPlace('at once');
    assert((await waits()) > 0, 'the whole paper was drawn at once');
    for (const size of [{ width: 844, height: 390 }, { width: 390, height: 664 }]) {
      await page.setViewportSize(size);
      await screen.wait(400);
      await assertPlace(`turned to ${size.width} pixels, with ${await waits()} blocks to come`);
    }
    await page.evaluate(() => window.testLetGo());
    await screen.ready();
    await assertPlace('with the whole paper there');
  });

  browserTest('leaves the line where a small scroll put it while the rest is drawn', async (reader) => {
    const { page, letGo } = await openHalfDrawn(reader, 40);
    const line = () => page.evaluate(() => document.querySelector('.is-now, .is-word').getBoundingClientRect().top);
    const before = await line();
    await page.mouse.move(200, 300);
    await page.mouse.wheel(0, -330);
    // The page follows the voice again, because its line is still on the screen
    await page.waitForTimeout(2000);
    const put = await line();
    assert(put > before + 300, `the line went from ${before} to ${put}`);
    await letGo();
    assert(Math.abs((await line()) - put) < 3, `the line went from ${put} to ${await line()} by itself`);
  });

  for (const [name, isInView] of [
    ['a figure that begins above the view gets its picture', true],
    ['something above changes its height right before the next step', false],
  ]) {
    browserTest(`stays where it is when ${name}`, async (reader) => {
      const { page, letGo } = await openHalfDrawn(reader, 39);
      const line = () => page.evaluate(() => document.querySelector('.is-now, .is-word').getBoundingClientRect().top);
      const before = await page.evaluate(async (isInView) => {
        const frames = async () => {
          for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
        };
        const { top } = document.querySelector('.rd-scroll').getBoundingClientRect();
        const above = [...document.querySelectorAll('[data-block]:not([data-waits])')].filter((b) => b.getBoundingClientRect().top < top);
        // The end of the last one shows
        const block = above.at(isInView ? -1 : -2);
        const before = document.querySelector('.is-now, .is-word').getBoundingClientRect().top;
        block.style.paddingBottom = '120px';
        if (!isInView) window.testLetGo();
        await frames();
        return before;
      }, isInView);
      assert(Math.abs((await line()) - before) < 3, `the line went from ${before} to ${await line()}`);
      await letGo();
      assert(Math.abs((await line()) - before) < 3, `the line went from ${before} to ${await line()} in the end`);
    });
  }

  browserTest('stays where it is in every frame while equations above it are made smaller', async (reader) => {
    const id = await reader.addPaper(paperOfEquations, { progressSegmentIndex: 60 });
    const device = await reader.device();
    await device.context.addInitScript(() => {
      // Safari tells the observers in the order in which they began to observe, Chromium in the order they were made
      const Native = window.ResizeObserver;
      window.ResizeObserver = class {
        constructor(tell) {
          this.observed = new Set();
          this.make = () => new Native((entries) => tell(entries, this));
        }
        observe(element) {
          if (!this.observed.size) this.native = this.make();
          this.observed.add(element);
          this.native.observe(element);
        }
        unobserve(element) {
          this.native?.unobserve(element);
          this.observed.delete(element);
        }
        disconnect() {
          this.native?.disconnect();
          this.observed.clear();
        }
      };
      window.testTops = [];
      const look = () => {
        // The first frame of a slow machine comes before the page has a body, which nothing can observe
        if (!document.body) return void requestAnimationFrame(look);
        const line = document.querySelector('.rd-scroll .is-now, .rd-scroll .is-word');
        if (line && document.querySelector('[data-waits]')) window.testTops.push(line.getBoundingClientRect().top);
        requestAnimationFrame(() => {
          // The last thing before the frame is shown
          const last = new Native(() => (last.disconnect(), look()));
          last.observe(document.body);
        });
      };
      requestAnimationFrame(look);
    });
    const page = await openAgain(device, id, () => (window.testTops = []));
    await page.waitForFunction((n) => document.querySelectorAll('.rd-tex[style*="font-size"]').length >= n, EQUATIONS * 0.8);
    await page.waitForFunction(() => !document.querySelector('[data-waits]'));
    // Without the first frames, in which the page goes to its place
    const tops = (await page.evaluate(() => window.testTops)).slice(3);
    assert(tops.length > 5, `only ${tops.length} frames were seen while the paper was drawn`);
    assert(Math.max(...tops) - Math.min(...tops) < 3, `the line was at ${tops.map(Math.round)}`);
  });

  browserTest('stays at the end of a paper that gets much shorter', async (reader) => {
    const { page, letGo } = await openHalfDrawn(reader, LAST);
    const line = () => page.evaluate(() => document.querySelector('.is-now, .is-word').getBoundingClientRect().top);
    const before = await line();
    // By so much that the browser scrolls back, but not so far that the line is out of view
    await page.evaluate(async () => {
      const box = document.querySelector('.rd-scroll');
      let less = box.scrollHeight - box.clientHeight - box.scrollTop + 150;
      const heights = [...document.querySelectorAll('[data-waits]')].map((block) => ({ block, height: block.offsetHeight }));
      for (const { block, height } of heights) {
        const by = Math.min(less, height);
        block.style.height = `${height - by}px`;
        less -= by;
      }
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    });
    assert(Math.abs((await line()) - before) < 3, `the line went from ${before} to ${await line()}`);
    await letGo();
    assert(Math.abs((await line()) - before) < 3, `the line went from ${before} to ${await line()} in the end`);
  });

  browserTest('shows the title at once to a reader who goes to the top before it is all drawn', async (reader) => {
    const id = await reader.addPaper(longPaper, { progressSegmentIndex: 70 });
    const device = await reader.device();
    const page = await device.visit();
    const devtools = await device.context.newCDPSession(page);
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    const { margin, top } = await page.evaluate(async (id) => {
      const frame = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
      location.hash = `#/paper/${id}/read`;
      const marginOf = () => parseFloat(document.querySelector('.rd-page')?.style.marginTop) || 0;
      while (marginOf() < 60) {
        if (document.querySelector('.rd-sentence') && !document.querySelector('[data-waits]')) break;
        await frame();
      }
      const margin = marginOf();
      const box = document.querySelector('.rd-scroll');
      box.dispatchEvent(new Event('touchmove'));
      box.scrollTop = 0;
      await frame();
      return { margin, top: document.querySelector('.rd-front').getBoundingClientRect().top - box.getBoundingClientRect().top };
    }, id);
    assert(margin >= 60, 'there was no margin above the paper to test with');
    assert(top < 120, `the title was ${top} pixels down an empty page`);
  });

  browserTest('is whole before all of it is selected or searched', async (reader) => {
    for (const key of ['a', 'f']) {
      const { page } = await openHalfDrawn(reader, 40, { desktop: true });
      await page.keyboard.press(`Control+${key}`);
      assert.equal(await page.locator('[data-waits]').count(), 0, `after Ctrl+${key}`);
    }
  });
});
