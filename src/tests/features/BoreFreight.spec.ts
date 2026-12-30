import 'fake-indexeddb/auto';
import { useBorerStore } from '@/stores/borerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { describe, expect, it, vi } from 'vitest';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionNavigation,
} from '@/models/machines/Production';
import { advanceBorer, newBorer } from '@/models/machines/Borer';
import {
  BORE_MEET_DISTANCE,
  borerTrailLength,
  boreRangeError,
  recallBoreTruck,
} from '@/models/machines/BoreFreight';
import {
  onFreightRoad,
  setManualFreight,
  stopInUse,
  switchAutopilot,
} from '@/models/machines/FreightOrders';
import { validGroundMotionDynamics } from '@/models/machines/HaulJob';
import { Vector3, Scene, NullEngine } from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { buildBorerDeck } from '@/services/BorerDeck';
import { newExcavation } from '@/models/terrain/ExcavationState';
import { sceneGroundNavigation, startRovers } from '@/services/RoverService';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import WorldManager from '@/models/terrain/WorldManager';
import BuildingSpawnService from '@/services/BuildingSpawnService';

const site = (id: string, blueprintId: string, x: number, z: number) => ({
  id,
  blueprintId,
  position: { x, y: 0, z },
  globalPosition: { x, y: 0, z },
});
const scenario = () => {
  let state = newProduction();
  const sites = [
    site('dock', 'excavator_01', 0, 0),
    site('truck', 'hauler_01', 7, 6),
    site('stores', 'storage_depot_01', 15, 4),
  ];
  const borer = newBorer({ x: 0, y: 0, z: 6 }, 0);
  borer.truckId = 'truck';
  const dock = unitFor(state, 'dock');
  dock.borer = borer;
  dock.stock.iron_ore = 10;
  const truck = unitFor(state, 'truck');
  setManualFreight(truck, { sourceId: 'dock', destinationId: 'stores', itemId: 'iron_ore' });
  unitFor(state, 'stores');
  const nav: ProductionNavigation = {
    engineOrigin: { x: 0, z: 0 },
    ground: { sample: (p) => (p.z > 9 ? 12 : 0), obstacles: [] },
  };
  return {
    get state() {
      return state;
    },
    get truck() {
      return state.units.truck;
    },
    get borer() {
      const b = state.units.dock.borer;
      if (!b) throw Error('No test cutter');
      return b;
    },
    get depot() {
      return state.units.stores;
    },
    sites,
    nav,
    advance(n = 1, power = 1) {
      for (let t = 0; t < n; t++) {
        advanceProduction(state, sites, () => power, {}, nav);
        const m = state.units.truck.motion;
        if (m) expect(validGroundMotionDynamics(m)).toBe(true);
      }
    },
    reload() {
      state = restoreProduction(JSON.parse(JSON.stringify(state)));
    },
    until(goal: () => boolean) {
      for (let i = 0; i < 180 && !goal(); i++) this.advance();
      expect(goal(), JSON.stringify(this.truck)).toBe(true);
    },
    drill(n: number, heading = 0, pitch = -16) {
      for (let i = 0; i < n; i++)
        expect(
          advanceBorer(state, 'dock', this.borer, 1, { heading, pitch, throttle: 1 }, () => [])
        ).toBe(true);
    },
    park() {
      advanceBorer(state, 'dock', this.borer, 1, undefined, () => []);
    },
    add(iron: number, silica = 0) {
      this.borer.stock = { iron_ore: iron, silica_ore: silica };
      this.borer.extracted += iron + silica;
    },
  };
};
describe('Terr-D underground freight', () => {
  it('checks the physical entrance and the logical delivery source before dispatch', () => {
    const q = scenario();
    q.sites[1] = site('truck', 'hauler_01', 0, 81);
    q.drill(12);
    q.park();
    q.add(4);
    q.advance(15);
    expect(q.truck.status).toMatch(/Terr-D → Terr-C is 81 m/);
    expect(q.truck.motion?.odometer).toBe(0);
    expect(q.borer.stock.iron_ore).toBe(4);
    const at = (x: number) => ({ x, z: 0 });
    expect(boreRangeError(at(80), at(6), at(0), at(45))).toBeUndefined();
    expect(boreRangeError(at(-75), at(6), at(0), at(-25))).toMatch(/Terr-D → entrance is 81 m/);
    expect(boreRangeError(at(0), at(6), at(0), at(83))).toMatch(/Terr-D → storage is 83 m/);
    expect(boreRangeError(at(33), at(6), at(0), at(81))).toMatch(/Terr-C → storage is 81 m/);
    expect(boreRangeError(at(33), at(-6), at(0), at(76))).toMatch(/Entrance → storage is 82 m/);
  });
  it('chases an advancing cutter in three dimensions, backs out with ore and delivers each load once', () => {
    const q = scenario();
    q.drill(6);
    q.until(() => !!q.truck.motion?.bore);
    for (let i = 0; i < 7; i++) {
      q.drill(1, 40, -25);
      q.advance();
    }
    expect(q.truck.motion?.position.y).toBeLessThan(-1);
    expect(q.truck.motion?.position.z).toBeGreaterThan(9);
    expect(q.truck.motion?.bore?.distance).toBeLessThan(
      borerTrailLength(q.borer.trail) - BORE_MEET_DISTANCE
    );
    expect(q.truck.cargo).toBeUndefined();
    q.drill(3, 68, -10);
    q.park();
    q.add(5, 2);
    const paused = { ...q.truck.motion?.position };
    q.advance(10, 0);
    q.reload();
    expect(q.truck.motion?.position).toEqual(paused);
    expect(onFreightRoad(q.truck)).toBe(true);
    expect(stopInUse(q.state, 'dock')).toBe(true);
    expect(stopInUse(q.state, 'truck')).toBe(true);
    expect(() => switchAutopilot(q.truck, true)).toThrow(/entrance/);
    const before = q.borer.trail.length;
    expect(
      advanceBorer(q.state, 'dock', q.borer, 1, { heading: 0, pitch: 0, throttle: -1 }, () => [])
    ).toBe(false);
    expect(q.borer.trail.length).toBe(before);
    q.until(() => !!q.truck.cargo);
    expect(q.truck.cargo).toMatchObject({ itemId: 'iron_ore', quantity: 4, borerId: 'dock' });
    expect(q.truck.motion?.position.x).toBeGreaterThan(2);
    const tail = q.borer.trail[q.borer.trail.length - 1];
    const p = q.truck.motion?.position;
    if (!p || !tail) throw Error('Missing truck');
    const separation = Math.hypot(p.x - tail.x, p.y - tail.y, p.z - tail.z);
    expect(separation).toBeGreaterThanOrEqual(BORE_MEET_DISTANCE - 1e-5);
    expect(separation).toBeLessThan(BORE_MEET_DISTANCE + 0.2);
    q.advance(2);
    expect(q.truck.motion?.reverseTravel).toBeGreaterThan(1);
    expect(q.borer.delivered).toBe(0);
    q.reload();
    q.until(() => !q.truck.motion?.bore);
    expect(q.truck.motion?.position.z).toBeCloseTo(6, 4);
    expect(q.truck.cargo?.quantity).toBe(4);
    q.reload();
    q.until(() => q.borer.delivered === 7);
    q.advance(25);
    expect(q.state.hauled).toBe(7);
    expect(q.state.ore?.delivered).toEqual({ iron_ore: 5, silica_ore: 2 });
    expect(q.depot.stock).toEqual({ iron_ore: 5, silica_ore: 2 });
    expect(q.state.units.dock.stock.iron_ore).toBe(10);
    expect(q.truck.energyWh).toBeLessThan(190);
    q.reload();
  });
  it('returns empty after five powered idle seconds and releases the portal', () => {
    const q = scenario();
    q.drill(8);
    q.until(() => q.truck.motion?.phase === 'loading');
    q.park();
    q.advance(4);
    expect(q.truck.motion?.bore?.returning).toBe(false);
    q.advance();
    expect(q.truck.motion?.bore?.returning).toBe(true);
    q.until(() => !q.truck.motion?.bore);
    q.until(() => !q.truck.motion?.path.length);
    const odo = q.truck.motion?.odometer;
    // Guidance can remain enabled when the cutter loses power. Don't run
    // repeated empty trips on the strength of a guidance toggle.
    q.borer.auto = true;
    q.advance(30);
    expect(q.truck.motion?.odometer).toBe(odo);
    expect(q.truck.cargo).toBeUndefined();
    expect(stopInUse(q.state, 'dock')).toBe(false);
    expect(
      advanceBorer(q.state, 'dock', q.borer, 1, { heading: 0, pitch: 0, throttle: -1 }, () => [])
    ).toBe(true);
  });
  it('holds cargo when the exit is unloaded or a depot fills and rejects malformed saved progress', () => {
    const q = scenario();
    q.drill(10);
    q.park();
    q.add(4);
    q.until(() => !!q.truck.cargo);
    const saved = JSON.parse(JSON.stringify(q.state));
    saved.units.truck.motion.bore.distance += 3;
    expect(() => restoreProduction(saved)).toThrow(/underground haul/);
    const forged = JSON.parse(JSON.stringify(q.state));
    forged.units.dock.borer.extracted = 2;
    expect(() => restoreProduction(forged)).toThrow(/underground haul/);
    q.nav.ground.sample = () => null;
    q.advance(25);
    q.reload();
    expect(q.truck.cargo?.quantity).toBe(4);
    expect(q.truck.motion?.bore).toBeDefined();
    q.nav.ground.sample = () => 0;
    q.depot.stock.regolith = 240;
    q.advance(55);
    q.reload();
    expect(q.truck.motion?.bore).toBeUndefined();
    expect(q.borer.delivered).toBe(0);
    expect(q.truck.cargo?.quantity).toBe(4);
    q.depot.stock.regolith = 236;
    q.until(() => q.borer.delivered === 4);
    expect(q.depot.stock.iron_ore).toBe(4);
  });
  it.each([true, false])(
    'recalls Terr-D, releases the bore and clears the landing with cargo=%s',
    (loaded) => {
      const q = scenario();
      q.drill(20);
      q.park();
      q.add(8);
      q.until(() => (loaded ? !!q.truck.cargo : (q.truck.motion?.bore?.distance ?? 0) > 5));
      recallBoreTruck(q.truck);
      q.reload();
      q.until(() => !q.borer.truckId);
      expect(q.truck.sourceId).toBeUndefined();
      expect(q.truck.boreRecall).toBeUndefined();
      expect(q.truck.cargo).toBeUndefined();
      expect(q.borer.delivered).toBe(loaded ? 4 : 0);
      expect(q.borer.stock.iron_ore).toBe(loaded ? 4 : 8);
      if (!loaded) expect(q.truck.motion?.position.x).toBeCloseTo(7);
      q.reload();
      for (let i = 0; i < 20; i++)
        expect(
          advanceBorer(
            q.state,
            'dock',
            q.borer,
            1,
            { heading: 0, pitch: 0, throttle: -1 },
            () => []
          )
        ).toBe(true);
      expect(q.borer.trail).toHaveLength(1);
    }
  );
  it('tops up above the usual 25 percent threshold before a 96 m bore round trip', () => {
    const q = scenario();
    q.drill(64, 0, -8);
    q.park();
    q.add(4);
    q.sites.push(site('pad', 'rover_pad_01', 8, -7));
    q.truck.energyWh = 53;
    q.advance();
    expect(q.truck.service).toBeDefined();
    q.advance(320);
    expect(q.borer.delivered).toBe(4);
    expect(q.truck.motion?.reverseTravel).toBeGreaterThan(92);
    expect(q.truck.chargedWh).toBeGreaterThan(100);
    q.reload();
  });
  it('defers the service detour until the loaded truck clears the cut', () => {
    const q = scenario();
    q.drill(12);
    q.park();
    q.add(4);
    q.until(() => !!q.truck.cargo);
    q.sites.push(site('pad', 'rover_pad_01', 8, -7));
    q.truck.energyWh = 45;
    q.advance();
    expect(q.truck.service).toBeUndefined();
    q.until(() => !!q.truck.service);
    expect(q.truck.motion?.bore).toBeUndefined();
    expect(q.truck.cargo?.quantity).toBe(4);
    q.reload();
    q.advance(245);
    expect(q.truck.chargedWh).toBeGreaterThan(100);
    expect(q.borer.delivered).toBe(4);
  });
});
it('renders all six wheels on the laid floor under a hillside', async () => {
  const q = scenario();
  q.drill(16);
  q.park();
  q.add(4);
  q.until(() => !!q.truck.cargo);
  setActivePinia(createPinia());
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const oldOrigin = WorldManager.getGlobalPlayerPosition();
  const original = globalThis.scene;
  try {
    globalThis.scene = scene;
    WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
    const buildings = useBuildingStore();
    buildings.placedBuildings.push({
      ...q.sites[1],
      anchorVersion: 2,
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'test',
    });
    await BuildingSpawnService.spawnPlacedBuildings(scene, buildings);
    const p = useProductionStore();
    p.data = q.state;
    vi.spyOn(engine, 'getDeltaTime').mockReturnValue(50);
    startRovers(scene, () => q.nav);
    const deck = buildBorerDeck(scene, 'dock');
    deck.update(q.borer);
    const floor = scene.getMeshByName('bore-floor-dock');
    expect(floor?.checkCollisions).toBe(true);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    const root = scene.getTransformNodeByName('placed_truck_root');
    if (!root) throw Error('Missing rendered hauler');
    expect(root.position.y).toBeCloseTo(q.truck.motion?.position.y ?? 99);
    expect(root.position.y).toBeLessThan(-3);
    expect(root.metadata.inBore).toBe(true);
    const wheels = root.getChildMeshes().filter((m) => m.metadata?.roverWheel);
    expect(wheels).toHaveLength(6);
    const rotation = wheels[0].rotation.x;
    q.advance();
    for (let i = 0; i < 20; i++) scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(wheels[0].rotation.x).toBeGreaterThan(rotation);
    expect(root.position.y).toBeCloseTo(q.truck.motion?.position.y ?? 99);
    expect(root.metadata.renderResyncCount).toBe(0);
    deck.dispose();
    expect(scene.getMeshByName('bore-floor-dock')).toBeNull();
  } finally {
    scene.dispose();
    engine.dispose();
    vi.restoreAllMocks();
    globalThis.scene = original;
    WorldManager.setGlobalPlayerPosition(oldOrigin);
  }
});

