import { ensureAuger } from '@/models/building/BackhoeRig';
import { TERR_C_TRAVEL_CONTACT } from '@/services/TerrCToolMotion';
import '@/stores/terrainStore';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene } from '@babylonjs/core';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { groundDeposit, newProduction, type ProductionSite } from '@/models/machines/Production';
import { candidatesNear, discoverOre, newOreState } from '@/models/terrain/UndergroundOre';
import {
  advanceMechanismPhase,
  excavatorWorkEligible,
  machineActivity,
} from '@/services/MachineActivity';
import { startMachineActivity } from '@/services/MachineActivityService';

describe('read-only mechanism activity', () => {
  it('distinguishes active, paused, unpowered and idle without human status text', () => {
    const signal = { enabled: true, powerFraction: 1, canWork: true, condition: 100 };
    expect(machineActivity(signal)).toEqual({ state: 'active', rate: 1 });
    expect(machineActivity({ ...signal, enabled: false })).toEqual({ state: 'paused', rate: 0 });
    expect(machineActivity({ ...signal, powerFraction: 0 })).toEqual({
      state: 'unpowered',
      rate: 0,
    });
    expect(machineActivity({ ...signal, canWork: false })).toEqual({ state: 'idle', rate: 0 });
    expect(machineActivity({ ...signal, powerFraction: 0.5, condition: 0 })).toEqual({
      state: 'active',
      rate: 0.375,
    });
  });
  it('advances phase with bounded frame time and freezes it when work stops', () => {
    expect(advanceMechanismPhase(2, 1, 0.016)).toBeCloseTo(2 + Math.PI * 0.016);
    expect(advanceMechanismPhase(2, 0, 0.016)).toBe(2);
    expect(advanceMechanismPhase(2, 1, 10)).toBeCloseTo(2 + Math.PI * 0.1);
  });
  it('uses ore reserves and committed boring/output work instead of exhausted local regolith', () => {
    const site: ProductionSite = {
      id: 'C',
      blueprintId: 'excavator_01',
      position: { x: 0, y: 0, z: 0 },
    };
    const production = newProduction(),
      deposit = candidatesNear({ x: 12, y: 0, z: 12 }, 48, () => 0).find(
        (deposit) => deposit.id === 'ore-v1:raster:0:0'
      )!;
    production.ore = discoverOre(newOreState(), [deposit]);
    production.units.C = {
      stock: {},
      batches: 0,
      progress: 0,
      oreDepositId: deposit.id,
      oreCursor: 1,
      status: 'Boring access · stroke 1 · Silica Ore',
    };
    const regolith = groundDeposit(site, production.groundSpent, production.groundCapacity);
    production.groundSpent[regolith.key] = regolith.capacity;
    expect(excavatorWorkEligible(site, production)).toBe(true);
    expect(production.units.C.produced).toBeUndefined();
    for (const status of [
      'Extracting Silica Ore',
      'Collected Silica Ore · 47 units remain',
      'Previously excavated access cleared · continuing toward ore',
    ]) {
      production.units.C.status = status;
      expect(excavatorWorkEligible(site, production)).toBe(true);
    }
    for (const status of [
      'Ore workface blocked · wait for terrain',
      'No exposed ore remains at this workface',
      'Travel back to this deposit’s terrain region',
      'Paused · standby or no power',
    ]) {
      production.units.C.status = status;
      expect(excavatorWorkEligible(site, production, true)).toBe(false);
    }
    production.units.C.status = '';
    expect(excavatorWorkEligible(site, production)).toBe(false);
    expect(excavatorWorkEligible(site, production, true)).toBe(true);
    production.units.C.stock[deposit.itemId] = 32;
    expect(excavatorWorkEligible(site, production, true)).toBe(false);
    production.units.C.stock[deposit.itemId] = 0;
    production.ore.deposits[deposit.id].spent = 48;
    expect(excavatorWorkEligible(site, production, true)).toBe(false);
    delete production.units.C.oreDepositId;
    expect(excavatorWorkEligible(site, production)).toBe(false);
    production.groundSpent[regolith.key] = 0;
    expect(excavatorWorkEligible(site, production)).toBe(true);
  });
});

