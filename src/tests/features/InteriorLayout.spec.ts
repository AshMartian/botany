import { expect, it } from 'vitest';
import { copyPlan, planIssue, presetPlan, snapshotPlan } from '@/models/building/FloorPlan';
import {
  adaptInterior,
  blockedBays,
  firstInterior,
  interiorIssue,
  layoutIssue,
  roomKit,
  wallFrom,
  type Interior,
} from '@/models/building/InteriorLayout';

const court = presetPlan().floors[0];
it('converts existing rooms into editable partitions with usable lift and future doors', () => {
  for (const style of ['Court', 'Spire', 'Wing'])
    for (const floor of presetPlan(style).floors) {
      const layout = firstInterior(floor);
      expect(layout.items.length).toBeGreaterThan(2);
      expect(interiorIssue(floor, layout)).toBe('');
    }
});
it('rejects walls that cross reserved doorways or leave inaccessible space', () => {
  const wall = wallFrom({ x: -6, z: -2 }, { x: -2, z: -2 });
  const layout: Interior = { walls: [wall, { ...wall, axis: 'z', x: -2, z: -6 }], items: [] };
  expect(interiorIssue(court, layout)).toMatch(/Reconnect/);
  expect(blockedBays(court, layout)).toEqual(new Set([6]));
  layout.walls[0].door = 2;
  expect(interiorIssue(court, layout)).toBe('');
  layout.walls.push({ x: -4, z: -2, axis: 'z', length: 2 });
  expect(interiorIssue(court, layout)).toMatch(/away from a door/);
  layout.walls.pop();
  layout.walls[0].length = 3;
  expect(interiorIssue(court, layout)).toMatch(/4 m/);
});
it('locates an isolated pocket behind furnishings and clears it after moving the table', () => {
  const layout = roomKit(court, firstInterior(court), 6, 'L');
  if (!layout) throw Error('kit unavailable');
  const table = { kind: 'table' as const, x: -4, z: -4, turn: 0 };
  layout.items.push(table);
  expect(layoutIssue(court, layout)).toBe('');
  expect(blockedBays(court, layout)).toEqual(new Set([6]));
  table.x = -4.5;
  expect(interiorIssue(court, layout)).toBe('');
});
it('checks rotation, bays, item collisions and wall placements on the rendered grid', () => {
  const layout: Interior = { items: [{ kind: 'sofa', turn: 0, x: 4, z: 5.25 }], walls: [] };
  expect(layoutIssue(court, layout)).toBe('');
  layout.items[0].turn = 1;
  expect(layoutIssue(court, layout)).toMatch(/inside/);
  layout.items[0].turn = 0;
  layout.items.push({ kind: 'locker', turn: 0, x: 4, z: 5 });
  expect(layoutIssue(court, layout)).toMatch(/Another/);
  layout.items[1].z = 0;
  layout.items[1].x = 5.25;
  expect(layoutIssue(court, layout)).toMatch(/doorway/);
  layout.items[1].x = 0;
  expect(layoutIssue(court, layout)).toMatch(/lift/);
  layout.items.pop();
  layout.walls = [{ x: -2, z: -2, axis: 'x', length: 4 }];
  expect(layoutIssue(court, layout)).toMatch(/lift/);
});
it('applies room kits as independent furniture and preserves edits when painting another bay', () => {
  const original = firstInterior(court);
  for (const kit of ['L', 'B', 'G', 'W'] as const) {
    const next = roomKit(court, original, 6, kit);
    if (!next) throw Error('kit unavailable');
    expect(next.items.length).toBe(original.items.length + 2);
    expect(interiorIssue(court, next)).toBe('');
    const edited = adaptInterior(court.slice(0, 18) + '.' + court.slice(19), next, 18);
    expect(edited.items.slice(-3)).toEqual(next.items.slice(-3));
  }
});
it('round trips custom levels independently, including an explicitly empty room', () => {
  const plan = presetPlan();
  plan.interiors = { 0: firstInterior(court), 1: { items: [], walls: [] } };
  const saved = copyPlan(plan);
  expect(saved).toEqual(plan);
  plan.interiors[0].items[0].x = Infinity;
  expect(saved).not.toEqual(plan);
  expect(copyPlan(plan)).toBeUndefined();
  expect(planIssue({ ...presetPlan(), interiors: { 4: firstInterior(court) } })).toMatch(/Invalid/);
  expect(snapshotPlan(plan)).toEqual(plan);
});

it('saves an open landing but rejects removing a commissioned storey', async () => {
  const { createPinia, setActivePinia } = await import('pinia');
  const { useBuildingStore } = await import('@/stores/buildingStore');
  const { useProductionStore } = await import('@/stores/productionStore');
  setActivePinia(createPinia());
  const store = useBuildingStore();
  store.placedBuildings = ['a', 'b'].map((id, i) => ({
    id,
    blueprintId: 'residential_tower_01',
    floorPlan: presetPlan('Spire'),
    placedByPlayerId: 'self',
    position: { x: i * 30, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  }));
  useProductionStore().data.transitPlans = [
    { from: 'b', to: 'a', kind: 'tube', levelA: 3, levelB: 3, rise: 0, roadLift: 0 },
  ];
  const draft = presetPlan('Spire');
  draft.floors.length = 2;
  expect(await store.remodel('a', draft)).toBe(false);
  expect(store.placementError).toMatch(/floor 4 landing/);
});
