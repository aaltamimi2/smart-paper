/**
 * Draws a live part of the page on a canvas, as it looks at this moment. It knows what the video view
 * is made of: text, KaTeX formulas, pictures, and boxes with a colour, a ring and round corners.
 */

interface Piece {
  text: string;
  /** From the top left of the element that holds the text */
  x: number;
  y: number;
}

interface Script {
  /** The text that was measured: React changes a text in place */
  data: string;
  /** Where its lines stood then: they move when a font arrives */
  lines: string;
  font: string;
  /** Where each word stands. Words are drawn one by one, so small differences in width can't add up. */
  pieces: Piece[];
}

/** Where each word stands is slow to ask for and rarely changes while filming, so a text is measured again only when its lines have moved. */
const measured = new WeakMap<Text, Script>();
const paths = new WeakMap<Element, Path2D>();

const isVisible = (colour: string) => colour !== 'transparent' && !/[,/]\s*0(?:\.0+)?\)$/.test(colour);

const wholeText = document.createRange();

function linesOf(node: Text, holder: DOMRect): string {
  wholeText.selectNodeContents(node);
  return Array.from(wholeText.getClientRects(), (b) => `${Math.round(b.left - holder.left)},${Math.round(b.top - holder.top)},${Math.round(b.width)}`).join(' ');
}

function measure(ctx: CanvasRenderingContext2D, node: Text, lines: string, holder: DOMRect, style: CSSStyleDeclaration): Script {
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  ctx.font = font;
  const ascent = ctx.measureText('x').fontBoundingBoxAscent;
  const range = document.createRange();
  const pieces: Piece[] = [];
  for (const word of node.data.matchAll(/\S+/g)) {
    range.setStart(node, word.index);
    range.setEnd(node, word.index + word[0].length);
    const boxes = [...range.getClientRects()].filter((b) => b.width > 0);
    if (!boxes.length) continue;
    if (boxes.length === 1) {
      pieces.push({ text: word[0], x: boxes[0].left - holder.left, y: boxes[0].top - holder.top + ascent });
      continue;
    }
    // A word broken over two lines
    for (let i = 0; i < word[0].length; i++) {
      range.setStart(node, word.index + i);
      range.setEnd(node, word.index + i + 1);
      const box = range.getBoundingClientRect();
      pieces.push({ text: word[0][i], x: box.left - holder.left, y: box.top - holder.top + ascent });
    }
  }
  return { data: node.data, lines, font, pieces };
}

export class PagePainter {
  constructor(
    private ctx: CanvasRenderingContext2D,
    private stage: HTMLElement
  ) {}

  /** Draws an element and everything in it, leaving out what lies off the stage. */
  paint(el: Element): void {
    const origin = this.stage.getBoundingClientRect();
    this.ctx.save();
    this.ctx.translate(-origin.left, -origin.top);
    this.element(el, origin);
    this.ctx.restore();
  }

  private element(el: Element, stage: DOMRect): void {
    if (el.classList.contains('katex-mathml')) return;
    const box = el.getBoundingClientRect();
    if (box.height && box.width && (box.bottom < stage.top || box.top > stage.bottom || box.right < stage.left || box.left > stage.right)) return;
    const style = getComputedStyle(el);
    const opacity = Number(style.opacity);
    if (opacity < 0.01 || style.display === 'none' || style.visibility === 'hidden') return;

    const { ctx } = this;
    ctx.save();
    ctx.globalAlpha *= opacity;
    if (el instanceof SVGElement) {
      this.drawing(el, box, style);
      ctx.restore();
      return;
    }
    const radius = Math.min(parseFloat(style.borderTopLeftRadius) || 0, box.width / 2, box.height / 2);
    this.box(box, radius, style);
    if (style.overflowX !== 'visible') {
      ctx.beginPath();
      ctx.roundRect(box.left, box.top, box.width, box.height, radius);
      ctx.clip();
    }
    if (el instanceof HTMLImageElement) this.picture(el, box);
    for (const child of el.childNodes) {
      if (child instanceof Text) this.text(child, box, style);
      else if (child instanceof Element) this.element(child, stage);
    }
    ctx.restore();
  }