let scene: Scene, engine: NullEngine;
beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(16);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
});
it('animates the actual C mechanism only while collection is eligible, without changing production or power data', async () => {
  const buildings = useBuildingStore(),
    production = useProductionStore(),
    machines = useMachineStore();
  for (const [id, blueprintId, x] of [
    ['collector', 'excavator_01', 0],
    ['wind', 'wind_turbine_01', 12],
  ] as const)
    buildings.placedBuildings.push({
      id,
      blueprintId,
      anchorVersion: 2,
      position: { x, y: 40, z: 0 },
      globalPosition: { x, y: 40, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'activity',
    });
  await BuildingSpawnService.spawnPlacedBuildings(scene, buildings);
  production.ready = true;
  production.data.units.collector = { stock: {}, progress: 0, batches: 0, condition: 100 };
  const drive = scene.getTransformNodeByName('placed_collector_auger_drive');
  if (!drive) throw Error('Authored excavator mechanism is missing');
  expect(drive.metadata.machineMechanism).toBe('excavation-auger');
  expect(drive.getChildMeshes()).toHaveLength(0);
  ensureAuger(drive);
  expect(drive.getChildMeshes().filter((m) => m.name.includes('cutting_tooth'))).toHaveLength(4);
  // Rotating teeth must clear the fixed chassis/boom and remain inside C's 2m footprint.
  const teeth = drive.getChildMeshes().filter((m) => m.name.includes('cutting_tooth'));
  const collectorRoot = scene.getTransformNodeByName('placed_collector_root');
  if (!collectorRoot) throw Error('Collector root is missing');
  const center = collectorRoot.getAbsolutePosition();
  for (let i = 0; i < 24; i++) {
    drive.rotation.y = (i * Math.PI) / 12;
    for (const tooth of teeth) {
      tooth.computeWorldMatrix(true);
      const bounds = tooth.getBoundingInfo().boundingBox;
      expect(bounds.minimumWorld.z - center.z).toBeGreaterThan(0.92);
      for (const p of bounds.vectorsWorld)
        expect(Math.hypot(p.x - center.x, p.z - center.z)).toBeLessThanOrEqual(2);
    }
  }
  drive.rotation.y = 0;
  startMachineActivity(scene);
  const authoritative = () =>
    JSON.stringify({ production: production.data, disabled: machines.disabledBuildingIds });
  const before = authoritative();
  for (let i = 0; i < 60; i++) scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(drive.rotation.y).toBeCloseTo(Math.PI * 0.96, 8);
  expect(drive.metadata.mechanismActivity).toBe('active');
  expect(drive.isEnabled()).toBe(false);
  expect(scene.getTransformNodeByName('placed_collector_backhoe')?.isEnabled()).toBe(true);
  expect(authoritative()).toBe(before);
  const stopped = drive.rotation.y;
  machines.disabledBuildingIds.collector = true;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(drive.metadata.mechanismActivity).toBe('paused');
  expect(drive.rotation.y).toBe(stopped);
  delete machines.disabledBuildingIds.collector;
  production.data.units.collector.stock.regolith = 32;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(drive.metadata.mechanismActivity).toBe('idle');
  expect(drive.rotation.y).toBe(stopped);
  production.data.units.collector.stock.regolith = 0;
  const deposit = groundDeposit(
    buildings.placedBuildings[0],
    production.data.groundSpent,
    production.data.groundCapacity
  );
  production.data.groundCapacity ??= {};
  production.data.groundCapacity[deposit.key] = deposit.capacity;
  production.data.groundSpent[deposit.key] = deposit.capacity;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(drive.metadata.mechanismActivity).toBe('idle');
  expect(drive.rotation.y).toBe(stopped);
  production.data.groundSpent[deposit.key] = 0;
  buildings.placedBuildings.splice(1, 1);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(drive.metadata.mechanismActivity).toBe('unpowered');
  expect(drive.rotation.y).toBe(stopped);
});

it('drives the authored ore auger over depleted regolith and idles on full reserve, standby or blocked work', async () => {
  const buildings = useBuildingStore(),
    production = useProductionStore(),
    machines = useMachineStore();
  for (const [id, blueprintId, x] of [
    ['collector', 'excavator_01', 0],
    ['wind', 'wind_turbine_01', 12],
  ] as const)
    buildings.placedBuildings.push({
      id,
      blueprintId,
      anchorVersion: 2,
      position: { x, y: 40, z: 0 },
      globalPosition: { x, y: 40, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'ore-activity',
    });
  await BuildingSpawnService.spawnPlacedBuildings(scene, buildings);
  const deposit = candidatesNear({ x: 12, y: 40, z: 12 }, 48, () => 40).find(
    (deposit) => deposit.id === 'ore-v1:raster:0:0'
  )!;
  production.ready = true;
  production.data.ore = discoverOre(newOreState(), [deposit]);
  production.data.units.collector = {
    stock: {},
    progress: 0,
    batches: 0,
    condition: 100,
    oreDepositId: deposit.id,
    oreCursor: 1,
    status: 'Boring access · stroke 1 · Silica Ore',
  };
  const ground = groundDeposit(
    buildings.placedBuildings[0],
    production.data.groundSpent,
    production.data.groundCapacity
  );
  production.data.groundSpent[ground.key] = ground.capacity;
  const drive = scene.getTransformNodeByName('placed_collector_auger_drive')!;
  startMachineActivity(scene);
  const before = JSON.stringify(production.data);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(drive.metadata.mechanismActivity).toBe('active');
  expect(drive.rotation.y).toBeGreaterThan(0);
  expect(drive.isEnabled()).toBe(true);
  expect(drive.getChildMeshes().filter((m) => m.name.includes('cutting_tooth'))).toHaveLength(4);
  const parkedArm = scene.getTransformNodeByName('placed_collector_backhoe');
  expect(parkedArm?.isEnabled()).toBe(true);
  expect(parkedArm?.metadata.contact).toEqual({
    x: TERR_C_TRAVEL_CONTACT.x,
    y: TERR_C_TRAVEL_CONTACT.y,
    z: TERR_C_TRAVEL_CONTACT.z,
  });
  expect(JSON.stringify(production.data)).toBe(before);
  expect(production.data.units.collector.produced).toBeUndefined();
  let phase = drive.rotation.y;
  production.data.units.collector.stock[deposit.itemId] = 32;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(drive.metadata.mechanismActivity).toBe('idle');
  expect(drive.rotation.y).toBe(phase);
  production.data.units.collector.stock[deposit.itemId] = 0;
  production.data.ore.deposits[deposit.id].spent = 48;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(drive.metadata.mechanismActivity).toBe('idle');
  expect(drive.rotation.y).toBe(phase);
  production.data.ore.deposits[deposit.id].spent = 0;
  machines.disabledBuildingIds.collector = true;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(drive.metadata.mechanismActivity).toBe('paused');
  expect(drive.rotation.y).toBe(phase);
  delete machines.disabledBuildingIds.collector;
  production.data.units.collector.status = 'Ore workface blocked · terrain unloaded';
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(drive.metadata.mechanismActivity).toBe('idle');
  expect(drive.rotation.y).toBe(phase);
  production.data.units.collector.status = 'Boring access · stroke 2 · Silica Ore';
  production.data.units.collector.oreCursor = 2;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(drive.metadata.mechanismActivity).toBe('active');
  expect(drive.rotation.y).toBeGreaterThan(phase);
  phase = drive.rotation.y;
  production.data.units.collector.status = '';
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(drive.metadata.mechanismActivity).toBe('idle');
  expect(drive.rotation.y).toBe(phase);
  production.data.units.collector.oreCursor = 3;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(drive.metadata.mechanismActivity).toBe('active');
  expect(drive.rotation.y).toBeGreaterThan(phase);
  console.info(
    'ORE_ANIMATION',
    JSON.stringify({
      emptyRegolith: true,
      initialBoringOutput: 0,
      fullBuffer: 'idle',
      exhaustedOre: 'idle',
      standby: 'paused',
      blocked: 'idle',
      cursorAdvance: 'active',
    })
  );
});
