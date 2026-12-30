import { recordFieldSurvey } from '@/services/SurveyOperations';
import {
  scannerFootprint,
  ensureSurveyDevice,
  newSurveyEquipment,
} from '@/models/terrain/SurveyEquipment';
import { createCraftedItem } from '@/models/building/CraftingRecipe';
import { beforeAll, afterEach, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Vector3 } from '@babylonjs/core';
import {
  newExcavation,
  isExcavation,
  type SavedVolumePatch,
} from '@/models/terrain/ExcavationState';
import {
  candidatesNear,
  discoverOre,
  newOreState,
  bankOre,
  claimOre,
  validOreState,
} from '@/models/terrain/UndergroundOre';
import { newProduction, restoreProduction } from '@/models/machines/Production';
import {
  geologyPoint,
  geologyBounds,
  registerSavedGeology,
  registrationInChart,
  geologyDiscoveries,
} from '@/models/terrain/GeologyRegistration';
import { geologyVoids } from '@/models/terrain/GeologyView';
import {
  initVolumeKernel,
  clearVolumeKernelCache,
  buildVolumePatch,
} from '@/models/terrain/VolumeKernel';
import { applyExcavation } from '@/models/terrain/ExcavationOperations';
import { selectOreWorkCursor } from '@/models/terrain/OreWorkPlan';
import { projectTerrain, type TerrainChart } from '@/models/terrain/PlanetTopology';
import WorldManager from '@/models/terrain/WorldManager';
import { oreToEngine } from '@/models/terrain/OreCoordinates';

function patch(x = 32, z = 32, frame: TerrainChart = 'raster'): SavedVolumePatch {
  return {
    key: `${frame}:${x}:${z}`,
    frame,
    chunkX: Math.floor(x / 16),
    chunkZ: Math.floor(z / 16),
    gridX: 0,
    gridZ: 0,
    resolution: 17,
    origin: { x, y: -32, z },
    width: 8,
    depth: 8,
    nx: 9,
    nz: 9,
    heights: Array(81).fill(0),
    cuts: [{ id: 'old-paid-cut', center: { x: x + 4, y: -1, z: z + 4 }, radius: 3 }],
  };
}
beforeAll(async () =>
  initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')))
);
afterEach(() => {
  clearVolumeKernelCache();
  WorldManager.initialize(new Vector3(9216, 0, 4608));
});

it('migrates the retained funded colony with all 41 reserves, 11 caves, machine stock and accounts intact', () => {
  const input = JSON.parse(readFileSync('src/tests/fixtures/geology-paid-legacy.json', 'utf8'));
  const before = structuredClone(input),
    migrated = restoreProduction(input);
  expect(Object.keys(migrated.ore!.deposits)).toHaveLength(41);
  expect(Object.keys(migrated.excavation!.patches)).toHaveLength(11);
  expect(withoutRegistration(migrated)).toEqual(before);
  expect(migrated.ore!.deposits['ore-v1:raster:0:1'].spent).toBe(48);
  expect(migrated.ore!.deposits['ore-v1:raster:1:1'].spent).toBe(18);
  expect(JSON.stringify(restoreProduction(JSON.parse(JSON.stringify(migrated))))).toBe(
    JSON.stringify(migrated)
  );
});
function legacy(frame: TerrainChart = 'raster', z = 32) {
  const state = newProduction(),
    p = patch(32, z, frame);
  state.excavation = {
    ...newExcavation(),
    patches: { [p.key]: p },
    removedVolume: 17.25,
    manualRemainder: 1.25,
    autoOrdinal: { 'paid-workface': 19 },
    autoRemainder: { 'paid-workface': 2.5 },
    manualReadyAt: 123456,
  };
  state.ore = discoverOre(
    newOreState(),
    candidatesNear({ x: 36, y: -6, z: z + 4 }, 24, () => 0, frame)
  );
  const deposit = Object.values(state.ore.deposits)[0];
  bankOre(state.ore, deposit.id, 10);
  claimOre(state.ore, deposit.id, 3);
  state.ore.delivered.iron_ore = 9;
  return state;
}
function withoutRegistration<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (k, v) => (k === 'registration' ? undefined : v)));
}

