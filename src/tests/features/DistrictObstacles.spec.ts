import { expect, it } from 'vitest';
import { Quaternion } from '@babylonjs/core';
import { floorY, presetPlan } from '@/models/building/FloorPlan';
import type { SiteLine } from '@/models/building/SitePlan';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { obstacles } from '@/services/DistrictObstacles';

function site(id: string, blueprintId: string, x = 0, z = 0, yaw = 0): PlacedBuildingData {
  return {
    id,
    blueprintId,
    position: { x, y: 14, z },
    rotation: Quaternion.FromEulerAngles(0, yaw, 0),
    placedByPlayerId: 'test',
  };
}

function utility(kind: SiteLine['kind']): SiteLine {
  return {
    id: kind,
    kind,
    from: 'a',
    to: 'b',
    bends: [],
    fast: false,
    paused: true,
    progress: 0,
    reserve: 0,
    sections: 1,
    item: 'iron',
  };
}

it('keeps the rotated sweep of machines and the charging station clear without reserving a moving hauler origin', () => {
  const result = obstacles([
    site('pad', 'terrain_pad_01'),
    site('rover', 'hauler_01'),
    site('dock', 'rover_pad_01'),
    site('turbine', 'wind_turbine_01', 0, 0, Math.PI / 3),
    site('stock', 'storage_depot_01'),
  ]);
  expect(result.map((box) => box.id)).toEqual(['dock', 'turbine', 'stock']);
  const [, turbine, stock] = result;
  expect(turbine.yaw).toBeCloseTo(Math.PI / 3);
  expect(turbine.halfX).toBeGreaterThanOrEqual(2.45);
  expect(turbine.top).toBeGreaterThan(14 + 8.62);
  expect(stock.top).toBeLessThan(14 + 3);
});

it('preserves open corners and different roof heights within a rotated tower', () => {
  const tower = site('tower', 'residential_tower_01', 40, 3, Math.PI / 2);
  tower.floorPlan = presetPlan('Spire');
  const boxes = obstacles([tower]);
  const at = (x: number, z: number) => boxes.find((b) => Math.hypot(b.x - x, b.z - z) < 0.01);
  expect(at(40, 3)?.top).toBeCloseTo(14 + floorY(5) + 1.7);
  expect(at(32, 3)?.top).toBeCloseTo(14 + floorY(4) + 0.03);
  expect(at(32, 7)).toBeUndefined();
  expect(boxes.every((b) => b.id === tower.id)).toBe(true);
});

it('uses actual ground-level cable and pipe dimensions, plus headroom for a loaded belt', () => {
  const a = site('a', 'replicator_01', 10, 12);
  const b = site('b', 'storage_depot_01', 14, 20);
  const wire = utility('wire');
  wire.bends = [
    { x: 4, z: 0 },
    { x: 4, z: 0 },
  ];
  const boxes = obstacles([a, b], [wire, utility('pipe'), utility('belt')], () => 11);
  const legs = boxes.filter((b) => b.id === 'utility:wire');
  // Repeated anchors collapse. The two tangent legs meet a quarter circle.
  expect(legs.length).toBeGreaterThan(8);
  expect(legs[0]).toMatchObject({ z: 12, yaw: Math.PI / 2, halfX: 0.162, bottom: 11 });
  expect(legs[0].x).toBeCloseTo(12 - 0.58 / 2);
  expect(legs.at(-1)).toMatchObject({ x: 14, yaw: 0 });
  expect(legs.at(-1)?.z).toBeCloseTo(16 + 0.58 / 2);
  for (const box of legs.slice(1, -1)) {
    expect(Math.hypot(box.x - 13.42, box.z - 12.58)).toBeCloseTo(0.58);
    expect(box.top).toBeCloseTo(11.276);
  }
  expect(boxes.find((b) => b.id === 'utility:pipe')?.top).toBeCloseTo(11.408);
  expect(boxes.find((b) => b.id === 'utility:belt')?.top).toBeGreaterThan(11.815);
  expect(obstacles([a], [wire])).toEqual(obstacles([a]));
});

it('trims a factory connection to its wall and reserves a crest only where the utility climbs', () => {
  const a = site('a', 'industrial_factory_01');
  a.factoryLayout = 1;
  const b = site('b', 'storage_depot_01', 20);
  const belt = utility('belt');
  const partial = obstacles([a, b], [belt]).filter((b) => b.id === 'utility:belt');
  expect(partial).toHaveLength(1);
  expect(partial[0].x).toBeCloseTo((6.3 + 20) / 2);
  const hilly = obstacles([a, b], [belt], (x) => 14 + Math.max(0, 2 - Math.abs(x - 13))).filter(
    (b) => b.id === 'utility:belt'
  );
  expect(Math.max(...hilly.map((b) => b.top))).toBeGreaterThan(16);
  expect(hilly[0].top).toBeCloseTo(14.84);
  expect(hilly.at(-1)?.top).toBeCloseTo(14.84);
});
