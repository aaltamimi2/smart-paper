// Selected text with formulas is copied with their TeX between dollar signs. Browsers would copy every
// letter of a formula on a line of its own, twice.

const BLOCKS = 'p, li, h1, h2, h3, h4, blockquote, tr';

/** From a PDF's page, whose words are in boxes that browsers would put on a line each */
function copySheet(copied: DocumentFragment, event: ClipboardEvent): void {
  for (const formula of copied.querySelectorAll<HTMLElement>('[data-tex]')) formula.textContent = `${formula.dataset.tex} `;
  for (const unseen of copied.querySelectorAll('.pl-lost:not(.is-read), .pl-term, .rd-notes')) unseen.remove();
  const blocks = [...copied.querySelectorAll('[data-block]')].map((b) => b.textContent ?? '');
  const text = (blocks.length ? blocks : [copied.textContent ?? '']).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
  event.clipboardData!.setData('text/plain', text.join('\n'));
  event.preventDefault();
}

const formulaOf = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest('.katex');

function onCopy(event: ClipboardEvent): void {
  const selection = window.getSelection();
  if (!selection?.rangeCount || selection.isCollapsed || !event.clipboardData) return;
  if ((event.target as Element | null)?.closest?.('input, textarea')) return;
  const range = selection.getRangeAt(0).cloneRange();
  // Half a formula has no TeX, so it goes along whole
  const [first, last] = [formulaOf(range.startContainer), formulaOf(range.endContainer)];
  if (first) range.setStartBefore(first);
  if (last) range.setEndAfter(last);
  const copied = range.cloneContents();
  if (copied.querySelector('.pl-b, .pl-box, .pl-run')) return copySheet(copied, event);
  const formulas = copied.querySelectorAll('.katex');
  if (!formulas.length) return;
  for (const formula of formulas) {
    const tex = formula.querySelector('annotation')?.textContent;
    if (!tex) continue;
    // Punctuation beside a formula is drawn inside it
    const marks = [...formula.querySelectorAll('.rd-glued')].map((m) => m.textContent ?? '');
    const before = marks.filter((m) => /^[([“‘]/.test(m)).join('');
    const after = marks.filter((m) => !/^[([“‘]/.test(m)).join('');
    const sign = formula.parentElement?.closest('.katex-display') ? '$$' : '$';
    formula.replaceWith(`${before}${sign}${tex}${sign}${after}`);
  }
  for (const block of copied.querySelectorAll(BLOCKS)) block.append('\n');
  event.clipboardData.setData('text/plain', (copied.textContent ?? '').trim());
  event.preventDefault();
}

document.addEventListener('copy', onCopy);