it.each(['raster', 'north', 'south'] as const)(
  'registers old %s saves once without changing cuts, heights, IDs, depletion or accounts',
  (frame) => {
    const old = legacy(frame),
      original = structuredClone(old),
      migrated = restoreProduction(structuredClone(old));
    expect(withoutRegistration(migrated)).toEqual(original);
    expect(
      Object.values(migrated.excavation!.patches).every((p) => p.registration?.version === 1)
    ).toBe(true);
    expect(Object.values(migrated.ore!.deposits).every((p) => p.registration?.version === 1)).toBe(
      true
    );
    const once = JSON.stringify(migrated);
    for (let i = 0; i < 4; i++)
      expect(JSON.stringify(restoreProduction(JSON.parse(once)))).toBe(once);
    expect(isExcavation(migrated.excavation)).toBe(true);
    expect(validOreState(migrated.ore)).toBe(true);
  }
);
it('keeps connected sector edges and local cave dimensions identical in all charts', () => {
  const state = legacy(),
    a = Object.values(state.excavation!.patches)[0],
    b = patch(40);
  state.excavation!.patches[b.key] = b;
  registerSavedGeology(state);
  expect(a.registration!.id).toBe(b.registration!.id);
  for (const frame of ['north', 'south', 'raster'] as const) {
    const edge = { x: 40, y: -5, z: 36 };
    expect(geologyPoint(edge, a, frame)).toEqual(geologyPoint(edge, b, frame));
    const p = geologyPoint({ x: 33, y: -5, z: 34 }, a, frame),
      q = geologyPoint({ x: 38, y: -9, z: 39 }, a, frame);
    expect(Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z)).toBeCloseTo(Math.sqrt(66), 10);
  }
});
it.each(['north', 'south'] as const)(
  'makes legacy raster deposits reachable in the %s chart without changing a reserve',
  (frame) => {
    const state = legacy('raster', frame === 'north' ? 32 : 9184);
    registerSavedGeology(state);
    const deposit = Object.values(state.ore!.deposits)[0],
      original = JSON.stringify(state.ore);
    WorldManager.initialize(
      new Vector3(deposit.registration!.geographic.x, 0, deposit.registration!.geographic.z)
    );
    expect(WorldManager.terrainChart).toBe(frame);
    const p = oreToEngine(deposit)!;
    expect(Math.hypot(p.x, p.z)).toBeLessThan(48);
    WorldManager.initialize(new Vector3(9000, 0, 4608));
    expect(oreToEngine(deposit)).not.toBeNull();
    expect(JSON.stringify(state.ore)).toBe(original);
  }
);
it('never creates a fresh chart vein over a saved exhausted worksite', () => {
  const state = legacy();
  registerSavedGeology(state);
  const known = Object.values(state.ore!.deposits)[0];
  known.spent = 48;
  state.ore!.loose[known.id] = 0;
  const center = geologyPoint(known.center, known, 'north');
  const fresh = candidatesNear(center, 24, () => 0, 'north');
  expect(fresh.length).toBeGreaterThan(0);
  const accepted = geologyDiscoveries(state, fresh);
  expect(accepted.some((d) => Math.hypot(d.center.x - center.x, d.center.z - center.z) < 24)).toBe(
    false
  );
  expect(known.spent).toBe(48);
});
it('rejects damaged and future registration metadata without resetting the save', () => {
  const state = legacy();
  registerSavedGeology(state);
  for (const value of [2, NaN]) {
    const copy = structuredClone(state);
    Object.values(copy.excavation!.patches)[0].registration!.version = value as 1;
    expect(() => restoreProduction(copy)).toThrow();
  }
  const copy = structuredClone(state);
  Object.values(copy.ore!.deposits)[0].registration!.geographic.x = Infinity;
  expect(() => restoreProduction(copy)).toThrow();
});
it('subtracts old registered air from a new chart native surface and pays nothing for cutting that air', () => {
  const state = legacy();
  registerSavedGeology(state);
  const source = Object.values(state.excavation!.patches)[0];
  const center = geologyPoint(source.cuts[0].center, source, 'north');
  const target = {
    ...patch(center.x - 4, center.z - 4, 'north'),
    key: 'north-view',
    cuts: [],
    registration: registrationInChart(source.registration!, 'north'),
  };
  const voids = geologyVoids(state.excavation, target, 'north', () => 0);
  expect(voids.length).toBe(1);
  expect(buildVolumePatch(target, voids).volume).toBeLessThan(buildVolumePatch(target).volume - 20);
  const result = applyExcavation(
    state.excavation!,
    [target],
    { id: 'air-again', center, radius: 2 },
    true,
    [],
    () => voids
  );
  expect(result.removedVolume).toBeLessThan(1e-6);
  expect(result.regolith).toBe(0);
  expect(result.state).toBe(state.excavation);
});

