import alea from 'alea';
import { expect, it } from 'vitest';
import { periodicNoise, ROCK_SIZE, weatheredRock } from '@/models/terrain/WeatheredRock';
it('keeps the warped noise value and derivative continuous at tile edges', () => {
  const field = periodicNoise(alea('edges'), 11);
  for (const u of [-0.11, 0, 0.36, 0.77, 1]) {
    const h = 0.000001;
    expect(field(u, 0)).toBeCloseTo(field(u + 1, 1), 10);
    expect((field(h, u) - field(0, u)) / h).toBeCloseTo((field(1, u) - field(1 - h, u)) / h, 2);
  }
});
it('reproduces the same periodic rock relief, colour and roughness for each seed', () => {
  const data = weatheredRock();
  expect(data.length).toBe(ROCK_SIZE ** 2 * 4);
  expect(Buffer.from(data).equals(Buffer.from(weatheredRock()))).toBe(true);
  expect(Buffer.from(data).equals(Buffer.from(weatheredRock('another')))).toBe(false);
  for (let c = 0; c < 4; c++) {
    const values = new Set<number>();
    let seam = 0,
      interior = 0;
    for (let y = 0; y < ROCK_SIZE; y++)
      for (let x = 0; x < ROCK_SIZE; x++) {
        const i = 4 * (y * ROCK_SIZE + x) + c;
        values.add(data[i]);
        if (!x) seam += Math.abs(data[i] - data[i + (ROCK_SIZE - 1) * 4]);
        else interior += Math.abs(data[i] - data[i - 4]);
      }
    expect(values.size).toBeGreaterThan(40);
    expect(seam).toBeLessThan((2 * interior) / (ROCK_SIZE - 1));
  }
});
