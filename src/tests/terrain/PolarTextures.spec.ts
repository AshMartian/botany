import { expect, it } from 'vitest';
import { generatePolarDetail } from '@/models/terrain/PolarTextures';

it('gives compact H2O and granular CO2 distinct nonmetallic roughness and normal detail', () => {
  const water = generatePolarDetail('water_ice', 64);
  const frost = generatePolarDetail('frozen_co2', 64);
  let waterRoughness = 0,
    frostRoughness = 0;
  const shades = new Set<number>(),
    normalX = new Set<number>();
  for (let i = 0; i < water.length; i += 4) {
    waterRoughness += water[i + 3] / 255;
    frostRoughness += frost[i + 3] / 255;
    shades.add(water[i + 2]);
    normalX.add(water[i]);
  }
  expect(waterRoughness / (64 * 64)).toBeGreaterThan(0.2);
  expect(waterRoughness / (64 * 64)).toBeLessThan(0.5);
  expect(frostRoughness / (64 * 64)).toBeGreaterThan(0.7);
  expect(shades.size).toBeGreaterThan(30);
  expect(normalX.size).toBeGreaterThan(10);
  expect(generatePolarDetail('water_ice', 64)).toEqual(water);
});
