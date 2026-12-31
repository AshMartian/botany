import { expect, it } from 'vitest';
import { DOME } from '@/models/biology/Biosphere';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import {
  previewBoundary,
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
  const sites = [site('a', -4.5), site('b', 4.5), site('outside', 0, 5)];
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
  expect(hits[0].issue).toContain('move 0.5 m away');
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
