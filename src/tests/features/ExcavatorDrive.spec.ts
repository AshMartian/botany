import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { openDB } from 'idb';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it } from 'vitest';
import {
  compassHeading,
  deploymentIssue,
  driveIssue,
  driveTracks,
  type DriveGround,
  type TrackMotion,
} from '@/models/machines/ExcavatorDrive';
import { newProduction, unitFor } from '@/models/machines/Production';
import { setQuarryOrder } from '@/models/machines/QuarryOrders';
import { setManualFreight } from '@/models/machines/FreightOrders';
import { newExcavation } from '@/models/terrain/ExcavationState';
import { saveMovedExcavator, useBuildingStore } from '@/stores/buildingStore';

const rig = {
  id: 'crawler',
  blueprintId: 'excavator_01',
  placedByPlayerId: 'driver',
  position: { x: 5, y: 2, z: 12 },
  globalPosition: { x: 2005, y: 2, z: 312 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  paidMaterials: { Iron: 3, Wire: 2, Regolith: 2 },
};
function tracks(): TrackMotion {
  return { position: { x: 0, y: 0, z: 0 }, heading: 0, pitch: 0, roll: 0, speed: 0, blocked: '' };
}
function road(): DriveGround {
  return {
    clear: () => true,
    clearInfrastructure: () => true,
    drive: { obstacles: [], sample: () => 0 },
  };
}
const forward = { throttle: 1, turn: 0, brake: false };

it('reports headings in the same north-through-east convention as drill targeting', () => {
  expect([0, Math.PI / 2, Math.PI, -Math.PI / 2, 5 * Math.PI].map(compassHeading)).toEqual([
    180, 90, 0, 270, 0,
  ]);
});

it('can pivot in place, reverse, brake immediately and never skip a frame stall', () => {
  const motion = tracks();
  const ground = road();
  driveTracks(motion, forward, 9, ground);
  expect(motion.position.z).toBeGreaterThan(0);
  expect(motion.position.z).toBeLessThan(0.1);
  driveTracks(motion, { ...forward, brake: true }, 0.1, ground);
  expect(motion.speed).toBe(0);
  const stopped = motion.position;
  for (let i = 0; i < 11; ++i)
    driveTracks(motion, { throttle: 0, turn: 1, brake: false }, 0.1, ground);
  expect(motion.heading).toBeCloseTo(Math.PI / 2, 1);
  expect(motion.position).toEqual(stopped);
  driveTracks(motion, { ...forward, throttle: -1 }, 0.15, ground);
  expect(motion.position.x).toBeLessThan(0);
  driveTracks(motion, forward, 0.15, ground, 0);
  expect(motion.speed).toBe(0);
});

it('stops at obstacles, unloaded terrain edges, quarry lips and protected runs', () => {
  const obstacles = road(),
    edge = road(),
    pit = road(),
    belt = road();
  obstacles.drive.obstacles = [{ id: 'depot', x: 0, z: 4, radius: 1 }];
  edge.drive.sample = (p) => (p.z > 2 ? null : 0);
  pit.drive.sample = (p) => (p.z > 2 ? -5 : 0);
  belt.clearInfrastructure = (p) => p.z < 1;
  for (const ground of [obstacles, edge, pit, belt]) {
    const motion = tracks();
    for (let i = 0; i < 24; i++) driveTracks(motion, forward, 0.1, ground);
    expect(motion.speed).toBe(0);
    expect(motion.blocked).not.toBe('');
    expect(motion.position.z).toBeGreaterThan(0.8);
    expect(motion.position.z).toBeLessThan(1.12);
    const z = motion.position.z;
    driveTracks(motion, { ...forward, throttle: -1 }, 0.1, ground);
    expect(motion.position.z).toBeLessThan(z);
  }
});

it('requires a stable footprint and intact supporting column even above a tunnel roof', () => {
  const p = tracks().position,
    state = newProduction(),
    ground = road();
  expect(deploymentIssue(p, ground, state)).toBe('');
  ground.drive.sample = (p) => p.x * 0.25;
  expect(deploymentIssue(p, ground, state)).toContain('flatter');
  state.excavation = newExcavation();
  state.excavation.patches.sector = {
    chunkX: 0,
    chunkZ: 0,
    gridX: 0,
    gridZ: 0,
    resolution: 128,
    key: 'sector',
    origin: { x: -4, y: -12, z: -4 },
    width: 8,
    depth: 8,
    nx: 2,
    nz: 2,
    heights: Array(9).fill(0),
    cuts: [{ id: 'cut', center: { x: 0, y: -8, z: 0 }, radius: 1.2 }],
  };
  expect(deploymentIssue(p, road(), state)).toContain('excavated');
  expect(deploymentIssue({ ...p, x: 5 }, road(), state)).toBe('');
});

it('preserves connected home freight and ore orders during local movement', () => {
  const state = newProduction();
  const unit = unitFor(state, rig.id);
  unit.stock.regolith = 32;
  expect(driveIssue(rig, state)).toBe('');
  unit.oreDepositId = 'vein';
  expect(driveIssue(rig, state)).toBe('');
  delete unit.oreDepositId;
  const truck = unitFor(state, 'truck');
  truck.manualRoute = { sourceId: rig.id, destinationId: 'depot', itemId: 'regolith' };
  expect(driveIssue(rig, state)).toBe('');
  delete truck.manualRoute;
  state.lines = [
    {
      id: 'line',
      from: rig.id,
      to: 'mill',
      kind: 'belt',
      item: 'regolith',
      reserve: 0,
      fast: false,
      bends: [],
      paused: true,
      sections: 2,
      progress: 0,
    },
  ];
  expect(driveIssue(rig, state)).toBe('');
  unit.drill = { phase: 'return', travel: 1, item: 'iron_ore' };
  expect(driveIssue(rig,state)).toContain('return home');
});

it('writes a single anchor after validation and never restores a removed or stale rig', async () => {
  setActivePinia(createPinia());
  await useBuildingStore().initializeBuildingStore();
  const db = await openDB('game-buildings'),
    store = 'placed-structures';
  await db.put(store, rig);
  await db.put(store, { ...rig, id: 'replacement', replacesQuarryId: rig.id });
  const moved = {
    position: { ...rig.position, x: 11 },
    globalPosition: { ...rig.globalPosition, x: 2011 },
    rotation: rig.rotation,
  };
  const save = () => saveMovedExcavator(rig, moved, () => null);
  await expect(saveMovedExcavator(rig, moved, () => 'Stop blocked')).rejects.toThrow(
    'Stop blocked'
  );
  expect(await db.get(store, rig.id)).toEqual(rig);
  expect((await db.get(store, 'replacement')).replacesQuarryId).toBe(rig.id);
  expect(await save()).toBe('replacement');
  expect((await db.get(store, 'replacement')).replacesQuarryId).toBeUndefined();
  const fresh = newProduction();
  setManualFreight(unitFor(fresh, 'truck'), {
    sourceId: rig.id,
    destinationId: 'storage',
    itemId: 'regolith',
  });
  setQuarryOrder(
    fresh,
    [
      ...(await db.getAll(store)),
      { ...rig, id: 'truck', blueprintId: 'hauler_01' },
      { ...rig, id: 'storage', blueprintId: 'storage_depot_01' },
    ],
    rig.id,
    ['truck'],
    0
  );
  expect(fresh.quarries?.orders[0].sourceId).toBe(rig.id);
  expect(await db.get(store, rig.id)).toEqual({ ...rig, ...moved, anchorVersion: 2 });
  await expect(save()).rejects.toThrow('moved');
  await db.delete(store, rig.id);
  await expect(save()).rejects.toThrow('removed');
  expect(await db.get(store, rig.id)).toBeUndefined();
  db.close();
});

it('deploys a planned quarry rig on a stable descent while rejecting rough gaps and steep faces', () => {
  const p = { x: 0, y: -12, z: 10 },
    state = newProduction(),
    ground = road();
  ground.drive.sample = (q) => -12 - (q.z - 10) * 0.32;
  expect(deploymentIssue(p, ground, state, true)).toBe('');
  expect(deploymentIssue(p, ground, state)).not.toBe('');
  ground.drive.sample = (q) => -12 - (q.z - 10) * 0.6;
  expect(deploymentIssue(p, ground, state, true)).not.toBe('');
  ground.drive.sample = (q) => (q.x > 1 ? null : -12);
  expect(deploymentIssue(p, ground, state, true)).toMatch(/loaded/i);
});
