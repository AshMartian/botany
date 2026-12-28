// Tileable, original tangent-space normal maps. Run with Node 22+.
import { deflateSync, crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
const dir = new URL('../src/assets/terr-a/', import.meta.url);
mkdirSync(dir, { recursive: true });
const size = 512;
// Keep slopes in physical tile units when changing bake resolution.
const slope = size / 256;
const tau = Math.PI * 2;
const sine = (t) => Math.sin(t * tau);
const dist = (t) => Math.abs(t - Math.round(t));
const groove = (t) => -Math.exp(-((t * 9) ** 2));
const patterns = {
  Satin: (x, y) =>
    0.055 * sine(26 * y + 0.05 * sine(2 * x)) +
    0.018 * sine(53 * y + 3 * x) +
    0.11 * sine(6 * y + 0.25 * sine(3 * x)),
  Carbon: (x, y) => {
    const a = 10 * (x + y),
      b = 10 * (x - y);
    return 0.31 * sine(a) * sine(b) + 0.065 * (sine(4 * a) + sine(4 * b));
  },
  Hazard: (x, y) => 0.56 * groove(dist(5 * (y + x))) + 0.14 * groove(dist(5 * (y - x))),
  Lichen: (x, y) =>
    0.31 * sine(8 * x + 0.23 * sine(6 * y)) * sine(8 * y + 0.24 * sine(5 * x)) +
    0.08 * sine(25 * x + 9 * y),
  Chevron: (x, y) =>
    0.75 * groove(dist(6 * y + 1.3 * dist(4 * x))) + 0.18 * sine(6 * y + 1.3 * dist(4 * x)),
  Honeycomb: (x, y) => {
    const dx = dist(x * 4),
      dy = dist(y * 7);
    const radius = Math.min(Math.max(2 * dy, 3 * dx + dy), Math.max(1 - 2 * dy, 2 - 3 * dx - dy));
    return 0.8 * groove(1 - radius);
  },
};
function uint(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(name, data) {
  const block = Buffer.concat([Buffer.from(name), data]);
  return Buffer.concat([uint(data.length), block, uint(crc32(block))]);
}
for (const [name, height] of Object.entries(patterns)) {
  const pixels = Buffer.alloc(size * (1 + size * 3));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const h = (a, b) => height((x + a) / size, (y + b) / size);
      const nx = (h(-1, 0) - h(1, 0)) * slope,
        ny = (h(0, 1) - h(0, -1)) * slope;
      const length = Math.hypot(nx, ny, 1);
      [nx, ny, 1].forEach(
        (v, i) =>
          (pixels[y * (1 + size * 3) + 1 + x * 3 + i] = Math.round(127.5 * (1 + v / length)))
      );
    }
  writeFileSync(
    new URL(name + '.png', dir),
    Buffer.concat([
      Buffer.from('89504e470d0a1a0a', 'hex'),
      chunk('IHDR', Buffer.concat([uint(size), uint(size), Buffer.from([8, 2, 0, 0, 0])])),
      chunk('IDAT', deflateSync(pixels, { level: 9 })),
      chunk('IEND', Buffer.alloc(0)),
    ])
  );
}
