// What the tests of the readers share: a tree of tags without a package, and pages of a PDF made up here.

import assert from 'node:assert/strict';
import { readPageItems } from '../../src/lib/reading/pdfItems.ts';
import type { PdfGraphic, PdfPageText, PdfTextItem } from '../../src/lib/reading/pdfLines.ts';

/* A tree just large enough for the readers of HTML and XML */

class FakeNode {
  nodeType: number;
  nodeName: string;
  attributes: Record<string, string>;
  text: string;
  childNodes: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  constructor(nodeType: number, nodeName: string, attributes: Record<string, string> = {}, text = '') {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.attributes = attributes;
    this.text = text;
  }
  get tagName(): string {
    return this.nodeName;
  }
  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }
  get textContent(): string {
    return this.nodeType === 3 ? this.text : this.childNodes.map((c) => c.textContent).join('');
  }
}

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&');

/** Tags must be balanced, but for those that end in "/>" or that `isEmpty` names */
function parse(text: string, root: FakeNode, isEmpty: (name: string) => boolean = () => false): FakeNode {
  let at = root;
  for (const [piece] of text.matchAll(/<[^>]+>|[^<]+/g)) {
    if (piece.startsWith('<?')) continue;
    if (piece.startsWith('</')) {
      at = at.parentNode as FakeNode;
      continue;
    }
    const name = piece.match(/^<([\w:]+)/)?.[1];
    const attributes = Object.fromEntries([...piece.matchAll(/([\w:]+)="([^"]*)"/g)].map((m) => [m[1], decode(m[2])]));
    const node = name ? new FakeNode(1, name, attributes) : new FakeNode(3, '#text', {}, decode(piece));
    node.parentNode = at;
    at.childNodes.push(node);
    if (name && !piece.endsWith('/>') && !isEmpty(name)) at = node;
  }
  assert.equal(at, root, 'the test snippet has unbalanced tags');
  return root;
}

export const parseXml = (xml: string) => parse(xml, new FakeNode(9, '#document')) as unknown as Node;

export function parseHtml(html: string): Document {
  const upper = html.replace(/<(\/?)([a-z0-9]+)/g, (_, slash: string, name: string) => `<${slash}${name.toUpperCase()}`);
  return { documentElement: parse(upper, new FakeNode(1, 'HTML'), (name) => ['BR', 'IMG'].includes(name)) } as unknown as Document;
}

/* Pages laid out the way journals do: no text of a real paper is stored */

export const item = (str: string, x: number, y: number, size = 10, font = 'Body-Regular'): PdfTextItem => ({ str, x, y, width: str.length * size * 0.45, size, font, rotated: false });
export const page = (items: PdfTextItem[], pageNumber = 1, graphics: PdfGraphic[] = []): PdfPageText => ({ pageNumber, width: 612, height: 792, items, graphics });
/** Lines of one column, from the top down */
export const column = (text: string[], x: number, y: number, size = 10) => text.map((t, i) => item(t, x, y - i * size * 1.2, size));
export const long = 'the sample was held in water until every part of it had settled and the reading was steady again in';

/** What PDF.js finds on a page: a text, where it is, and how large and wide it is drawn */
export interface Found { str: string; x: number; y: number; size?: number; width?: number; font?: string }

/** Reads a page as PDF.js gives it. `steps` are what it draws, by the names in `ops`. */
export function readSheet(found: Found[], steps: [name: string, args: unknown][], ops: Record<string, number>, objects: Record<string, unknown> = {}) {
  const sheet = {
    pageNumber: 1,
    view: [0, 0, 612, 792],
    getViewport: () => ({ width: 612, height: 792 }),
    getTextContent: async () => ({
      items: found.map(({ str, x, y, size = 10, width = str.length * size * 0.5, font = 'Body-Regular' }) => ({ str, transform: [size, 0, 0, size, x, y], width, height: size, fontName: font, hasEOL: false })),
      styles: {},
    }),
    getOperatorList: async () => ({ fnArray: steps.map(([name]) => ops[name]), argsArray: steps.map(([, args]) => args) }),
    commonObjs: { get: (id: string) => objects[id] ?? { name: `ABCDEF+${id}` }, has: () => true },
    objs: { get: () => null, has: () => false },
  };
  return readPageItems(sheet as unknown as Parameters<typeof readPageItems>[0], ops);
}