it('uses the steel landing to bridge a voxel cut only while installed', () => {
  setActivePinia(createPinia());
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const oldOrigin = WorldManager.getGlobalPlayerPosition();
  try {
    WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
    vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0, chunkId: '0:0' }) });
    const q = scenario();
    q.drill(8);
    q.park();
    q.add(4);
    const excavation = newExcavation();
    excavation.patches.portal = {
      key: 'portal',
      chunkX: 0,
      chunkZ: 0,
      gridX: 0,
      gridZ: 0,
      resolution: 9,
      origin: { x: -1, y: -32, z: 5 },
      width: 2,
      depth: 2,
      nx: 9,
      nz: 9,
      heights: Array(81).fill(0),
      cuts: [],
    };
    const production = useProductionStore();
    q.state.excavation = excavation;
    production.data = q.state;
    const navigation = sceneGroundNavigation(scene, false);
    expect(navigation.ground.sample({ x: 0, z: 6 })).toBe(0);
    expect(navigation.ground.sample({ x: 0, z: 6.8 })).toBeCloseTo(
      -Math.tan((16 * Math.PI) / 180) * 0.8,
      4
    );
    q.nav.ground = navigation.ground;
    q.until(() => q.borer.delivered === 4);
    delete q.state.units.dock.borer;
    expect(sceneGroundNavigation(scene, false).ground.sample({ x: 0, z: 6 })).toBeNull();
  } finally {
    vi.unstubAllGlobals();
    WorldManager.setGlobalPlayerPosition(oldOrigin);
    scene.dispose();
    engine.dispose();
  }
});

