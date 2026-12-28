import { expect, it } from 'vitest';
import { polarDepositAt, polarSurfaceAt } from '@/models/terrain/PolarBiome';
import { liveMapPalette, liveMapSurfacePalette } from '@/models/navigation/LiveMapRaster';
it.each([{ x: 2048, z: 160, expected: 'water_ice' }, { x: 2048, z: 9080, expected: 'frozen_co2' }])(
  'represents actual finite polar composition at $z and removes exhausted ice without refilling its ledger', ({ x, z, expected }) => {
    const point = { x, z }, water = polarDepositAt(point, 'water_ice'), co2 = polarDepositAt(point, 'frozen_co2');
    expect(polarSurfaceAt(point).kind).toBe(expected);
    const unspent = liveMapSurfacePalette(120, .1, point);
    const spent = { [water.key]: water.capacity, [co2.key]: co2.capacity }, before = JSON.stringify(spent);
    const depleted = liveMapSurfacePalette(120, .1, point, 0, 0, spent);
    expect(unspent).not.toEqual(depleted);
    expect(depleted).toEqual(liveMapPalette(120, .1, 0, 0, point));
    expect(polarSurfaceAt(point, spent).kind).toBeNull();
    expect(JSON.stringify(spent)).toBe(before);
    expect(polarDepositAt(point, 'water_ice', spent).left).toBe(0);
    expect(polarDepositAt(point, 'frozen_co2', spent).left).toBe(0);
  }
);
it('leaves explicit soil paint crisp over the ice palette and never applies cap composition in temperate terrain', () => {
  expect(liveMapSurfacePalette(120, .1, { x: 2048, z: 160 }, 1)).toEqual(liveMapPalette(120, .1, 1, 0, { x: 2048, z: 160 }));
  expect(liveMapSurfacePalette(120, .1, { x: 2048, z: 4608 })).toEqual(liveMapPalette(120, .1, 0, 0, { x: 2048, z: 4608 }));
});
