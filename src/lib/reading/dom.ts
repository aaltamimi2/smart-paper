/** Walking a parsed page with nothing but childNodes, tagName and getAttribute, so tests need no browser */

export const TEXT = 3;
export const ELEMENT = 1;

const classCache = new WeakMap<Node, Set<string>>();

export function classes(n: Node): Set<string> {
  let c = classCache.get(n);
  if (!c) {
    const raw = n.nodeType === ELEMENT ? (n as Element).getAttribute('class') || '' : '';
    c = new Set(raw.split(/\s+/).filter(Boolean));
    classCache.set(n, c);
  }
  return c;
}

export const has = (n: Node, ...names: string[]) => names.some((c) => classes(n).has(c));
export const tag = (n: Node) => (n.nodeType === ELEMENT ? (n as Element).tagName.toLowerCase() : '');
export const kids = (n: Node): Node[] => Array.from(n.childNodes);
export const attr = (n: Node, name: string) => (n as Element).getAttribute(name) || '';

/** All descendants that pass, in page order. Does not look inside a match or inside mathematics. */
export function find(root: Node, test: (n: Node) => boolean, inside = false, out: Node[] = []): Node[] {
  for (const k of kids(root)) {
    if (k.nodeType !== ELEMENT) continue;
    const hit = test(k);
    if (hit) out.push(k);
    if ((!hit || inside) && !isMath(k)) find(k, test, inside, out);
  }
  return out;
}

export const isMath = (n: Node) => tag(n) === 'math';
export const isInvisible = (n: Node) => ['script', 'style', 'template', 'noscript', 'link', 'meta'].includes(tag(n));

/** Visits every text node and every formula (as one unit) */
export function leaves(n: Node, visit: (leaf: Node) => void): void {
  if (n.nodeType === TEXT || isMath(n)) visit(n);
  else if (n.nodeType === ELEMENT && !isInvisible(n)) for (const k of kids(n)) leaves(k, visit);
}
