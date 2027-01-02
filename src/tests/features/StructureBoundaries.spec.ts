import { expect, it } from 'vitest';
import { excavationZones } from '@/models/building/ExcavationFootprint';
import { registerPoint } from '@/models/terrain/GeologyRegistration';
import { DOME } from '@/models/biology/Biosphere';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import {
  previewBoundary,
  boundaryTouchesRun,
  projectBoundary,
  siteBoundary,
  structureConflicts,
} from '@/models/building/StructureBoundaries';
import { ROVER_DRIVE } from '@/models/machines/GroundNavigation';
import { newProduction, unitFor } from '@/models/machines/Production';

const origin = { x: 0, z: 0 };
const position = { ...origin, y: 8 };
const rig = BuildRegistry.getById('excavator_01')!;
const candidate = previewBoundary(rig, position, 0);
const site = (id: string, x: number, z = 0, blueprintId = rig.id) => ({
  id,
  blueprintId,
  position: { ...position, x, z },
});

it('reports each clearance conflict in validation order, including unfinished sites', () => {
  const sites = [site('a', -3.3), site('b', 3.3), site('outside', 0, 5)];
  const state = newProduction();
  state.worksites = {
    b: {
      building: { ...sites[1], rotation: { x: 0, y: 0, z: 0, w: 1 }, placedByPlayerId: 'pilot' },
      required: { Iron: 3 },
      delivered: {},
      fill: 0,
    },
  };
  const hits = Array.from(structureConflicts(candidate, sites, state, origin, 1));
  expect(hits.map((h) => h.boundary.id)).toEqual(['a', 'b']);
  expect(hits[0].issue).toContain('Too close');
  expect(hits[1].issue).toContain('blueprint');
  const supported = { ...candidate, foundationId: 'pad' };
  expect(
    Array.from(structureConflicts(supported, [...sites, site('pad', 0)], state, origin, 1))
  ).toEqual([]);
});

it('samples intervening terrain along rotated pad edges, retaining deck height on supported modules', () => {
  const pad = previewBoundary(
    { id: 'terrain_pad_01', foundationFootprint: { shape: 'rectangle', width: 12, depth: 4 } },
    position,
    Math.PI / 2
  );
  const project = ({ x, z }: typeof origin, deck?: number) => ({
    x,
    y: deck ?? (Math.abs(z) < 0.5 ? 3 : 0),
  });
  const ring = projectBoundary(pad, project)!;
  expect(ring.bottom).toBe(3);
  expect(ring.top).toBe(0);
  expect(ring.path.split(' ').length).toBeGreaterThan(28);
  expect(Math.max(...ring.path.split(' ').map((p) => Math.abs(Number(p.split(',')[0]))))).toBe(2);
  expect(projectBoundary({ ...candidate, foundationId: 'pad' }, project)).toMatchObject({
    top: 8,
    bottom: 8,
  });
});

it('uses the occupied contour of a notched custom pad, including its rotation', () => {
  const footprint = {
    shape: 'polygon' as const,
    width: 16,
    depth: 16,
    points: [
      { x: -8, z: -8 },
      { x: 8, z: -8 },
      { x: 8, z: -3 },
      { x: -3, z: -3 },
      { x: -3, z: 8 },
      { x: -8, z: 8 },
    ],
  };
  const pad = { ...site('pad', -2, -2, 'terrain_pad_01'), foundationFootprint: footprint };
  const conflicts = (yaw: number) =>
    Array.from(
      structureConflicts(
        candidate,
        [
          {
            ...pad,
            rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
          },
        ],
        newProduction(),
        origin,
        1
      )
    );
  expect(conflicts(0)).toHaveLength(0);
  expect(conflicts(Math.PI)).toHaveLength(1);
});

it('keeps legal living-dome seams free of warnings', () => {
  const dome = previewBoundary({ id: DOME, footprintRadius: 12 }, position, 0);
  const other = site('dome', 14, 0, DOME);
  const conflicts = (yaw: number) =>
    Array.from(structureConflicts({ ...dome, yaw }, [other], newProduction(), origin, 1));
  expect(conflicts(0)).toHaveLength(0);
  expect(conflicts(Math.PI / 2)[0].issue).toContain('airlocks');
});

it('follows rover motion and the paid size of upgraded tanks', () => {
  const state = newProduction();
  const rover = site('rover', 90, 0, 'hauler_01');
  unitFor(state, rover.id).motion = {
    version: 1,
    phase: 'to-source',
    position: { ...position, x: 101 },
    heading: 0,
    odometer: 0,
    path: [],
    waypoint: 0,
    dockSeconds: 0,
  };
  const live = siteBoundary(rover, state, { x: 100, z: 0 });
  expect(live.position.x).toBeCloseTo(1);
  expect(live.radius).toBe(ROVER_DRIVE.radius);
  const tank = site('tank', 0, 0, 'water_tank_01');
  expect(siteBoundary({ ...tank, upgradeLevel: 2 }, state, origin).radius).toBeCloseTo(
    1.2 * siteBoundary(tank, state, origin).radius
  );
});

