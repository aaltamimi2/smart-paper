import type { Box, FilmDrawing } from '../../types/film.ts';

// While a film is made, the AI has to see panels from close by, and the circles it wants, as a viewer will see them.
// The server can't draw, so the app does it, out of sight.

/** Pixels of the longer side. Smaller, and the print in a panel can't be read. */
const LONGEST = 900;
const QUALITY = 0.85;
/** A circle stands a little off what it circles, as on the stage */
const OFF = 0.012;

/** Where a circle goes in a drawing of `crop`, in pixels of a canvas of this size: its middle and its two radii */
export function ringIn([x, y, w, h]: Box, [left, top, width, height]: Box, size: { w: number; h: number }) {
  const off = OFF * Math.max(size.w, size.h);
  return {
    x: ((x + w / 2 - left) / width) * size.w,
    y: ((y + h / 2 - top) / height) * size.h,
    rx: (w / width / 2) * size.w + off,
    ry: (h / height / 2) * size.h + off,
  };
}

/** How large a part of a picture is drawn: enlarged when it is small, so that thin lines can be told apart */
export function sizeOfDrawing({ w, h }: { w: number; h: number }): { w: number; h: number } {
  const scale = LONGEST / Math.max(w, h);
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

async function load(paperId: string, asset: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = `/api/papers/${encodeURIComponent(paperId)}/assets/${encodeURIComponent(asset)}`;
  await img.decode();
  return img;
}

function draw(img: HTMLImageElement, { crop, ring }: FilmDrawing): string {
  const [x, y, w, h] = [crop[0] * img.naturalWidth, crop[1] * img.naturalHeight, crop[2] * img.naturalWidth, crop[3] * img.naturalHeight];
  const size = sizeOfDrawing({ w, h });
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [size.w, size.h];
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, size.w, size.h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, x, y, w, h, 0, 0, size.w, size.h);
  if (ring) {
    const at = ringIn(ring, crop, size);
    ctx.beginPath();
    ctx.ellipse(at.x, at.y, at.rx, at.ry, 0, 0, Math.PI * 2);
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgb(230, 0, 120)';
    ctx.stroke();
  }
  return canvas.toDataURL('image/jpeg', QUALITY).split(',')[1] ?? '';
}

/** Makes the drawings that the server asks for, by their ids. One that can't be made is empty, and the film goes on without it. */
export async function drawFor(paperId: string, wanted: FilmDrawing[]): Promise<Record<string, string>> {
  const pictures = new Map<string, Promise<HTMLImageElement>>();
  const drawn = await Promise.all(
    wanted.map(async (drawing): Promise<[string, string]> => {
      try {
        if (!pictures.has(drawing.asset)) pictures.set(drawing.asset, load(paperId, drawing.asset));
        return [drawing.id, draw(await pictures.get(drawing.asset)!, drawing)];
      } catch {
        return [drawing.id, ''];
      }
    })
  );
  return Object.fromEntries(drawn);
}
