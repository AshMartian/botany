import { expect, it } from 'vitest';
import { terrainPalette } from '../../../scripts/qa/terrain-palette';
it('rejects strongly red placeholder pixels while retaining normal brown/gravel daylight colors', () => {
  const checker = Array.from({ length: 64 }, (_, i) => (i % 2 ? [172, 14, 8] : [16, 12, 8]));
  const normal = Array.from({ length: 64 }, (_, i) => [
    115 + (i % 28),
    75 + (i % 24),
    49 + (i % 20),
  ]);
  expect(terrainPalette(checker).suspiciousRedFraction).toBeGreaterThan(0.04);
  expect(terrainPalette(normal).suspiciousRedFraction).toBe(0);
  expect(terrainPalette(normal).colors).toBeGreaterThan(8);
});
