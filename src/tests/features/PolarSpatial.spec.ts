import { Vector3 } from '@babylonjs/core';
import { expect, it } from 'vitest';
import {
  worldPosition,
  localPosition,
  resourcePosition,
  resourceToLocal,
  worldDistance,
  type Point2,
} from '@/models/machines/Spatial';
import {
  projectTerrain,
  unprojectTerrain,
  type TerrainChart,
} from '@/models/terrain/PlanetTopology';
import {
  planGroundRoute,
  segmentClear,
  type GroundEnvironment,
} from '@/models/machines/GroundNavigation';
import { advanceGroundMotion, type GroundMotion } from '@/models/machines/HaulJob';
import {
  advanceProduction,
  groundDeposit,
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionSite,
} from '@/models/machines/Production';
import { surveySite } from '@/models/machines/Irrigation';
import { SurveyMarkerCache } from '@/models/terrain/SurveyMarkerCache';
import { localStorageSites } from '@/models/machines/MaterialAccess';
const geo = (x: number, z: number, chart: TerrainChart = 'north') => ({
  ...unprojectTerrain({ x, z }, chart),
  y: 0,
});
function environment(chart: TerrainChart = 'north'): GroundEnvironment {
  return {
    frame: {
      id: chart,
      project: (p) => projectTerrain(p, chart),
      unproject: (p) => unprojectTerrain(p, chart),
    },
    sample: () => 0,
    obstacles: [],
  };
}
it.each(['north', 'south'] as const)(
  'uses a shared metric for %s cap engine, survey, marker and storage coordinates',
  (chart) => {
    const origin: Point2 = { ...geo(0, chart === 'north' ? 8 : -8, chart), chart };
    const local = { x: 0, y: 0, z: chart === 'north' ? -16 : 16 },
      point = worldPosition({ position: local }, origin);
    expect(point.x).toBeCloseTo(9216, 8);
    const restored = localPosition(point, origin);
    expect(restored.x).toBeCloseTo(local.x, 10);
    expect(restored.z).toBeCloseTo(local.z, 10);
    expect(worldDistance(point, { ...origin }, origin)).toBeCloseTo(16, 8);
    const context = {
      engineOrigin: origin,
      resourceFrame: { version: 1 as const, origin: { x: origin.x, z: origin.z } },
    };
    const spent = { '0,0': 7.5 },
      site = {
        id: 'well',
        blueprintId: 'water_extractor_01',
        position: local,
        globalPosition: point,
      };
    expect(surveySite(site, spent, context).key).toBe(
      surveySite({ ...site, globalPosition: undefined }, spent, context).key
    );
    expect(resourcePosition({ x: 0, z: 0 }, context)).toEqual({ x: 0, z: 0 });
    const cache = new SurveyMarkerCache();
    cache.refresh({ x: 0, z: 0 }, 1, origin, 0, () => ({ y: 0 }), spent, context.resourceFrame);
    expect(cache.points.find((p) => p.key === '0,0')).toMatchObject({ x: 0, z: 0, left: 4.5 });
    expect(
      localStorageSites(
        [{ id: 'store', blueprintId: 'storage_depot_01', position: local, globalPosition: point }],
        { ...origin, y: 0 },
        origin
      )
    ).toHaveLength(1);
  }
);
it.each(['north', 'south'] as const)(
  'routes and moves over the %s pole at physical speed instead of interpolating 180 degrees of longitude',
  (chart) => {
    const env = environment(chart),
      from = geo(0, 8, chart),
      to = geo(0, -8, chart),
      route = planGroundRoute(from, to, env);
    expect(route.status).toBe('ready');
    expect(route.length).toBeCloseTo(16, 8);
    const motion: GroundMotion = {
      position: from,
      path: route.points,
      waypoint: 1,
      heading: 0,
      odometer: 0,
    };
    let result = 'driving';
    for (let step = 0; step < 60 && result !== 'arrived'; step++)
      result = advanceGroundMotion(motion, 1, env);
    expect(result).toBe('arrived');
    expect(projectTerrain(motion.position, chart).z).toBeCloseTo(-8, 8);
    expect(motion.odometer).toBeCloseTo(16, 8);
    expect(
      segmentClear(from, to, {
        ...env,
        obstacles: [{ id: 'pole-station', ...geo(0, 0, chart), radius: 2 }],
      })
    ).toBe(false);
    expect(planGroundRoute(from, to, { ...env, sample: () => null }).status).toBe('unloaded');
  }
);
it('retains the same depleted water lens after cap origin travel', () => {
  const frame = { version: 1 as const, origin: geo(0, 8) },
    a = { ...frame.origin, chart: 'north' as const },
    b = { ...geo(20, -20), chart: 'north' as const };
  const well = geo(0, 8),
    spent = { '0,0': 12 };
  for (const origin of [a, b])
    expect(
      surveySite(
        {
          id: 'well',
          blueprintId: 'water_extractor_01',
          position: localPosition(well, origin),
          globalPosition: well,
        },
        spent,
        { engineOrigin: origin, resourceFrame: frame }
      ).left
    ).toBe(0);
});
it('migrates an old cap vehicle and exhausted quarry once without changing cargo or budgets', () => {
  const state = newProduction(),
    oldOrigin = { x: 1000, z: 100 },
    old = { position: { x: 10, y: 0, z: 0 }, globalPosition: { x: 1010, y: 0, z: 100 } };
  const anchor = projectTerrain(oldOrigin, 'north'),
    current = { ...unprojectTerrain({ x: anchor.x + 10, z: anchor.z }, 'north'), y: 0 };
  const quarry: ProductionSite = {
    id: 'quarry',
    blueprintId: 'excavator_01',
    ...old,
    globalPosition: current,
    legacyCapAnchor: old,
  };
  const rover: ProductionSite = { ...quarry, id: 'rover', blueprintId: 'hauler_01' };
  const key = groundDeposit({ ...quarry, globalPosition: old.globalPosition }, {}).key;
  state.groundSpent[key] = 120;
  const unit = unitFor(state, 'rover');
  unit.cargo = { itemId: 'regolith', quantity: 4, remaining: 0 };
  unit.energyWh = 64;
  unit.motion = {
    version: 1,
    position: old.globalPosition,
    heading: 0,
    odometer: 17,
    path: [],
    waypoint: 0,
    phase: 'to-destination',
    dockSeconds: 2,
  };
  const nav = { engineOrigin: { ...oldOrigin, chart: 'north' as const }, ground: environment() };
  advanceProduction(state, [quarry, rover], () => 0, {}, nav);
  expect(unit.motion.position.x).toBeCloseTo(current.x, 8);
  expect(unit.motion.surfaceFrameVersion).toBe(2);
  expect(unit.energyWh).toBe(64);
  expect(unit.motion.odometer).toBe(17);
  expect(unit.cargo.quantity).toBe(4);
  expect(
    groundDeposit(quarry, state.groundSpent, state.groundCapacity, state.groundAliases)
  ).toMatchObject({ key, capacity: 120, left: 0 });
  const saved = JSON.stringify(state);
  advanceProduction(state, [quarry, rover], () => 0, {}, nav);
  expect(JSON.stringify(state)).toBe(saved);
  expect(restoreProduction(JSON.parse(saved))).toEqual(state);
  expect(() =>
    restoreProduction({
      ...state,
      groundAliases: { 'regolith-v1:0:0': 'regolith-v1:1:0', 'regolith-v1:1:0': 'regolith-v1:0:0' },
    })
  ).toThrow('Cyclic');
});

