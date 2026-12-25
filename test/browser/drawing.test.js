// Opening a paper is quick, however long it is and however many equations it has.

import assert from 'node:assert/strict';
import { browserTest, browserTests } from './support/app.js';
import { longPaper } from './support/paper.js';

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
});
