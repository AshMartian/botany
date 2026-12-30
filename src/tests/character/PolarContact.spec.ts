import { afterEach, expect, it } from 'vitest';
import { Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { terrainContactOrigin } from '@/models/common/character/LandingPose';
afterEach(() => WorldManager.initialize(new Vector3(9216, 0, 4608)));
it.each([8, 9208])(
  'keeps the landing contact patch on the rendered mesh lattice at cap row %s',
  (z) => {
    for (const x of [30, 2048, 15000]) {
      WorldManager.initialize(new Vector3(x, 0, z));
      const position = new Vector3(12.3, 100, -10.4),
        origin = terrainContactOrigin(position),
        plane = WorldManager.getTerrainOrigin(),
        pitch = 128 / 127;
      for (const axis of ['x', 'z'] as const) {
        const grid = (origin[axis] + plane[axis]) / pitch;
        expect(grid).toBeCloseTo(Math.round(grid), 8);
        expect((position[axis] - origin[axis]) / pitch).toBeGreaterThanOrEqual(2 - 1e-9);
        expect((position[axis] - origin[axis]) / pitch).toBeLessThan(3 + 1e-9);
      }
    }
  }
);
