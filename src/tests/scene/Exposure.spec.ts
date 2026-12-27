import { describe, it, expect, vi } from 'vitest';
import { NullEngine, PBRMaterial, Scene, MaterialDefines } from '@babylonjs/core';
import { depositedDust, exposureTile, EXPOSURE_SIZE } from '@/models/scene/ExposureTile';
import { Cladding } from '@/models/scene/Cladding';
import { detailSurface, setSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { createBuildingModel } from '@/models/building/BuildingModel';
import Prefabs from '@/models/scene/Prefabs';

describe('Surface exposure', () => {
  it('keeps the damage map sparse, with a shallow shoulder around the cut', () => {
    const tile = exposureTile();
    expect(tile).toBe(exposureTile());
    expect(tile.length).toBe(EXPOSURE_SIZE ** 2 * 4);
    const tones = Array.from({ length: 4 }, () => new Set<number>());
    let cut = 0,
      shoulder = 0;
    for (let k = 0; k < tile.length; k += 4) {
      for (let c = 0; c < 4; c++) tones[c].add(tile[k + c]);
      const a = tile[k + 3];
      if (a > 150) cut++;
      else if (a > 8) shoulder++;
    }
    for (const set of tones) expect(set.size).toBeGreaterThan(150);
    expect(cut).toBeGreaterThan(1000);
    expect(cut).toBeLessThan(EXPOSURE_SIZE ** 2 * 0.05);
    expect(shoulder).toBeGreaterThan(cut);
  });
  it('accumulates and clears dust continuously at the same rate across frame rates', () => {
    function settle(initial: number, dust: number, frames: number) {
      let value = initial;
      for (let i = 0; i < frames; i++) value = depositedDust(value, dust, 0, 0.2, 4000 / frames);
      return value;
    }
    const storm = settle(0.2, 1, 120);
    expect(storm).toBeCloseTo(settle(0.2, 1, 240), 8);
    expect(storm).toBeGreaterThan(0.6);
    expect(settle(storm, 0, 240)).toBeLessThan(storm);
    expect(depositedDust(0.2, 1, 0, 0, 30000)).toBeLessThan(0.26);
    expect(depositedDust(undefined, 0.7, 1, 0, 16)).toBeLessThan(
      depositedDust(undefined, 0.7, 0, 0, 16)
    );
  });
  it('uses a single shared exposure tile and keeps glazing clear of road and metal damage', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    try {
      for (const finish of [
        'route',
        'fixedGlass',
        'glazing',
        'cladding',
        'paving',
        'utility',
        'casting',
        'biomass',
        'fitting',
      ] as const) {
        const m = new PBRMaterial(finish, scene);
        detailSurface(m, finish);
        const plugin = m.pluginManager?.getPlugin('Cladding');
        if (!(plugin instanceof Cladding)) throw Error(finish);
        const defs = Object.assign(new MaterialDefines(), {
          TT_CLADDING: false,
          TT_ROUTE: false,
          TT_GLAZING: false,
        });
        plugin.prepareDefines(defs);
        expect(defs.TT_CLADDING).toBe(false);
        setSurfaceQuality(scene, 'high');
        plugin.prepareDefines(defs);
        expect(defs.TT_CLADDING).toBe(true);
        expect(defs.TT_ROUTE).toBe(finish === 'route');
        expect(defs.TT_GLAZING).toBe(['glazing', 'fixedGlass'].includes(finish));
        setSurfaceQuality(scene, 'low');
        m.dispose(false, true);
      }
      const maps = scene.textures.filter((t) => t.name.startsWith('Oxidation,'));
      expect(maps).toHaveLength(1);
      expect(maps[0].getInternalTexture()).toBeTruthy();
    } finally {
      engine.dispose();
    }
  });
  it('covers every registered building including the procedural fallback', async () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    const load = vi.spyOn(Prefabs, 'loadAssetContainer').mockResolvedValue(null);
    try {
      const missing: string[] = [];
      for (const bp of BuildRegistry.getAllBlueprints()) {
        const root = await createBuildingModel(bp, 'placed_' + bp.id, scene);
        if (!root.getChildMeshes().some((m) => m.material?.pluginManager?.getPlugin('Cladding')))
          missing.push(bp.id);
        root.dispose(false, false);
      }
      expect(missing).toEqual([]);
    } finally {
      load.mockRestore();
      engine.dispose();
    }
  });
});
