// While a film is made, the AI has to see panels from close by, and the circles it wants, as a viewer will see them.
// Only the films' own Worker loads this, because the library behind it is large.

import { crop as cut, PhotonImage, resize, SamplingFilter } from '@cf-wasm/photon';

/** Pixels of the longer side. Smaller, and the print in a panel can't be read. */
const LONGEST = 900;
const QUALITY = 85;
/** A room has 128 MB, and a picture that is unpacked takes up to 12 bytes per pixel. The app's own are at most 1,600 wide. */
const MOST_PIXELS = 6_000_000;
/** A circle stands a little off what it circles, as on the stage */
const OFF = 0.012;
const LINE = 5;
const PINK = [230, 0, 120];

/** Where a circle goes in a drawing of `crop`, in pixels of a drawing of this size: its middle and its two radii */
function ringIn([x, y, w, h], [left, top, width, height], size) {
  const off = OFF * Math.max(size.w, size.h);
  return {
    x: ((x + w / 2 - left) / width) * size.w,
    y: ((y + h / 2 - top) / height) * size.h,
    rx: (w / width / 2) * size.w + off,
    ry: (h / height / 2) * size.h + off,
  };
}

/** How large a part of a picture is drawn: enlarged when it is small, so that thin lines can be told apart */
function sizeOfDrawing({ w, h }) {
  const scale = LONGEST / Math.max(w, h);
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

/** Puts white behind what can be seen through */
function onWhite(pixels) {
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3] / 255;
    if (alpha === 1) continue;
    for (let c = 0; c < 3; c++) pixels[i + c] = Math.round(pixels[i + c] * alpha + 255 * (1 - alpha));
    pixels[i + 3] = 255;
  }
}

function drawRing(pixels, size, { x, y, rx, ry }) {
  const reach = LINE;
  for (let row = Math.max(0, Math.floor(y - ry - reach)); row < Math.min(size.h, y + ry + reach); row++) {
    for (let col = Math.max(0, Math.floor(x - rx - reach)); col < Math.min(size.w, x + rx + reach); col++) {
      const [dx, dy] = [col + 0.5 - x, row + 0.5 - y];
      const at = Math.hypot(dx / rx, dy / ry);
      const slope = Math.hypot(dx / rx ** 2, dy / ry ** 2) / (at || 1);
      // How far the pixel is from the line, nearly
      const away = slope ? Math.abs(at - 1) / slope : Math.min(rx, ry);
      const ink = Math.min(1, Math.max(0, LINE / 2 + 0.5 - away));
      const i = (row * size.w + col) * 4;
      if (ink) for (let c = 0; c < 3; c++) pixels[i + c] = Math.round(pixels[i + c] * (1 - ink) + PINK[c] * ink);
    }
  }
}

function drawOne(image, { crop: [left, top, width, height], ring }) {
  const [W, H] = [image.get_width(), image.get_height()];
  const [x, y] = [Math.min(W - 1, Math.round(left * W)), Math.min(H - 1, Math.round(top * H))];
  const [right, bottom] = [Math.min(W, Math.max(x + 1, Math.round((left + width) * W))), Math.min(H, Math.max(y + 1, Math.round((top + height) * H)))];
  const size = sizeOfDrawing({ w: right - x, h: bottom - y });
  const part = cut(image, x, y, right, bottom);
  const large = resize(part, size.w, size.h, SamplingFilter.CatmullRom);
  part.free();
  const pixels = large.get_raw_pixels();
  large.free();
  onWhite(pixels);
  if (ring) drawRing(pixels, size, ringIn(ring, [x / W, y / H, (right - x) / W, (bottom - y) / H], size));
  const drawn = new PhotonImage(pixels, size.w, size.h);
  const bytes = drawn.get_bytes_jpeg(QUALITY);
  drawn.free();
  return Buffer.from(bytes).toString('base64');
}

/**
 * Draws parts of a stored picture, as JPEGs in base64: `crop` is the part, and `ring` the box of a circle to draw into
 * it, or null, both as shares of the whole picture. Null when the picture is too large for it. Throws when it is broken.
 */
export function drawParts({ buffer, meta }, drawings) {
  if (meta?.width * meta?.height > MOST_PIXELS) return null;
  const image = PhotonImage.new_from_byteslice(new Uint8Array(buffer));
  try {
    return drawings.map((drawing) => drawOne(image, drawing));
  } finally {
    image.free();
  }
}
