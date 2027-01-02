import { describe, expect, it, vi } from 'vitest';
import { NullEngine, Scene } from '@babylonjs/core';
import { snapBuildPoint } from '@/models/building/BuildGrid';
import { resourcePosition, resourceToLocal, type SpatialContext } from '@/models/machines/Spatial';
import { snapRoad } from '@/models/building/RoadLayout';
import { buildGrid } from '@/services/BuildGrid';

describe('regional build grid', () => {
  it.each([
    {
      engineOrigin: { x: -560, z: 832 },
      resourceFrame: { version: 1, origin: { x: -608, z: 796 } },
    },
    {
      engineOrigin: { x: 9215, z: 4000, chart: 'raster' },
      resourceFrame: { version: 1, origin: { x: -9215, z: 4000 } },
    },
    {
      engineOrigin: { x: 300, z: 800, chart: 'north' },
      resourceFrame: { version: 1, origin: { x: 300, z: 800 } },
    },
  ] as SpatialContext[])(
    'snaps in the water frame without changing the input or height',
    (context) => {
      const p = { ...resourceToLocal({ x: 7.1, z: -8.2 }, context), y: 7 };
      const before = { ...p };
      const snapped = snapBuildPoint(p, context);
      expect(resourcePosition(snapped, context).x, JSON.stringify(context)).toBeCloseTo(6, 5);
      expect(resourcePosition(snapped, context).z).toBeCloseTo(-9, 5);
      expect(snapped.y).toBe(7);
      expect(p).toEqual(before);
      expect(snapBuildPoint(snapped, context).x).toBeCloseTo(snapped.x, 8);
      expect(snapBuildPoint(snapped, context).z).toBeCloseTo(snapped.z, 8);
    }
  );
  it('gives an existing off-grid road junction priority over the grid', () => {
    const grid = vi.fn((p: { x: number; z: number }) => ({
      x: Math.round(p.x / 3) * 3,
      z: Math.round(p.z / 3) * 3,
    }));
    const net = { nodes: [{ id: 'existing', x: 1.5, y: 0, z: 1.5 }], edges: [] };
    expect(snapRoad(net, { x: 2, z: 2 }, undefined, grid)).toEqual({ x: 1.5, z: 1.5 });
    expect(grid).not.toHaveBeenCalled();
    expect(snapRoad(net, { x: 22.4, z: 23.1 }, undefined, grid)).toEqual({ x: 21, z: 24 });
  });
  it('drapes once, changes minor lines without resampling, refreshes after edits and disposes', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    const ground = {
      uniqueId: 1,
      metadata: { terrainNormalRevision: 0 },
      position: { x: 0, y: 0, z: 0 },
    };
    const sample = vi.fn((x: number, z: number) => ({ y: (x + z) / 10 }));
    vi.stubGlobal('terrainManager', {
      loadedChunks: new Map([['0_0', { getMesh: () => ground, isFullyReady: () => true }]]),
      sampleHeightAtEngine: sample,
    });
    try {
      const guide = buildGrid(
        scene,
        { x: 0, z: 0 },
        { engineOrigin: { x: 0, z: 0 }, resourceFrame: { version: 1, origin: { x: 0, z: 0 } } }
      );
      guide.update(false);
      const mesh = scene.getMeshByName('build-grid')!;
      const count = sample.mock.calls.length;
      expect(count).toBeGreaterThan(0);
      expect(mesh.getTotalVertices()).toBeLessThan(12000);
      expect(mesh.getTotalIndices()).toBeGreaterThan(0);
      expect(mesh.isPickable).toBe(false);
      guide.update(true);
      expect(sample).toHaveBeenCalledTimes(count);
      ground.metadata.terrainNormalRevision++;
      guide.update(true);
      expect(sample).toHaveBeenCalledTimes(count * 2);
      guide.dispose();
      expect(scene.getMeshByName('build-grid')).toBeNull();
      expect(scene.getMaterialByName('Build guides')).toBeNull();
    } finally {
      scene.dispose();
      engine.dispose();
      vi.unstubAllGlobals();
    }
  });
});
