// Opening a paper is quick, however long it is and however many equations it has.

import assert from 'node:assert/strict';
import { browserTest, browserTests } from './support/app.js';
import { longPaper } from './support/paper.js';
import { Screen } from './support/screen.js';

const EQUATIONS = 40;
/** Too wide for a phone, so that it is made smaller */
const WIDE = String.raw`\mathcal{L}(\theta) = \sum_{i=1}^{N} \left( x_i - \mu_i \right)^2 + \lambda \sum_{j=1}^{M} w_j^2 + \gamma \log p(z) + \beta \int_0^1 f(t) \, dt`;

/** Every fifth equation is short enough to keep its size */
function paperOfEquations(id) {
  const paper = longPaper(id);
  const equation = (i) => ({ ...paper.segments[5], id: `eq_${i}`, latex: i % 5 ? WIDE : 'E = mc^2' });
  const segments = [...paper.segments.slice(0, 5), ...Array.from({ length: EQUATIONS }, (_, i) => equation(i)), ...paper.segments.slice(6)];
  return { ...paper, segments: segments.map((s, index) => ({ ...s, index })) };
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
        if (!box || !sentences()) return requestAnimationFrame(look);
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
    const page = await device.visit();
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

    const page = await device.visit();
    const devtools = await device.context.newCDPSession(page);
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    await page.evaluate((id) => (location.hash = `#/paper/${id}/read`), id);
    await page.waitForSelector('.rd-sentence');
    const screen = new Screen(page, device);
    const assertPlace = async (when) => {
      const now = await screen.pageTop();
      assert(now.block === place.block && Math.abs(now.part - place.part) < 0.06, `${when}: the page was at ${JSON.stringify(place)} and is at ${JSON.stringify(now)}`);
    };
    const waits = () => page.locator('[data-waits]').count();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve))));
    await assertPlace('at once');
    assert((await waits()) > 0, 'the whole paper was drawn at once');
    for (const size of [{ width: 844, height: 390 }, { width: 390, height: 664 }]) {
      await page.setViewportSize(size);
      await screen.wait(400);
      await assertPlace(`turned to ${size.width} pixels, with ${await waits()} blocks to come`);
    }
    await screen.ready();
    await assertPlace('with the whole paper there');
  });
});
