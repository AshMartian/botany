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