it('locks underground cargo against pack transfers and persists a recalled delivery through IndexedDB', async () => {
  setActivePinia(createPinia());
  const q = scenario();
  q.drill(12);
  q.park();
  q.add(8);
  q.until(() => !!q.truck.cargo);
  const id = 'bore-driver';
  usePlayerStore().setPlayerId(id);
  const inventory = useInventoryStore();
  await inventory.initializeInventory(id);
  const buildings = useBuildingStore();
  for (const site of q.sites)
    buildings.placedBuildings.push({
      ...site,
      anchorVersion: 2,
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: id,
    });
  const production = useProductionStore(),
    cab = useBorerStore();
  expect(
    await production.transact((draft) => {
      draft.production = q.state;
      draft.items = [];
      return '';
    })
  ).toBe(true);
  expect(await production.transfer('truck', 'iron_ore', 1, 'withdraw')).toBe(false);
  expect(production.message).toMatch(/surface/);
  expect(await cab.escort('dock', '', '')).toBe(true);
  expect(await production.load()).toBe(true);
  expect(production.data.units.truck.boreRecall).toBe(true);
  expect(await production.transfer('truck', 'iron_ore', 4, 'withdraw')).toBe(false);
  expect(await production.configureRoute('truck', 'stores', 'dock', 'iron_ore')).toBe(false);
  expect(await production.setAutopilot('truck', true)).toBe(false);
  expect(
    await production.transact(({ production: state }) => {
      for (let i = 0; i < 80; i++) advanceProduction(state, q.sites, () => 1, {}, q.nav);
      return '';
    })
  ).toBe(true);
  expect(await production.load()).toBe(true);
  expect(inventory.items).toEqual([]);
  expect(production.data.units.truck.boreRecall).toBeUndefined();
  expect(production.data.units.dock.borer?.truckId).toBeUndefined();
  expect(production.data.units.dock.borer?.delivered).toBe(4);
  expect(production.data.units.stores.stock.iron_ore).toBe(4);
});