it('reads Babylon Vector3 accessors when converting a live cap avatar into a resource cell', () => {
  const origin = { x: 30, z: 30, chart: 'north' as const },
    context = {
      engineOrigin: origin,
      resourceFrame: { version: 1 as const, origin: { x: 30, z: 30 } },
    };
  const point = resourcePosition(new Vector3(0, 0, 0), context);
  expect(point.x).toBeCloseTo(0, 8);
  expect(point.z).toBeCloseTo(0, 8);
  const cache = new SurveyMarkerCache();
  cache.refresh(new Vector3(0, 0, 0), 1, origin, 0, () => ({ y: 0 }), {}, context.resourceFrame);
  expect(cache.points.find((p) => p.key === '0,0')?.z).toBeCloseTo(0, 8);
});

it('keeps legacy raster polar-row storage distances finite and distinct before migration', () => {
  const origin = { x: 0, z: 0, chart: 'raster' as const };
  expect(worldDistance({ x: 0, z: 0 }, { x: 301, z: 0 }, origin)).toBe(301);
  expect(worldDistance({ x: 18431, z: 3000 }, { x: 1, z: 3000 }, origin)).toBe(2);
});

it('keeps a ten-metre raster seam pair adjacent even opposite the observer longitude', () => {
  const a = { x: 0, z: 4608 },
    b = { x: -10, z: 4608 };
  for (const x of [0, 9216, 18431])
    expect(worldDistance(a, b, { x, z: 4608, chart: 'raster' })).toBe(10);
});

it.each(['north', 'south', 'raster'] as const)(
  'keeps survey resource-cell outlines in the %s native chart through the inverse transform',
  (chart) => {
    const origin =
      chart === 'raster' ? { x: 18431, z: 4608, chart } : { ...geo(13, -9, chart), chart };
    const context = {
      engineOrigin: origin,
      resourceFrame: { version: 1 as const, origin: { ...origin } },
    };
    const before = JSON.stringify(context);
    for (const point of [
      { x: -24, z: -24 },
      { x: 24, z: 24 },
      { x: 0, z: 0 },
    ]) {
      const resource = resourcePosition(point, context),
        restored = resourceToLocal(resource, context);
      expect(restored.x).toBeCloseTo(point.x, 7);
      expect(restored.z).toBeCloseTo(point.z, 7);
    }
    expect(JSON.stringify(context)).toBe(before);
  }
);
it('retains legacy no-chart water-cell outline offsets', () => {
  const context = {
    engineOrigin: { x: 40, z: 90 },
    resourceFrame: { version: 1 as const, origin: { x: 30, z: 60 } },
  };
  expect(resourceToLocal({ x: 12, z: 34 }, context)).toEqual({ x: 2, z: 4 });
  expect(resourcePosition({ x: 2, z: 4 }, context)).toEqual({ x: 12, z: 34 });
});
