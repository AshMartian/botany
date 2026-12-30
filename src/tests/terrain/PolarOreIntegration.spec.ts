import { registerSavedGeology } from '@/models/terrain/GeologyRegistration';
import { afterEach, expect, it } from 'vitest';
import { Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import {
  engineToOre,
  oreGeographicPoint,
  orePointToEngine,
  oreToEngine,
} from '@/models/terrain/OreCoordinates';
import { projectTerrain, unprojectTerrain } from '@/models/terrain/PlanetTopology';
import {
  candidatesNear,
  discoverOre,
  newOreState,
  claimOre,
  bankOre,
} from '@/models/terrain/UndergroundOre';
import { occupiedGround } from '@/models/machines/SupplyRunway';
import { newProduction, restoreProduction } from '@/models/machines/Production';
afterEach(() => WorldManager.initialize(new Vector3(9216, 0, 4608)));
it.each(['north', 'south'] as const)(
  'keeps %s reserves and metric coordinates through the pole, another chart and JSON reload',
  (chart) => {
    const z = chart === 'north' ? 8 : 9208;
    WorldManager.initialize(new Vector3(0, 0, z));
    const center = engineToOre(new Vector3(0, 0, 0));
    const deposits = candidatesNear({ x: center.x, y: 0, z: center.z }, 48, () => 0, chart);
    expect(deposits.length).toBeGreaterThan(0);
    let state = newProduction();
    state.ore = discoverOre(newOreState(), deposits);
    const deposit = deposits[0];
    bankOre(state.ore, deposit.id, 6);
    expect(claimOre(state.ore, deposit.id, 1)).toBe(1);
    registerSavedGeology(state);
    const before = JSON.stringify(state.ore);
    const other = WorldManager.toGlobal(new Vector3(0, 0, chart === 'north' ? -16 : 16));
    expect(other.x).toBeCloseTo(9216, 6);
    WorldManager.initialize(other);
    expect(
      orePointToEngine(deposit.center)
        .subtract(
          WorldManager.terrainToEngine(
            new Vector3(deposit.center.x, deposit.center.y, deposit.center.z)
          )
        )
        .length()
    ).toBeLessThan(1e-8);
    state.ore = discoverOre(
      state.ore,
      candidatesNear(deposit.center, 48, () => 0, chart)
    );
    expect(state.ore.deposits[deposit.id].spent).toBe(1);
    expect(state.ore.loose[deposit.id]).toBe(4);
    registerSavedGeology(state);
    const known = JSON.stringify(state.ore);
    WorldManager.initialize(new Vector3(0, 0, chart === 'north' ? 9208 : 8));
    expect(oreToEngine(deposit)?.length()).toBeGreaterThan(100);
    state = restoreProduction(JSON.parse(JSON.stringify(state)));
    expect(JSON.stringify(state.ore)).toBe(known);
    WorldManager.initialize(new Vector3(0, 0, z));
    expect(oreToEngine(deposit)).not.toBeNull();
    expect(state.ore!.deposits[deposit.id].spent).toBe(1);
    expect(before).toContain(deposit.id);
  }
);
it('maps inactive cap waypoints through their saved chart when no cached geographic point exists', () => {
  const center = { x: 12, y: -8, z: -8 };
  WorldManager.initialize(new Vector3(1000, 0, 4608));
  const waypoint = oreGeographicPoint({ frame: 'north', center });
  const expected = unprojectTerrain(center, 'north');
  expect(waypoint.x).toBeCloseTo(expected.x, 8);
  expect(waypoint.z).toBeCloseTo(expected.z, 8);
});
it('uses metric occupancy buckets on opposite sides of a polar meridian', () => {
  WorldManager.initialize(new Vector3(0, 0, 8));
  const origin = WorldManager.getSpatialOrigin(),
    point = (z: number) => ({ ...unprojectTerrain({ x: 0, z }, 'north'), y: 0 });
  const world = {
    sites: [
      {
        id: 'base',
        blueprintId: 'storage_depot_01',
        position: { x: 0, y: 0, z: -10 },
        globalPosition: point(-2),
      },
    ],
    production: newProduction(),
    context: { engineOrigin: origin, resourceFrame: { version: 1 as const, origin } },
    spent: {},
    stored: {},
    food: 0,
    residents: 0,
    disabled: {},
    polarSpent: {},
  };
  expect(occupiedGround(world)(point(2))).toBe(true);
});