it('keeps an old mouth open when destination native triangles are higher than the archived top', () => {
  const state = legacy();
  registerSavedGeology(state);
  const source = Object.values(state.excavation!.patches)[0];
  const center = geologyPoint(source.cuts[0].center, source, 'north');
  const target = { ...patch(center.x - 4, center.z - 4, 'north'), key: 'higher-native', cuts: [] };
  const voids = geologyVoids(state.excavation, target, 'north', () => 0);
  const base = buildVolumePatch(target, voids).volume;
  const high = buildVolumePatch({ ...target, heights: Array(81).fill(1) }, voids).volume;
  expect(high - base).toBeLessThan(63);
  expect(JSON.stringify(source.heights)).toBe(JSON.stringify(Array(81).fill(0)));
});

it('partitions coincident historical ore bodies so one newly removed cubic metre is never credited twice', () => {
  const source = { ...patch(), cuts: [] },
    state = newExcavation(),
    center = { x: 36, y: -4, z: 36 };
  const regions = [
    { id: 'old-raster', center, radius: 3 },
    { id: 'old-cap', center, radius: 3 },
  ];
  const result = applyExcavation(
    state,
    [source],
    { id: 'physical-cut', center, radius: 2 },
    false,
    regions,
    () => [],
    true
  );
  expect(result.removedRegions['old-raster']).toBeCloseTo(result.removedVolume, 5);
  expect(result.removedRegions['old-cap']).toBeLessThan(1e-6);
  expect(result.regolithVolume).toBeLessThan(1e-5);
  const repeat = applyExcavation(
    result.state,
    [source],
    { id: 'same-air', center, radius: 2 },
    false,
    regions,
    () => [],
    true
  );
  expect(repeat.removedVolume).toBeLessThan(1e-6);
});

it('adapts a cave to a varying destination top without changing its excavated volume or old height snapshot', () => {
  const source = patch(),
    target = {
      ...source,
      key: 'view',
      cuts: [],
      heights: source.heights.map((h, i) => h + (i % 9) * 0.5),
    };
  const before = JSON.stringify(source);
  const original =
    buildVolumePatch({ ...source, cuts: [] }).volume - buildVolumePatch(source).volume;
  const removed =
    buildVolumePatch(target).volume -
    buildVolumePatch(target, [
      { patch: source, origin: source.origin, angle: 0, targetHeights: target.heights },
    ]).volume;
  expect(removed).toBeCloseTo(original, 4);
  expect(JSON.stringify(source)).toBe(before);
});

