/*
 * Where words are on the screen. In a text they have lines. On the page of a PDF each piece of a line is a box of its
 * own, and the elements around it have no place.
 */

/** `.pl-b` has letters, `.pl-box` is the place of a picture or an equation */
const BOX = '.pl-b, .pl-box';

/** The boxes that an element has on a PDF's page. None in a text. */
export const boxesOf = (el: Element): HTMLElement[] => (el.matches(BOX) ? [el as HTMLElement] : [...el.querySelectorAll<HTMLElement>(BOX)]);

/** The lines that an element takes up */
export function linesOf(el: Element): DOMRect[] {
  const boxes = boxesOf(el);
  return boxes.length ? boxes.map((b) => b.getBoundingClientRect()) : [...el.getClientRects()];
}

/** An element's place. Of what stands on a PDF's page it is that of its first line, as the next can be in another column. */
export const placeOn = (el: Element): DOMRect => (el.matches(BOX) ? el : (el.querySelector(BOX) ?? el)).getBoundingClientRect();
