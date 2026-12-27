import { describe, expect, it } from 'vitest';
import {
  samplePolarBiome,
  polarDepositAt,
  buildPolarMask,
  POLAR_MASK_SIZE,
} from '@/models/terrain/PolarBiome';

describe('geographic polar substrates and CO2 cover', () => {
  it('exposes northern summer water ice and retains separate southern CO2 over water ice', () => {
    const north = samplePolarBiome({ x: 2048, z: 32 });
    const south = samplePolarBiome({ x: 2048, z: 9184 });
    const equator = samplePolarBiome({ x: 2048, z: 4608 });
    expect(north.waterIce).toBeGreaterThan(0.85);
    expect(north.co2Ice).toBeLessThan(0.05);
    expect(south.waterIce).toBeGreaterThan(0.7);
    expect(south.co2Ice).toBeGreaterThan(0.8);
    expect(equator.waterIce).toBe(0);
    expect(equator.co2Ice).toBe(0);
  });

  it('wraps longitude, reflects pole crossings and gives each exact pole one composition and deposit', () => {
    expect(samplePolarBiome({ x: 0, z: 120 })).toEqual(samplePolarBiome({ x: 18432, z: 120 }));
    expect(samplePolarBiome({ x: 0, z: -120 })).toEqual(samplePolarBiome({ x: 9216, z: 120 }));
    for (const z of [0, 9216]) {
      expect(samplePolarBiome({ x: 0, z })).toEqual(samplePolarBiome({ x: 5000, z }));
      expect(polarDepositAt({ x: 0, z }, 'water_ice').key).toBe(
        polarDepositAt({ x: 5000, z }, 'water_ice').key
      );
    }
  });

  it('uses independent finite water/CO2 balances and exposes the underlying ice after CO2 depletion', () => {
    const point = { x: 1800, z: 9100 };
    const water = polarDepositAt(point, 'water_ice');
    const co2 = polarDepositAt(point, 'frozen_co2');
    expect(water.capacity).toBeGreaterThan(0);
    expect(co2.capacity).toBeGreaterThan(0);
    expect(water.key).not.toBe(co2.key);
    const spent = { [co2.key]: co2.capacity };
    expect(polarDepositAt(point, 'frozen_co2', spent).left).toBe(0);
    expect(polarDepositAt(point, 'water_ice', spent).left).toBe(water.capacity);
    const mask = buildPolarMask(point, 0, spent);
    expect(mask[0]).toBeGreaterThan(180);
    expect(mask[1]).toBe(0);
  });

  it('samples identical composition texels along adjacent patch borders', () => {
    const a = buildPolarMask({ x: 1024, z: 768 }, 128);
    const b = buildPolarMask({ x: 1152, z: 768 }, 128);
    for (let row = 0; row < POLAR_MASK_SIZE; row++) {
      const i = (row * POLAR_MASK_SIZE + POLAR_MASK_SIZE - 1) * 4;
      const j = row * POLAR_MASK_SIZE * 4;
      expect([...a.slice(i, i + 4)]).toEqual([...b.slice(j, j + 4)]);
    }
  });
});