it('resumes separate access scans when moving between charts without deleting the original cursor', () => {
  const unit: {
    oreCursor: number;
    oreCursorFrame?: 'raster' | 'north' | 'south';
    oreCursors?: Partial<Record<'raster' | 'north' | 'south', number>>;
  } = { oreCursor: 37 };
  selectOreWorkCursor(unit, { frame: 'raster' }, 'north');
  expect(unit.oreCursor).toBe(0);
  expect(unit.oreCursors!.raster).toBe(37);
  unit.oreCursor = 11;
  selectOreWorkCursor(unit, { frame: 'raster' }, 'raster');
  expect(unit.oreCursor).toBe(37);
  expect(unit.oreCursors!.north).toBe(11);
  selectOreWorkCursor(unit, { frame: 'raster' }, 'north');
  expect(unit.oreCursor).toBe(11);
});
it('keeps new cross-chart cuts as additional canonical records and preserves them when returning/reloading', () => {
  const state = legacy();
  registerSavedGeology(state);
  const source = Object.values(state.excavation!.patches)[0];
  const center = geologyPoint(source.cuts[0].center, source, 'north');
  const target = {
    ...patch(center.x - 4, center.z - 4, 'north'),
    key: 'north-new',
    cuts: [],
    registration: registrationInChart(source.registration!, 'north'),
  };
  const old = JSON.stringify(source),
    before = state.excavation!.removedVolume;
  const result = applyExcavation(
    state.excavation!,
    [target],
    { id: 'new-paid-cut', center: { ...center, y: -4 }, radius: 2 },
    true,
    [],
    (p) => geologyVoids(state.excavation, p, 'north', () => 0)
  );
  expect(result.removedVolume).toBeGreaterThan(0);
  state.excavation = result.state;
  expect(JSON.stringify(state.excavation.patches[source.key])).toBe(old);
  expect(state.excavation.removedVolume).toBeCloseTo(before + result.removedVolume, 10);
  const views = geologyVoids(state.excavation, source, 'raster', () => 0);
  expect(views.some((v) => v.patch.key === 'north-new')).toBe(true);
  expect(buildVolumePatch(source, views).volume).toBeLessThan(buildVolumePatch(source).volume);
  expect(withoutRegistration(restoreProduction(JSON.parse(JSON.stringify(state))))).toEqual(
    withoutRegistration(state)
  );
});

it.each(['north', 'south'] as const)(
  'field scans in %s cannot generate replacement ore over a paid migrated worksite',
  (chart) => {
    const oldManager = window.terrainManager;
    try {
      const state = legacy('raster', chart === 'north' ? 32 : 9184);
      registerSavedGeology(state);
      const known = Object.values(state.ore!.deposits)[0];
      known.spent = 48;
      state.ore!.loose[known.id] = 0;
      WorldManager.initialize(
        new Vector3(known.registration!.geographic.x, 0, known.registration!.geographic.z)
      );
      window.terrainManager = { sampleHeightAtEngine: () => ({ y: 0 }) } as any;
      const item = {
        ...createCraftedItem('scanner'),
        stackId: 'migration-scanner',
        position: { type: 'inventory' as const, index: 0 },
      };
      state.surveyEquipment = ensureSurveyDevice(newSurveyEquipment(), [item], item.stackId);
      const center = geologyPoint(known.center, known, chart),
        fp = scannerFootprint('Nearby', { ...center, y: 0 }, undefined, chart);
      const original = structuredClone(state);
      const colony = {
        range: 1,
        activeCore: 'Standard',
        data: {
          spent: {},
          waterFrame: { version: 1 as const, origin: WorldManager.getSpatialOrigin() },
        },
      };
      recordFieldSurvey(state, fp, item.stackId, 'scanner', colony);
      recordFieldSurvey(state, fp, item.stackId, 'scanner', colony);
      for (const [id, deposit] of Object.entries(original.ore!.deposits))
        expect(state.ore!.deposits[id]).toEqual(deposit);
      expect(state.excavation).toEqual(original.excavation);
      expect(state.ore!.loose[known.id]).toBe(0);
      for (const d of Object.values(state.ore!.deposits))
        if (!original.ore!.deposits[d.id])
          expect(Math.hypot(d.center.x - center.x, d.center.z - center.z)).toBeGreaterThanOrEqual(
            24
          );
      const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
      expect(restored.ore).toEqual(state.ore);
    } finally {
      window.terrainManager = oldManager;
    }
  }
);