  private box(box: DOMRect, radius: number, style: CSSStyleDeclaration): void {
    const { ctx } = this;
    const ring = /^((?:rgba?|color|oklab)\([^)]*\)) 0px 0px 0px ([\d.]+)px/.exec(style.boxShadow);
    if (ring && isVisible(ring[1]) && box.width) {
      const width = Number(ring[2]);
      ctx.fillStyle = ring[1];
      ctx.beginPath();
      ctx.roundRect(box.left - width, box.top - width, box.width + width * 2, box.height + width * 2, radius + width);
      ctx.roundRect(box.left, box.top, box.width, box.height, radius);
      ctx.fill('evenodd');
    }
    if (isVisible(style.backgroundColor) && box.width) {
      ctx.fillStyle = style.backgroundColor;
      ctx.beginPath();
      ctx.roundRect(box.left, box.top, box.width, box.height, radius);
      ctx.fill();
    }
    const under = style.borderBottomStyle === 'solid' ? parseFloat(style.borderBottomWidth) : 0;
    if (!under) return;
    if (style.borderTopStyle === 'solid' && parseFloat(style.borderTopWidth)) {
      ctx.strokeStyle = style.borderBottomColor;
      ctx.lineWidth = under;
      ctx.beginPath();
      ctx.roundRect(box.left + under / 2, box.top + under / 2, box.width - under, box.height - under, radius);
      ctx.stroke();
    } else {
      // The line of a fraction
      ctx.fillStyle = style.borderBottomColor;
      ctx.fillRect(box.left, box.bottom - under, box.width, under);
    }
  }

  private picture(img: HTMLImageElement, box: DOMRect): void {
    if (!img.complete || !img.naturalWidth) return;
    const scale = Math.min(box.width / img.naturalWidth, box.height / img.naturalHeight);
    const width = img.naturalWidth * scale;
    const height = img.naturalHeight * scale;
    this.ctx.drawImage(img, box.left + (box.width - width) / 2, box.top + (box.height - height) / 2, width, height);
  }

  private text(node: Text, holder: DOMRect, style: CSSStyleDeclaration): void {
    if (!node.data.trim()) return;
    const { ctx } = this;
    let script = measured.get(node);
    const lines = linesOf(node, holder);
    if (script?.data !== node.data || script.lines !== lines) measured.set(node, (script = measure(ctx, node, lines, holder, style)));
    ctx.font = script.font;
    if ('letterSpacing' in ctx) ctx.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
    ctx.fillStyle = style.color;
    const stroke = parseFloat(style.webkitTextStrokeWidth) || 0;
    if (stroke) {
      ctx.strokeStyle = style.color;
      ctx.lineWidth = stroke;
      ctx.lineJoin = 'round';
    }
    for (const { text, x, y } of script.pieces) {
      ctx.fillText(text, holder.left + x, holder.top + y);
      if (stroke) ctx.strokeText(text, holder.left + x, holder.top + y);
    }
  }

  /** KaTeX draws roots, wide braces and arrows as one or more SVG paths, cut off at the drawing's edge. */
  private drawing(svg: SVGElement, box: DOMRect, style: CSSStyleDeclaration): void {
    const { ctx } = this;
    ctx.beginPath();
    ctx.rect(box.left, box.top, box.width, box.height);
    ctx.clip();
    ctx.fillStyle = style.color;
    for (const path of svg.querySelectorAll('path')) {
      const at = path.getScreenCTM();
      if (!at) continue;
      let shape = paths.get(path);
      if (!shape) paths.set(path, (shape = new Path2D(path.getAttribute('d') ?? '')));
      ctx.save();
      ctx.transform(at.a, at.b, at.c, at.d, at.e, at.f);
      ctx.fill(shape);
      ctx.restore();
    }
  }
}
