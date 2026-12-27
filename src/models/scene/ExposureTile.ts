// All four channels repeat cleanly and share a mip chain. Red is oxidation
// potential, green is runoff, blue is aggregate and alpha is pavement damage.
export const EXPOSURE_SIZE = 512;
const size = EXPOSURE_SIZE;
const mask = size - 1;
const unit = (v: number) => Math.min(1, Math.max(0, v));
const ease = (x: number) => x * x * (3 - 2 * x);

function bake() {
  let seed = 0x62497;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const data = new Uint8Array(size * size * 4);
  // Periodic lattices. Stretch one octave vertically to leave leaching
  // trails below damaged paint, with a little side-to-side wandering.
  function octave(w: number, h = w) {
    const points = Float32Array.from({ length: w * h }, () => random() - 0.5);
    return (x: number, y: number) => {
      const u = (x * w) / size,
        v = (y * h) / size;
      const i = Math.floor(u),
        j = Math.floor(v);
      const left = i & (w - 1),
        right = (i + 1) & (w - 1);
      const top = (j & (h - 1)) * w,
        bottom = ((j + 1) & (h - 1)) * w;
      const sx = ease(u - i),
        sy = ease(v - j);
      return (
        (points[top + left] * (1 - sx) + points[top + right] * sx) * (1 - sy) +
        (points[bottom + left] * (1 - sx) + points[bottom + right] * sx) * sy
      );
    };
  }
  const low = octave(4),
    mid = octave(16),
    high = octave(64),
    pits = octave(256);
  const bleed = octave(128, 8),
    trace = octave(256, 16);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const cloud = low(x, y),
        patches = mid(x, y),
        grain = high(x, y),
        chip = pits(x, y);
      const fine = random() - 0.5,
        wind = x + 3 * patches + 1.5 * cloud;
      data[i] =
        255 * unit(0.5 + 0.48 * cloud + 0.55 * patches + 0.42 * grain + 0.31 * chip + 0.19 * fine);
      data[i + 1] =
        255 * unit(0.5 + 0.72 * bleed(wind, y) + 0.44 * trace(wind, y) + 0.2 * chip + 0.13 * fine);
      data[i + 2] = 255 * unit(0.5 + 0.29 * grain + 0.52 * chip + 0.65 * fine);
    }
  // Sparse fatigue fractures, rasterized into the same tile. Wrap each tap
  // individually so a fracture crossing a tile edge keeps its branch and lip.
  function dab(x: number, y: number, r: number) {
    const reach = Math.ceil(r + 1.45);
    for (let j = Math.floor(y) - reach; j <= y + reach; j++)
      for (let i = Math.floor(x) - reach; i <= x + reach; i++) {
        const k = ((j & mask) * size + (i & mask)) * 4;
        const chipped = (data[k + 2] / 255 - 0.5) * 0.86;
        const gap = Math.hypot(i - x, j - y) - r + chipped;
        const lip = unit(1 - gap * 0.68) * 0.26;
        const cut = unit(0.62 - gap) * 0.74;
        data[k + 3] = Math.max(data[k + 3], Math.round(255 * (lip + cut) * Math.min(1, r * 2)));
      }
  }
  function fissure(
    x: number,
    y: number,
    heading: number,
    length: number,
    radius: number,
    order: number
  ) {
    let direction = heading;
    for (let run = 0; run < length; ) {
      const n = 3 + random() * 9;
      direction += (heading - direction) * 0.48 + (random() - 0.5) * 1.3;
      if (order < 2 && run > length * 0.17 && random() < 0.14) {
        fissure(
          x,
          y,
          direction + (random() < 0.5 ? 1 : -1) * (0.57 + random() * 0.86),
          (length - run) * 0.52,
          radius * 0.65,
          order + 1
        );
      }
      for (let step = 0; step < n; step += 0.65) {
        const taper = unit((length - run) / (length * 0.28));
        dab(x, y, radius * taper * (0.82 + random() * 0.34));
        const a = direction + (random() - 0.5) * 0.58;
        x += 0.65 * Math.cos(a);
        y += 0.65 * Math.sin(a);
        run += 0.65;
      }
    }
  }
  for (let i = 0; i < 13; i++) {
    const x = random() * size,
      y = random() * size,
      angle = random() * Math.PI;
    const width = 0.5 + random() * 0.49;
    fissure(x, y, angle, 50 + random() * 144, width, 0);
    fissure(x, y, angle + Math.PI, 20 + random() * 68, width, 0);
  }
  return data;
}
let pixels: Uint8Array | undefined;
export function exposureTile() {
  return (pixels ??= bake());
}

// Integrate the live weather once per scene frame. No frame-based noise or
// texture uploads. Long background-tab gaps cannot jump the coating instantly.
export function depositedDust(
  previous: number | undefined,
  dust: number,
  moss: number,
  basin: number,
  elapsedMs: number
) {
  const equilibrium = unit(0.11 + 0.79 * dust + 0.1 * basin - 0.38 * moss);
  if (previous === undefined) return equilibrium;
  const speed = equilibrium > previous ? 4 : 9;
  return (
    previous +
    (equilibrium - previous) * -Math.expm1(-Math.min(250, Math.max(0, elapsedMs)) / (1000 * speed))
  );
}