it('lets narrow machines share space while protecting rotated corners and authored overhangs', () => {
  const storage = BuildRegistry.getById('storage_depot_01')!;
  const p = { x: 0, y: 0, z: 0 };
  const sites = [{ id: 'box', blueprintId: storage.id, position: { x: 0, y: 0, z: 3.4 } }];
  const check = (yaw: number) =>
    Array.from(
      structureConflicts(previewBoundary(storage, p, yaw), sites, newProduction(), origin, 1)
    );
  expect(check(0)).toHaveLength(0);
  expect(check(Math.PI / 2)).toHaveLength(1);
  const wind = previewBoundary(BuildRegistry.getById('wind_turbine_01')!, p, 0);
  expect(wind.radius).toBeGreaterThan(2.55);
  expect(wind.contours?.[0]).toHaveLength(4);
  const found = previewBoundary(
    { id: 'terrain_pad_01', foundationFootprint: { shape: 'rectangle', width: 18, depth: 4 } },
    p,
    0
  );
  expect(found.radius).toBeCloseTo(Math.hypot(9, 2));
});

it('allows an asset to supply a concave polygon without normalizing it as a paid pad', () => {
  const custom = {
    ...BuildRegistry.getById('storage_depot_01')!,
    placementFootprint: {
      shape: 'polygon' as const,
      width: 3,
      depth: 3,
      points: [
        { x: 0, z: 0 },
        { x: 3, z: 0 },
        { x: 3, z: 1 },
        { x: 1, z: 1 },
        { x: 1, z: 3 },
        { x: 0, z: 3 },
      ],
    },
  };
  const b = previewBoundary(custom, { x: 0, y: 0, z: 0 }, 0);
  expect(b.contours?.[0]).toEqual(custom.placementFootprint.points);
  expect(b.shape).toBeUndefined();
  expect(projectBoundary(b, (p) => ({ x: p.x, y: p.z }))!.d).toContain(' Z');
});

it('keeps preview contours identical to saved-site contours at the same yaw', () => {
  for (const id of ['storage_depot_01', 'refinery_01', 'excavator_01', 'wind_turbine_01']) {
    const bp = BuildRegistry.getById(id)!;
    expect(bp).toBeDefined();
    const yaw = Math.PI / 3;
    const saved = {
      ...site('saved', 0, 0, id),
      rotation: { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) },
    };
    expect(previewBoundary(bp, saved.position, yaw).contours).toEqual(
      siteBoundary(saved, newProduction(), origin).contours
    );
  }
});

it('uses the same narrow rotated boundary to protect connection routes', () => {
  const bp = BuildRegistry.getById('storage_depot_01')!;
  const path = [
    { x: -5, z: 1.6 },
    { x: 5, z: 1.6 },
  ];
  expect(boundaryTouchesRun(previewBoundary(bp, { x: 0, y: 0, z: 0 }, 0), path, 0.1)).toBe(false);
  expect(
    boundaryTouchesRun(previewBoundary(bp, { x: 0, y: 0, z: 0 }, Math.PI / 2), path, 0.1)
  ).toBe(true);
});

it('matches the expanded factory saved by construction, and preserves legacy move bounds', () => {
  const bp = BuildRegistry.getById('industrial_factory_01')!;
  const p = { x: 0, y: 0, z: 0 };
  const modern = { id: 'factory', blueprintId: bp.id, position: p, factoryLayout: 1 as const };
  const legacy = { ...modern, factoryLayout: undefined };
  expect(previewBoundary(bp, p, 0).contours).toEqual(
    siteBoundary(modern, newProduction(), origin).contours
  );
  expect(previewBoundary({ ...bp, placementFactoryLayout: 0 }, p, 0).contours).toEqual(
    siteBoundary(legacy, newProduction(), origin).contours
  );
});

it('matches an expanded factory move preview to its saved occupied contours', () => {
  const bp = BuildRegistry.getById('industrial_factory_01')!;
  const p = { x: 0, y: 0, z: 0 };
  const saved = { id: 'factory', blueprintId: bp.id, position: p, factoryLayout: 1 as const };
  const state = newProduction();
  unitFor(state, saved.id).expanded = 2;
  expect(
    previewBoundary(
      {
        ...bp,
        placementFactoryLayout: 1,
        previewFactoryExpansion: 2,
        foundationFootprint: { shape: 'rectangle', width: 20.8, depth: 14.6 },
      },
      p,
      0
    ).contours
  ).toEqual(siteBoundary(saved, state, origin).contours);
});

it('shows only intersecting planned openings and distinguishes the rig being moved', () => {
  const state = newProduction();
  const base = { x: 100, y: 8, z: 200 };
  const opening = [
    { x: 97, z: 197 },
    { x: 103, z: 197 },
    { x: 103, z: 203 },
    { x: 97, z: 203 },
  ];
  unitFor(state, 'drill').quarryPlan = {
    version: 1,
    id: 'face',
    frame: 'raster',
    registration: registerPoint('face', base, 'raster', 8),
    base,
    surfaceY: 8,
    yaw: 0,
    stageDepth: 6,
    opening,
  };
  const hit = excavationZones(candidate, state, base, 'raster');
  expect(hit).toHaveLength(1);
  expect(hit[0]).toMatchObject({ kind: 'opening', id: 'drill' });
  expect(hit[0].points[0]).toEqual({ x: -3, z: -3 });
  expect(excavationZones(candidate, state, base, 'raster', 'drill')).toEqual([]);
  expect(excavationZones(candidate, state, { ...base, x: 112 }, 'raster')).toEqual([]);
});
