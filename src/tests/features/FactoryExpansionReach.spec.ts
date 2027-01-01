import { expect, it } from 'vitest';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { factoryFootprint, MAX_FLOOR_MODULES } from '@/models/building/FactoryLayout';
import { placementReach } from '@/services/BuildingPlacementService';

it('leaves a reachable placement position outside every supported expanded factory footprint', () => {
  const source = BuildRegistry.getById('industrial_factory_01')!;
  for (let modules = 1; modules <= MAX_FLOOR_MODULES; modules++) {
    const shape = factoryFootprint(modules);
    const radius = Math.hypot(shape.width, shape.depth) / 2;
    const design = {
      ...source,
      foundationFootprint: shape,
      footprintRadius: radius,
      previewFactoryExpansion: modules,
    };
    expect(placementReach(design)).toBeGreaterThan(radius + 0.3);
  }
  expect(placementReach(source)).toBe(14);
  expect(placementReach(BuildRegistry.getById('solar_array_01')!)).toBe(14);
});
