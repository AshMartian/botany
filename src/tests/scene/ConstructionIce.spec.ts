import { NullEngine, Scene, VertexBuffer } from '@babylonjs/core';
import { expect, it } from 'vitest';
import { CELL, MAX_LENS_LITRES, surveyLocal } from '@/models/machines/Irrigation';
import { constructionIce, reachableLenses } from '@/services/ConstructionIce';
import { resourceToLocal } from '@/models/machines/Spatial';

const home = { x: 5.9, z: -5.9 };
const context = {
  engineOrigin: { x: -560, z: 832 },
  resourceFrame: { version: 1 as const, origin: { x: -608, z: 796 } },
};
it('keeps projected water cells and pump readings aligned in a polar chart', () => {
  const polar = {
    engineOrigin: { x: 300, z: 800, chart: 'north' as const },
    resourceFrame: { version: 1 as const, origin: { x: 1000, z: 900 } },
  };
  const home = resourceToLocal({ x: 5, z: -5 }, polar);
  const grid = reachableLenses(home, 14, polar);
  const keys = new Set(grid.map((c) => c.resource.key));
  for (const cell of grid) expect(surveyLocal(cell, {}, polar).key).toBe(cell.resource.key);
  for (let x = -13; x <= 13; x++)
    for (let z = -13; z <= 13; z++) {
      if (x * x + z * z < 196)
        expect(keys.has(surveyLocal({ x: home.x + x, z: home.z + z }, {}, polar).key)).toBe(true);
    }
});
it('includes partial edge cells and shares the pump coordinate frame across engine shifts', () => {
  const grid = reachableLenses(home, 14, context);
  const keys = new Set(grid.map((cell) => cell.resource.key));
  expect(keys.size).toBe(grid.length);
  for (let x = -14; x <= 14; x += 0.5) {
    for (let z = -14; z <= 14; z += 0.5) {
      if (x * x + z * z > 196) continue;
      expect(keys.has(surveyLocal({ x: home.x + x, z: home.z + z }, {}, context).key)).toBe(true);
    }
  }
  for (const cell of grid) {
    expect(surveyLocal(cell, {}, context)).toEqual(cell.resource);
    expect(
      Math.hypot(
        Math.max(0, Math.abs(cell.x - home.x) - CELL / 2),
        Math.max(0, Math.abs(cell.z - home.z) - CELL / 2)
      )
    ).toBeLessThan(14);
  }
  const shifted = reachableLenses({ ...home, x: home.x - 128 }, 14, {
    ...context,
    engineOrigin: { ...context.engineOrigin, x: context.engineOrigin.x + 128 },
  });
  expect(shifted.map((c) => c.resource)).toEqual(grid.map((c) => c.resource));
});
it('updates only the water readings on depletion and disposes its non-pickable overlay', () => {
  const old = window.terrainManager;
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    let samples = 0;
    window.terrainManager = {
      sampleHeightAtEngine: (x: number) => {
        samples++;
        return { y: x / 10 };
      },
    } as unknown as typeof old;
    const overlay = constructionIce(scene, home, 14, context);
    const mesh = scene.getMeshByName('construction-ice');
    if (!mesh) throw Error('Missing overlay');
    const cells = reachableLenses(home, 14, context);
    const index = cells.findIndex((c) => c.resource.capacity > 0);
    const { key, capacity } = cells[index].resource;
    const offset = (index * mesh.getTotalVertices() * 2) / cells.length;
    const before = samples;
    expect(mesh.isPickable).toBe(false);
    expect(mesh.getTotalIndices()).toBeGreaterThan(0);
    const data = () => mesh.getVerticesData(VertexBuffer.UV2Kind) ?? [];
    overlay.update({ [key]: 1.25 }, key);
    expect(data()[offset]).toBeCloseTo((capacity - 1.25) / MAX_LENS_LITRES);
    expect(data()[offset + 1]).toBe(1);
    overlay.update({ [key]: capacity });
    expect(data()[offset]).toBe(0);
    expect(data()[offset + 1]).toBe(0);
    expect(samples).toBe(before);
    overlay.dispose();
    expect(scene.getMeshByName('construction-ice')).toBeNull();
    expect(scene.getMaterialByName('buried-ice')).toBeNull();
  } finally {
    window.terrainManager = old;
    scene.dispose();
    engine.dispose();
  }
});
