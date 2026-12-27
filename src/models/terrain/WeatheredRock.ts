import alea from 'alea';

// Periodic value noise, including the derivative at the tile boundary.
// Coordinates are measured in tiles and may be negative after warping.
export function periodicNoise(rng: () => number, n: number) {
  const lattice = Float32Array.from({ length: n * n }, () => rng() - 0.5);
  const wrap = (v: number) => ((v % n) + n) % n;
  const smooth = (x: number) => x * x * (3 - 2 * x);
  return (u: number, v: number) => {
    const x = u * n,
      y = v * n;
    const i = Math.floor(x),
      j = Math.floor(y);
    const a = wrap(i),
      b = wrap(i + 1),
      c = wrap(j) * n,
      d = wrap(j + 1) * n;
    const t = smooth(x - i),
      s = smooth(y - j);
    return (
      (lattice[a + c] * (1 - t) + lattice[b + c] * t) * (1 - s) +
      (lattice[a + d] * (1 - t) + lattice[b + d] * t) * s
    );
  };
}

export const ROCK_SIZE = 256;

// Bake the face in one pass plus wrapped finite differences. Block uplift,
// fine fractures and grains affect the same relief, pigment and roughness.
export function weatheredRock(seed = 'mars-joints-1') {
  const n = ROCK_SIZE;
  const rng = alea(seed);
  const bend = periodicNoise(rng, 4),
    faults = periodicNoise(rng, 11),
    chips = periodicNoise(rng, 31),
    grit = periodicNoise(rng, 83);
  const cells = 7;
  const blocks = Array.from({ length: cells * cells }, () => ({
    x: 0.15 + rng() * 0.7,
    y: 0.15 + rng() * 0.7,
    lift: rng() - 0.5,
    tilt: rng() - 0.5,
  }));
  const relief = new Float32Array(n * n);
  const data = new Uint8Array(n * n * 4);
  const byte = (x: number) => Math.round(255 * Math.min(1, Math.max(0, x)));
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = x / n,
        v = y / n,
        i = y * n + x;
      const medium = faults(u, v),
        fine = chips(u, v),
        grain = grit(u, v);
      const p = u * cells + 0.53 * bend(u, v) + 0.21 * medium + 0.085 * fine;
      const q = v * cells + 0.59 * bend(v, -u) + 0.17 * faults(v, u) + 0.048 * grain;
      const col = Math.floor(p),
        row = Math.floor(q);
      let first = Infinity,
        second = Infinity,
        uplift = 0;
      for (let b = row - 1; b <= row + 1; b++)
        for (let a = col - 1; a <= col + 1; a++) {
          const block = blocks[((b + cells) % cells) * cells + ((a + cells) % cells)];
          const dx = p - a - block.x,
            dy = q - b - block.y;
          const dist = dx * dx + dy * dy;
          if (dist < first) {
            second = first;
            first = dist;
            uplift = block.lift + block.tilt * dx;
          } else if (dist < second) second = dist;
        }
      const seam = Math.max(0, 1 - (Math.sqrt(second) - Math.sqrt(first)) * 6);
      const dust = 0.5 + bend(u + 0.22, v - 0.4);
      // Sediment fills the cracks selectively, breaking up continuous cell outlines.
      const exposure = Math.min(1, Math.max(0.06, 1.06 - 1.28 * dust + 0.82 * medium + 0.4 * fine));
      const fissure = seam * seam * exposure * 0.75;
      uplift *= 0.46 + 0.54 * exposure;
      const gritHeight = 0.32 * fine + 0.24 * grain + 0.13 * (rng() - 0.5);
      relief[i] = uplift * 0.61 + 0.46 * medium + gritHeight - fissure * 0.87;
      data[i * 4 + 2] = byte(
        0.46 + 0.27 * uplift + 0.27 * medium + 0.5 * gritHeight + 0.1 * dust - 0.48 * fissure
      );
      data[i * 4 + 3] = byte(0.73 + 0.19 * dust + 0.1 * grain + 0.22 * fissure - 0.1 * uplift);
    }
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = (y * n + x) * 4;
      const dx = relief[y * n + ((x + n - 1) % n)] - relief[y * n + ((x + 1) % n)];
      const dy = relief[((y + n - 1) % n) * n + x] - relief[((y + 1) % n) * n + x];
      const k = 0.5 / Math.sqrt(0.44 + dx * dx + dy * dy);
      data[i] = byte(0.5 + dx * k);
      data[i + 1] = byte(0.5 + dy * k);
    }
  return data;
}
