import { utilityPath } from '@/services/UtilityPorts';
import { buildUndoIssue } from '@/models/machines/ConstructionHistory';
import { expect, it, vi } from 'vitest';
import { NullEngine, Scene } from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { createProceduralBuilding } from '@/models/building/ProceduralBuildingBuilder';
import { port, quoteLine, type SiteLine } from '@/models/building/SitePlan';
import { buildingConnections } from '@/models/machines/BuildingCapabilities';
import { dispatchFactoryEnergy, previewEnergy } from '@/models/machines/FactoryEnergy';
import { autoRequested, automationCapability } from '@/models/machines/MachineAutomation';
import {
  generatorRoom,
  METHANE_GENERATOR,
  methanePowerKw,
  methaneRuntime,
  methaneStatus,
} from '@/models/machines/MethaneGenerator';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
} from '@/models/machines/Production';
import { productionPower } from '@/models/machines/TransferFlow';

const station = {
  id: 'gen',
  blueprintId: METHANE_GENERATOR.host,
  position: { x: 0, y: 0, z: 0 },
};
const producer = {
  id: 'plant',
  blueprintId: 'sabatier_01',
  position: { x: 9, y: 0, z: 0 },
};
const sites = [station, producer];
const line = (item: string): SiteLine => ({
  id: item,
  kind: 'pipe',
  from: producer.id,
  to: station.id,
  bends: [],
  sections: 1,
  fast: false,
  paused: false,
  progress: 0,
  reserve: 0,
  item,
});
it('registers a paid buildable generator with one inlet per fuel and a real power outlet', () => {
  setActivePinia(createPinia());
  const blueprint = BuildRegistry.getById(station.blueprintId)!;
  expect(blueprint.resourceCost).toEqual({
    Iron: 8,
    Aluminium: 4,
    Wire: 4,
    'Power Core': 1,
  });
  expect(blueprint.powerOutputKw).toBe(12);
  expect(port('wire', station.blueprintId, true)).toBe(true);
  expect(port('pipe', station.blueprintId, false, 'hydrogen')).toBe(false);
  expect(port('pipe', station.blueprintId, true, 'methane')).toBe(false);
  expect(
    buildingConnections(station)
      .filter((c) => c.kind === 'pipe')
      .map((c) => c.label)
      .sort()
  ).toEqual(['Methane pipe in', 'Oxygen pipe in']);
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const model = createProceduralBuilding(blueprint.proceduralPreset!, 'testGenerator', scene);
    expect(model.getChildMeshes().length).toBeGreaterThanOrEqual(5);
    for (const part of model.getChildMeshes()) {
      expect(part.getTotalVertices()).toBeGreaterThan(0);
      part.computeWorldMatrix(true);
      for (const point of part.getBoundingInfo().boundingBox.vectorsWorld)
        expect(Math.hypot(point.x, point.z)).toBeLessThanOrEqual(blueprint.footprintRadius!);
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
it('requires both gases and preserves paid burn time through standby, preview, and reload', () => {
  const state = newProduction();
  const unit = unitFor(state, station.id);
  unit.stock = { methane: 1, oxygen: 1 };
  expect(methaneStatus(unit)).toBe('Need 1 O₂');
  expect(dispatchFactoryEnergy(state, [station], {}).generatedKw).toBe(0);
  expect(unit.stock).toEqual({ methane: 1, oxygen: 1 });
  unit.stock.oxygen++;
  expect(methaneStatus(unit, 0)).toBe('Fuel ready');
  expect(methaneStatus(unit, 12)).toBe('Generating');
  expect(previewEnergy(state, [station], {}).generatedKw).toBe(12);
  expect(methaneRuntime(unit)).toBe(60);
  expect(unit.stock.methane).toBe(1);
  expect(dispatchFactoryEnergy(state, [station], {}).generatedKw).toBe(12);
  expect(unit.stock).toEqual({ methane: 0, oxygen: 0 });
  expect(dispatchFactoryEnergy(state, [station], { gen: true }).generatedKw).toBe(0);
  expect(unit.burnSeconds).toBe(59);
  const loaded = restoreProduction(JSON.parse(JSON.stringify(state)));
  for (let i = 0; i < 59; i++)
    expect(dispatchFactoryEnergy(loaded, [station], {}).generatedKw).toBe(12);
  expect(dispatchFactoryEnergy(loaded, [station], {}).generatedKw).toBe(0);
  unit.burnSeconds = 60;
  expect(() => restoreProduction(state)).toThrow(/fuel reserve/);
});
it('caps a long interval to available fuel and yields less than Sabatier consumed', () => {
  const unit = unitFor(newProduction(), 'test');
  unit.stock = { methane: 4, oxygen: 5 };
  expect(methanePowerKw(unit, 240, false)).toBe(6);
  expect(methanePowerKw(unit, 240, true)).toBe(6);
  expect(unit.stock).toEqual({ methane: 2, oxygen: 1 });
  expect(methaneRuntime(unit)).toBe(0);
  expect(240 * 6).toBeLessThan(2 * 60 * 18);
});
it('keeps each tank separate, auto requests both inputs and cannot export fuel via auto pipes', () => {
  const unit = unitFor(newProduction(), 'test');
  unit.stock = { methane: 20, oxygen: 1 };
  expect(generatorRoom(unit.stock, 'methane')).toBe(0);
  expect(generatorRoom(unit.stock, 'oxygen')).toBe(39);
  expect(autoRequested(station, unit, 'oxygen')).toBe(1);
  expect(autoRequested(station, unit, 'methane')).toBe(0);
  expect(automationCapability(station.blueprintId).manualAllows(station, unit, 'methane')).toBe(
    false
  );
  expect(automationCapability(station.blueprintId).manualAccepts('water')).toBe(false);
});
it('restarts a dark grid from two separate Sabatier pipes, without powering an idle or disabled plant', () => {
  const state = newProduction();
  const methane = line('methane'),
    oxygen = line('oxygen');
  expect(quoteLine(oxygen, sites, [methane]).issue).toBe('');
  expect(quoteLine(methane, sites, [methane]).issue).toMatch(/already exists/);
  state.lines = [methane, oxygen];
  const source = unitFor(state, 'plant');
  source.stock = { methane: 2, oxygen: 4 };
  const tick = (off: Record<string, boolean> = {}) => {
    const dispatch = dispatchFactoryEnergy(state, sites, off);
    advanceProduction(
      state,
      sites,
      productionPower(off, dispatch.gridEfficiency, dispatch),
      {},
      undefined,
      undefined,
      undefined,
      dispatch.gridEfficiency,
      dispatch
    );
    return dispatch.generatedKw;
  };
  for (let i = 0; i < 20; i++) expect(tick({ plant: true })).toBe(0);
  for (let i = 0; i < 20; i++) expect(tick({ gen: true })).toBe(0);
  expect(source.stock).toEqual({ methane: 2, oxygen: 4 });
  let kw = 0;
  for (let i = 0; i < 170; i++) kw += tick();
  expect(kw).toBe(12 * 120);
  expect(source.stock).toEqual({ methane: 0, oxygen: 0 });
  expect(source.atmosphere?.cycles ?? 0).toBe(0);
  expect(state.units.gen.stock).toEqual({ methane: 0, oxygen: 0 });
});

it('seats the co-product pipes on separate sockets and keeps fuel reserved during a move', () => {
  const state = newProduction();
  const unit = unitFor(state, station.id);
  unit.stock = { methane: 1, oxygen: 2 };
  dispatchFactoryEnergy(state, [station], {});
  expect(buildUndoIssue(state, station.id)).toContain('Move');
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
    const path = (gas: string) =>
      utilityPath(
        scene,
        'pipe',
        [producer.position, station.position],
        producer,
        station,
        undefined,
        gas
      )!;
    expect(Math.abs(path('methane')[0].z - path('oxygen')[0].z)).toBeCloseTo(0.42);
    expect(Math.abs(path('methane').at(-1)!.z - path('oxygen').at(-1)!.z)).toBeCloseTo(0.42);
  } finally {
    vi.unstubAllGlobals();
    scene.dispose();
    engine.dispose();
  }
});
