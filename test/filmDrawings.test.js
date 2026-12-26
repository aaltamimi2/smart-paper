// What the AI sees of a picture while a film is made

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PhotonImage } from '@cf-wasm/photon';
import { drawParts } from '../cloudflare/filmDrawings.js';

/** A stored picture whose pixels are given by a function of their place */
function stored(width, height, at, isJpeg = true) {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels.set(at(x, y), (y * width + x) * 4);
  const image = new PhotonImage(pixels, width, height);
  return { buffer: (isJpeg ? image.get_bytes_jpeg(95) : image.get_bytes()).slice().buffer, meta: { width, height } };
}
function seen(base64) {
  const bytes = Buffer.from(base64, 'base64');
  assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xd8], 'a JPEG');
  const image = PhotonImage.new_from_byteslice(new Uint8Array(bytes));
  const [w, h, pixels] = [image.get_width(), image.get_height(), image.get_raw_pixels()];
  return { size: [w, h], at: (x, y) => [...pixels.subarray((y * w + x) * 4, (y * w + x) * 4 + 3)] };
}
const near = (got, wanted, what) => assert.ok(got.every((v, i) => Math.abs(v - wanted[i]) < 40), `${what}: ${got}`);
const [GREY, BLUE, WHITE, PINK] = [[120, 120, 120], [20, 40, 200], [255, 255, 255], [230, 0, 120]];

test('a small panel is enlarged, and a large picture made smaller, both in their own shape', () => {
  const small = stored(400, 200, () => [...GREY, 255]);
  const parts = drawParts(small, [{ crop: [0, 0, 1, 1], ring: null }, { crop: [0.5, 0, 0.25, 1], ring: null }]);
  assert.deepEqual(parts.map((p) => seen(p).size), [[900, 450], [450, 900]]);
  assert.deepEqual(seen(drawParts(stored(1000, 1500, () => [...GREY, 255]), [{ crop: [0, 0, 1, 1], ring: null }])[0]).size, [600, 900]);
});

test('the part is the one that was asked for, and a circle keeps its place in it', () => {
  // The right half is blue. The circle is in the middle of that half.
  const picture = stored(800, 400, (x) => [...(x < 400 ? GREY : BLUE), 255]);
  const [plain, circled] = drawParts(picture, [{ crop: [0.5, 0, 0.5, 1], ring: null }, { crop: [0.5, 0, 0.5, 1], ring: [0.7, 0.4, 0.1, 0.2] }]).map(seen);
  assert.deepEqual(circled.size, [900, 900]);
  near(plain.at(10, 10), BLUE, 'only the right half');
  near(circled.at(450, 450), BLUE, 'nothing in the middle of the circle');
  // Its radius is 90, and it stands 1.2 percent off
  for (const [x, y] of [[450 - 101, 450], [450 + 100, 450], [450, 450 - 101], [450, 450 + 100]]) near(circled.at(x, y), PINK, `the line at ${x}, ${y}`);
  near(circled.at(450 - 85, 450), BLUE, 'inside the line');
  near(circled.at(450 - 115, 450), BLUE, 'outside of it');
});

test('a circle at the edge is cut off there', () => {
  const [drawn] = drawParts(stored(300, 300, () => [...GREY, 255]), [{ crop: [0, 0, 1, 1], ring: [0, 0, 0.2, 0.2] }]).map(seen);
  near(drawn.at(190, 90), PINK, 'the line');
  near(drawn.at(899, 95), GREY, 'the other side of the picture');
});

test('what can be seen through is white', () => {
  const [drawn] = drawParts(stored(200, 200, () => [0, 0, 0, 0], false), [{ crop: [0, 0, 1, 1], ring: null }]).map(seen);
  near(drawn.at(100, 100), WHITE, 'the picture');
});

test('a picture that is too large for a room is left alone', () => {
  assert.equal(drawParts({ buffer: new ArrayBuffer(8), meta: { width: 9000, height: 9000 } }, []), null);
  assert.throws(() => drawParts({ buffer: new ArrayBuffer(8), meta: { width: 90, height: 90 } }, []));
});
