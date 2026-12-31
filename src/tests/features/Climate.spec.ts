import { hydrateRecords } from '@/services/GameRecords';
import { seedProduction, seedColony, failRecord, freshStorage } from '../persistence/gameStorage';
import { planted } from '../seededFields';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { newStand, standLimit } from '@/models/biology/Outdoor';
import { pioneerSeed } from '@/models/biology/FlowerGenes';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, expect, it, vi } from 'vitest';
import { newBiosphere, newHabitat, GLASSHOUSE, DOME } from '@/models/biology/Biosphere';
import { MATURE_LITRES, TANK, FARM, SEEDER, type Site } from '@/models/machines/Irrigation';
import {
  newProduction,
  unitFor,
  advanceProduction,
  restoreProduction,
  recipeInputs,
  productionItem,
  PRODUCTION_CYCLE_SECONDS,
} from '@/models/machines/Production';
import { AIR_TERMINAL, CARBON_VAULT, SOLAR_MIRROR } from '@/models/machines/PlanetIndustry';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useMaterialStore } from '@/stores/materialStore';
import { localClimate } from '@/models/scene/Atmosphere';
import {
  AIR,
  EXCHANGE,
  OPEN_SKY_AWARD,
  advanceAtmosphere,
  atClimateTarget,
  canUnseal,
  nativeOxygen,
  releaseCoolant,
  newAtmosphere,
  airAt,
  restoreAtmosphere,
} from '@/models/scene/Climate';
import WorldManager from '@/models/terrain/WorldManager';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';

freshStorage();

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});
const site = (id: string, blueprintId: string, x = 0): Site => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
  irrigatedLitres: blueprintId === SEEDER ? MATURE_LITRES : 0,
});
const district = (id: string, x: number) => [
  site('exchange' + id, EXCHANGE, x),
  site('moss' + id, SEEDER, x + 5),
  site('wind' + id, 'wind_turbine_01', x + 10),
  site('power' + id, 'wind_turbine_01', x + 20),
  site('home' + id, 'habitat_dome_01', x + 15),
  site('water' + id, TANK, x + 25),
];
function setup(sites: Site[]): Parameters<typeof advanceAtmosphere>[1] {
  return {
    sites,
    origin: { x: 0, z: 0 },
    routes: new Map(),
    efficiency: 1,
    production: { ...newProduction(), biology: planted(sites) },
    disabled: {},
    residents: [],
    stored: Object.fromEntries(sites.filter((s) => s.blueprintId === TANK).map((s) => [s.id, 3])),
  };
}

it('converts gas only with irrigated moss and crops, living canopies and healthy domes', () => {
  const input = setup([
    site('moss', SEEDER),
    site('farm', FARM),
    site('trees', GLASSHOUSE),
    site('forest', DOME),
  ]);
  input.production.biology = planted(input.sites);
  const beds = input.production.biology.beds;
  beds.forest = { ...newHabitat('forest'), health: 1, forest: 1, growth: 1 };
  beds.trees = { ...newHabitat('trees'), forest: 0.5 };
  input.routes = new Map([
    ['farm', { links: [], litresPerMinute: 0.4, clients: 0, status: '', storedDelta: 0, drawn: 0 }],
  ]);
  const { next, report } = advanceAtmosphere(newAtmosphere(), input);
  expect(report.captured).toBeCloseTo(
    AIR.moss + 0.4 * AIR.hydroponics + AIR.glasshouse / 2 + AIR.living
  );
  expect(next.oxygen + next.co2).toBeCloseTo(AIR.oxygen + AIR.co2);
  const local = airAt(next, { x: 0, z: 0 }),
    remote = airAt(next, { x: 1000, z: 0 });
  expect(remote).toEqual(airAt(next));
  expect(local.oxygen).toBeGreaterThan(remote.oxygen);
  expect(remote.oxygen).toBeGreaterThan(0.13);
  expect(local.co2).toBeLessThan(remote.co2);
  expect(remote.co2).toBeLessThan(95.32);
  beds.forest.health = 0;
  beds.trees.forest = 0;
  input.production.biology.stands = {};
  input.routes = new Map();
  expect(advanceAtmosphere(next, input).report.captured).toBe(0);
  input.disabled = { moss: true, trees: true, forest: true, farm: true };
  expect(advanceAtmosphere(next, input).report.heatKw).toBe(0);
});

it('warms local air and the whole planet from actual draw and CO₂, then cools idle plumes', () => {
  const input = setup([site('f', 'industrial_factory_01'), site('home', 'habitat_dome_01')]);
  input.residents = [{ home: 'home' }];
  unitFor(input.production, 'f').meter = {
    chargeKwh: 0,
    usedKwh: 1,
    inputKw: 35,
    demandKw: 40,
    drawKw: 35,
    connected: true,
    powered: [],
    runningLines: [],
    runningBelts: [],
  };
  const { next, report } = advanceAtmosphere(newAtmosphere(), input);
  expect(report.heatKw).toBe(45);
  expect(report.vented).toBeCloseTo(35 * AIR.ventPerKw);
  expect(next.oxygen).toBeCloseTo(AIR.oxygen - AIR.respiration);
  expect(next.co2).toBeCloseTo(AIR.co2 + report.vented + report.respiration);
  const planet = airAt(next),
    local = airAt(next, { x: 0, z: 0 });
  expect(local.temperature).toBeGreaterThan(planet.temperature);
  expect(planet.temperature).toBeGreaterThan(AIR.temperature);
  expect(local.dustFactor).toBeGreaterThan(planet.dustFactor);
  const weather = (factor: number) => localClimate(0.4 * factor, 0, 0);
  expect(weather(local.dustFactor).density).toBeGreaterThan(weather(1).density);
  const cool = advanceAtmosphere(next, setup([]));
  expect(cool.next.heat).toBeLessThan(next.heat);
  expect(airAt(cool.next, { x: 0, z: 0 }).temperature).toBeLessThan(local.temperature);
  expect(cool.next.co2).toBe(next.co2);
});

it('anchors greenhouse plumes to saved world coordinates and wraps the longitude seam', () => {
  const s = site('moss', SEEDER);
  s.globalPosition = { x: WorldManager.WORLD_WIDTH - 1, y: 0, z: 0 };
  const shifted = setup([s]);
  shifted.origin = { x: 5000, z: 0 };
  const { next } = advanceAtmosphere(newAtmosphere(), shifted);
  expect(airAt(next, { x: 1, z: 0 }).oxygen).toBeGreaterThan(airAt(next).oxygen);
  expect(airAt(next, shifted.origin)).toEqual(airAt(next));
  const again = advanceAtmosphere(newAtmosphere(), setup([s]));
  expect(again.next).toEqual(next);
});

it('earns expansion once after sustained service, not from duplicate pumps or short bursts', () => {
  const sites = [...district('A', 0), site('copy', EXCHANGE, 1), ...district('B', AIR.spacing)];
  const input = setup(sites);
  let air = newAtmosphere();
  for (let i = 0; i < 59; i++) air = advanceAtmosphere(air, input).next;
  expect(air.awards).toBe(0);
  const step = advanceAtmosphere(restoreAtmosphere(JSON.parse(JSON.stringify(air))), input);
  expect(step.report.districts).toBe(2);
  expect(step.report.multiplier).toBe(1.25);
  expect(step.report.captured).toBeCloseTo(2 * AIR.moss * 2 * 1.25);
  expect(step.xp).toBe(10);
  expect(advanceAtmosphere(restoreAtmosphere(step.next), input).xp).toBe(0);
  input.stored.waterA = 0.9;
  const lost = advanceAtmosphere(step.next, input);
  expect(lost.report.districts).toBe(1);
  expect(lost.report.multiplier).toBe(1);
  input.efficiency = 0.5;
  const offline = advanceAtmosphere(lost.next, input);
  expect(offline.report.districts).toBe(0);
  expect(offline.report.captured).toBeCloseTo(2 * AIR.moss);
  expect(offline.report.stations.every((s) => s.seconds === 0)).toBe(true);
  input.efficiency = 1;
  input.stored.waterA = 1;
  input.disabled.powerA = true;
  expect(advanceAtmosphere(air, input).report.districts).toBe(1);
});

it('requires multiple districts for final oxygen milestones, capping bonuses and available gases', () => {
  const sites = Array.from({ length: 6 }, (_, i) => district(String(i), 1000 * i)).flat();
  const input = setup(sites);
  const air = newAtmosphere();
  air.oxygen = 209999.9;
  air.co2 = AIR.oxygen + AIR.co2 - air.oxygen;
  air.stations = sites
    .filter((s) => s.blueprintId === EXCHANGE)
    .map((s) => ({ id: s.id, seconds: 59 }));
  const one = advanceAtmosphere(air, setup(district('0', 0)));
  expect(one.xp).toBe(0);
  const empty = advanceAtmosphere(air, input);
  expect(empty.xp).toBe(40);
  expect(empty.report.inhabitedDistricts).toBe(0);
  input.residents = [{ home: 'home0' }, { home: 'home1' }, { home: 'home1' }];
  const partial = advanceAtmosphere(air, input);
  expect(partial.xp).toBe(40);
  expect(partial.report.inhabitedDistricts).toBe(2);
  input.residents = [...input.residents, { home: 'home2' }];
  const step = advanceAtmosphere(air, input);
  expect(step.report.inhabitedDistricts).toBe(3);
  expect(step.xp).toBe(100);
  expect(step.report.multiplier).toBe(2);
  expect(step.report.captured).toBeCloseTo(0.1 + 4 * AIR.respiration);
  expect(step.next.co2).toBeCloseTo(AIR.oxygen + AIR.co2 - 210000);
  expect(advanceAtmosphere(restoreAtmosphere(step.next), input).xp).toBe(0);
});

it('recovers only covered residents’ water, draws the fullest tank and stops on outages', async () => {
  const c = useColonyStore(),
    d = c.data;
  const sites = [
    ...district('A', 0),
    site('copy', EXCHANGE, 1),
    site('remote', 'habitat_dome_01', 800),
    site('reserve', TANK, 850),
  ];
  useProductionStore().data.biology = planted(sites);
  await seedProduction();
  d.atmosphere.stations = [
    { id: 'exchangeA', seconds: 59 },
    { id: 'copy', seconds: 59 },
  ];
  d.settlers = 5;
  d.stored = { waterA: 1, reserve: 20 };
  d.food = 10;
  await seedColony();
  await c.tick(sites, new Map(), 1, 0);
  expect(c.climateReport?.residentsRecycling).toBe(4);
  expect(c.climateReport?.waterSavedPerMinute).toBeCloseTo(0.72);
  expect(d.stored.reserve).toBeCloseTo(20 - (4 * 0.1 + 1) / 300, 9);
  expect(d.stored.waterA).toBe(1);
  const before = d.stored.reserve;
  await c.tick(sites, new Map(), 0, 0);
  expect(c.climateReport?.residentsRecycling).toBe(0);
  expect(d.stored.reserve).toBeCloseTo(before - 5 / 300, 9);
  expect(d.food).toBeCloseTo(10 - 10 / 300, 9);
});

it('commits air, streaks and rewards atomically and restores legacy saves', async () => {
  localStorage.setItem('terraform-colony-v1', JSON.stringify({ xp: 3 }));
  await hydrateRecords();
  const c = useColonyStore(),
    d = c.data;
  expect(d.atmosphere).toEqual(newAtmosphere());
  const sites = [...district('A', 0), ...district('B', 1000)];
  useProductionStore().data.biology = planted(sites);
  await seedProduction();
  d.atmosphere.stations = [
    { id: 'exchangeA', seconds: 59 },
    { id: 'exchangeB', seconds: 59 },
  ];
  d.stored = { waterA: 2, waterB: 2 };
  await seedColony();
  const spy = failRecord();
  await c.tick(sites, new Map(), 1, 0);
  spy.mockRestore();
  expect(c.climateReport).toBeNull();
  expect(d.atmosphere.oxygen).toBe(AIR.oxygen);
  expect(d.xp).toBe(3);
  await c.tick(sites, new Map(), 1, 0);
  expect(d.xp).toBe(13);
  setActivePinia(createPinia());
  const reloaded = useColonyStore();
  expect(reloaded.data.atmosphere).toEqual(d.atmosphere);
  await reloaded.tick(sites, new Map(), 1, 0);
  expect(reloaded.data.xp).toBe(13);
});

it('discards malformed fields without forgetting earned milestones or allowing invalid gas', () => {
  const air = newAtmosphere();
  air.awards = 1;
  expect(restoreAtmosphere({ ...air, oxygen: Infinity })).toEqual(air);
  expect(restoreAtmosphere({ ...air, co2: -1 })).toEqual(air);
  expect(restoreAtmosphere({ ...air, co2: 0, sequestered: AIR.co2 })).toEqual(air);
  expect(
    restoreAtmosphere({
      ...air,
      planetReceipts: { a: NaN, b: -1, c: 2.75 },
      imported: 1e9,
      solarHeat: Infinity,
      stableSeconds: 12.5,
    })
  ).toEqual({ ...air, planetReceipts: { c: 2.75 } });
  expect(
    restoreAtmosphere({
      ...air,
      cells: { '0,0': { oxygen: 1, co2: 2, heat: Infinity } },
      stations: [{}, null, { id: 'x', seconds: 600 }],
    })
  ).toEqual(air);
});

it('reserves hand-picked and passive yield before drawing finite water for hydroponics', async () => {
  const sites = (useBuildingStore().placedBuildings = [
    site('farm', FARM),
    site('tank', TANK, 5),
    site('power', 'wind_turbine_01', 15),
    site('dome', DOME, 10),
  ].map((s) => ({ ...s, rotation: { x: 0, y: 0, z: 0, w: 1 }, placedByPlayerId: 'player' })));
  const colony = useColonyStore();
  const d = colony.data;
  d.stored.tank = 2;
  d.food = 23.99;
  const production = useProductionStore().data;
  production.biology = newBiosphere();
  production.biology.beds.dome = {
    ...newHabitat('dome'),
    garden: { plots: [null, null, null], produce: 1 },
    nutrients: 1,
    forest: 0.5,
  };
  const machines = useMachineStore();
  expect(machines.irrigation.get('farm')?.litresPerMinute).toBe(0);
  expect(d.gardenReceipts.dome).toBeUndefined();
  await seedProduction();
  await seedColony();
  await colony.tick(sites, machines.irrigation, 1, 0);
  expect(d.food).toBeCloseTo(24);
  expect(d.stored.tank).toBe(2);
  expect(d.gardenReceipts.dome).toBeCloseTo(0.01);
  d.gardenReceipts.dome = 1;
  d.food = 23.99;
  expect(machines.irrigation.get('farm')?.litresPerMinute).toBe(0);
  d.food = 23.97;
  expect(machines.irrigation.get('farm')?.litresPerMinute).toBeCloseTo(0.525);
  await seedColony();
  await colony.tick(sites, machines.irrigation, 1, 0);
  expect(d.food).toBeCloseTo(24);
  expect(d.stored.tank).toBeCloseTo(2 - 0.0175 / 2);
});

it('uses the same wired savings as the local grid for a marginal 18 kW district', () => {
  const input = setup(district('A', 0));
  input.disabled.powerA = true;
  input.production.lines = ['exchangeA', 'homeA', 'mossA'].map((to) => ({
    id: 'wire-' + to,
    kind: 'wire',
    from: 'windA',
    to,
    bends: [],
    item: '',
    reserve: 0,
    fast: false,
    sections: 1,
    progress: 0,
    paused: false,
  }));
  const station = advanceAtmosphere(newAtmosphere(), input).report.stations[0];
  expect(station.generation).toBe(18);
  expect(station.demand).toBeCloseTo(18);
  expect(station.seconds).toBe(1);
});

it('counts only paid methalox launches after hydration, with local exhaust and no replay on reload', () => {
  const input = setup([site('pad', 'landing_pad_01', 0), site('pad-west', 'landing_pad_01', 500)]);
  input.productionReady = false;
  const empty = advanceAtmosphere(newAtmosphere(), input);
  expect(empty.next.paidFlights).toBeNull();
  input.productionReady = true;
  const deck = (input.production.flightDeck = {
    dispatch: true,
    fuel: 3,
    flights: 11,
    lastFlight: 'pad-home-10-1',
  });
  const base = advanceAtmosphere(empty.next, input);
  expect(base.report.vented).toBe(0);
  deck.fuel--;
  deck.flights++;
  deck.lastFlight = 'pad-west-home-12-2';
  const emitted = advanceAtmosphere(base.next, input);
  expect(emitted.report.vented).toBe(AIR.flightCo2);
  expect(emitted.report.heatKw - base.report.heatKw).toBe(AIR.flightHeatKj);
  expect(airAt(emitted.next, { x: 500, z: 0 }).co2).toBeGreaterThan(
    airAt(emitted.next, { x: 0, z: 0 }).co2
  );
  const replay = advanceAtmosphere(restoreAtmosphere(emitted.next), input);
  expect(replay.report.vented).toBe(0);
  deck.flights--;
  const rolledBack = advanceAtmosphere(replay.next, input);
  deck.flights++;
  expect(advanceAtmosphere(rolledBack.next, input).report.vented).toBe(0);
});

it('unlocks full recovery only at the oxygen network and preserves stock across save and load', async () => {
  const sites = [
    ...district('A', 0),
    site('trees', GLASSHOUSE, 15),
    ...district('B', 1000),
    ...district('C', 2000),
  ];
  const c = useColonyStore(),
    d = c.data;
  const bio = planted(sites);
  bio.beds.trees = { ...newHabitat('trees'), forest: AIR.canopy };
  useProductionStore().data.biology = bio;
  await seedProduction();
  d.food = 24;
  d.settlers = 4;
  d.stored = { waterA: 3, waterB: 3, waterC: 3 };
  d.atmosphere.stations = ['A', 'B', 'C'].map((id) => ({ id: 'exchange' + id, seconds: 59 }));
  await seedColony();
  await c.tick(sites, new Map(), 1, 0);
  expect(d.atmosphere.awards).toBe(1);
  expect(c.climateReport?.residentsCondensing).toBe(0);
  expect(c.climateReport?.residentsRecycling).toBe(4);
  expect(d.stored.waterA).toBeCloseTo(3 - 0.4 / 300, 9);
  const before = { ...d.stored };
  d.atmosphere.oxygen += 8700;
  d.atmosphere.co2 -= 8700;
  await seedColony();
  await c.tick(sites, new Map(), 1, 0);
  expect(d.atmosphere.awards).toBe(2);
  expect(c.climateReport?.residentsCondensing).toBe(4);
  expect(c.climateReport?.waterSavedPerMinute).toBeCloseTo(0.8);
  expect(d.stored).toEqual(before);
  setActivePinia(createPinia());
  useProductionStore().data.biology = bio;
  const loaded = useColonyStore();
  for (let i = 0; i < 90; i++) await loaded.tick(sites, new Map(), 1, 0);
  expect(loaded.data.stored).toEqual(before);
  expect(loaded.data.residents.every((r) => Number.isFinite(r.hydration) && r.hydration > 0)).toBe(
    true
  );
  expect(loaded.data.food).toBeLessThan(d.food);
  expect(loaded.climateReport?.residentsCondensing).toBe(4);
  expect(loaded.data.shortageReasons).toEqual([]);
  loaded.data.disabled.trees = true;
  await seedColony();
  await loaded.tick(sites, new Map(), 1, 0);
  expect(loaded.climateReport?.residentsCondensing).toBe(0);
  expect(loaded.climateReport?.residentsRecycling).toBe(4);
  expect(loaded.data.stored.waterB).toBeCloseTo(3 - 0.4 / 300, 9);
  loaded.data.disabled.trees = false;
  await seedColony();
  await loaded.tick(sites, new Map(), 0, 0);
  expect(loaded.climateReport?.residentsRecycling).toBe(0);
  expect(loaded.data.stored.waterC).toBeCloseTo(3 - 4 / 300, 9);
});

it('cannot double-credit overlapping forests, count empty housing or recover water for distant homes', () => {
  const sites = [
    ...district('A', 0),
    site('copy', EXCHANGE, 1),
    site('trees', GLASSHOUSE, 5),
    ...district('B', 1000),
    site('other', 'habitat_dome_01', 1500),
  ];
  const input = setup(sites);
  input.residents = [{ home: 'homeA' }, { home: 'homeA' }, { home: 'homeB' }, { home: 'other' }];
  const air = newAtmosphere();
  air.awards = 2;
  air.stations = ['exchangeA', 'copy', 'exchangeB'].map((id) => ({ id, seconds: 60 }));
  input.production.biology = planted(input.sites);
  const tree = (input.production.biology.beds.trees = {
    ...newHabitat('trees'),
    forest: AIR.canopy - 0.001,
  });
  expect(advanceAtmosphere(air, input).report.residentsCondensing).toBe(0);
  tree.forest = AIR.canopy;
  const { report } = advanceAtmosphere(air, input);
  expect(report.inhabitedDistricts).toBe(2);
  expect(report.residentsRecycling).toBe(3);
  expect(report.residentsCondensing).toBe(2);
  expect(report.waterSavedPerMinute).toBeCloseTo(0.58);
  input.stored.waterA = 0.9;
  const lost = advanceAtmosphere(air, input);
  expect(lost.report.residentsCondensing).toBe(0);
  expect(lost.report.inhabitedDistricts).toBe(1);
});

it('regulates new conversion at 21% while matching respiration, vent dilution and local plumes', () => {
  const input = setup([
    site('trees', SEEDER),
    site('home', 'habitat_dome_01'),
    site('processor', 'replicator_01'),
  ]);
  input.residents = [{ home: 'home' }];
  const air = newAtmosphere();
  air.oxygen = 210000;
  air.co2 = AIR.oxygen + AIR.co2 - air.oxygen;
  const { next, report } = advanceAtmosphere(air, input);
  const net = (report.vented * AIR.oxygenTarget) / 100;
  expect(report.regulating).toBe(true);
  expect(report.captured).toBeCloseTo(AIR.respiration + net, 8);
  expect(report.vented).toBeGreaterThan(0);
  expect(airAt(next).oxygen).toBeCloseTo(21, 9);
  expect(next.co2 + next.oxygen).toBeCloseTo(air.co2 + air.oxygen + report.vented, 8);
  expect(next.cells['0,0'].oxygen).toBeCloseTo(net * 24, 7);
  expect(next.cells['0,0'].co2).toBeCloseTo((report.vented - net) * 24, 7);
  const unrestricted = advanceAtmosphere(newAtmosphere(), input);
  expect(report.heatKw).toBe(unrestricted.report.heatKw);
  expect(next.heat).toBe(unrestricted.next.heat);
  input.disabled.trees = true;
  const falling = advanceAtmosphere(next, input);
  expect(airAt(falling.next).oxygen).toBeLessThan(21);
  input.disabled.trees = false;
  const restored = advanceAtmosphere(falling.next, input);
  expect(restored.report.captured).toBeGreaterThan(report.captured);
  expect(airAt(restored.next).oxygen).toBeCloseTo(21, 9);
});

it('leaves legacy oxygen excess intact and produces no phantom oxygen, carbon or heat', () => {
  const air = newAtmosphere();
  air.oxygen += AIR.co2 - 0.1;
  air.co2 = 0.1;
  const saved = restoreAtmosphere(JSON.parse(JSON.stringify(air)));
  const { next, report } = advanceAtmosphere(saved, {
    ...setup([site('bed', SEEDER)]),
    efficiency: 0,
  });
  expect(report.captured).toBe(0);
  expect(report.regulating).toBe(true);
  expect(next.oxygen).toBe(air.oxygen);
  expect(next.co2).toBe(air.co2);
  expect(next.heat).toBe(0);
  expect(next.cells).toEqual({});
  const idle = advanceAtmosphere(next, setup([site('bed', SEEDER)]));
  expect(idle.report.heatKw).toBe(4);
  expect(idle.next.heat).toBeCloseTo(AIR.heatPerKw * 4, 8);
  expect(idle.next.cells['0,0'].oxygen).toBe(0);
});

it('cannot count one home twice across an empty district’s spacing boundary', () => {
  const sites = [
    ...district('empty', 0),
    ...district('town', AIR.spacing - 20),
    site('copy', EXCHANGE, AIR.spacing + 5),
  ];
  const input = setup(sites);
  input.residents = [{ home: 'hometown' }];
  const air = newAtmosphere();
  air.stations = ['exchangeempty', 'exchangetown', 'copy'].map((id) => ({ id, seconds: 60 }));
  const { report } = advanceAtmosphere(air, input);
  expect(report.districts).toBe(2);
  expect(report.inhabitedDistricts).toBe(1);
});

it('vents hand-cut wafers at the player only after paying for the full batch', async () => {
  const buildings = useBuildingStore(),
    inventory = useInventoryStore(),
    colony = useColonyStore();
  const player = 'co2-hand-craft';
  usePlayerStore().setPlayerId(player);
  await inventory.initializeInventory(player);
  buildings.placedBuildings.push({
    ...site('station', 'replicator_01'),
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: player,
  });
  const recipe = 'cryogenic_wafers';
  for (const [id, q] of Object.entries(recipeInputs(recipe, 2)))
    await inventory.addItem(player, productionItem(id, q));
  const previous = colony.data.atmosphere;
  const location = useMaterialStore().center();
  const reject = vi
    .spyOn(inventory, 'withExclusiveAccess')
    .mockImplementationOnce(async (_player, operation) =>
      operation(async () => false, {
        editColony: async () => false,
        colony,
        client: (await import('@/services/GameSaves')).gameSaves(),
      }, inventory.items)
    );
  expect((await buildings.craftRecipe(recipe, 2)).success).toBe(false);
  reject.mockRestore();
  expect(colony.data.atmosphere).toEqual(newAtmosphere());
  expect((await buildings.craftRecipe(recipe, 2)).success).toBe(true);
  const next = colony.data.atmosphere;
  expect(inventory.getItemById('silicon_wafer')?.quantity).toBe(6);
  expect(next.co2 - previous.co2).toBe(2 * AIR.coolantCo2);
  expect(next.heat).toBe(0);
  expect(airAt(next, location).co2).toBeGreaterThan(airAt(next).co2);
  expect(airAt(next).temperature).toBeGreaterThan(AIR.temperature);
  expect((await buildings.craftRecipe(recipe)).success).toBe(false);
  expect(colony.data.clock).toBe(0);
  expect(previous.cells).toEqual({});
  setActivePinia(createPinia());
  expect(useColonyStore().data.atmosphere).toEqual(next);
});

it('applies only completed coolant spends once per machine across pauses, recovery and reload', async () => {
  const sites = [site('shop', 'replicator_01'), site('other', 'replicator_01', 512)];
  const input = setup(sites),
    p = input.production;
  const recipe = 'cryogenic_wafers';
  Object.assign(unitFor(p, 'shop'), {
    recipeId: recipe,
    stock: recipeInputs(recipe, 2),
    batches: 2,
  });
  Object.assign(unitFor(p, 'other'), { recipeId: recipe, stock: { silicon: 2 }, batches: 1 });
  const tick = () => advanceProduction(p, sites, () => 1, {});
  for (let i = 0; i < PRODUCTION_CYCLE_SECONDS - 1; i++) await tick();
  expect(p.ventedCoolant).toBeUndefined();
  const baseline = advanceAtmosphere(newAtmosphere(), input);
  await tick();
  expect(p.ventedCoolant).toEqual({ shop: 1 });
  expect(p.units.shop.stock.silicon_wafer).toBe(3);
  input.productionReady = false;
  expect(advanceAtmosphere(newAtmosphere(), input).report.vented).toBe(baseline.report.vented);
  input.productionReady = true;
  input.production = restoreProduction(JSON.parse(JSON.stringify(p)));
  const paid = advanceAtmosphere(newAtmosphere(), input);
  expect(paid.next.co2 - baseline.next.co2).toBeCloseTo(AIR.coolantCo2);
  expect(paid.next.cells['0,0'].co2 - baseline.next.cells['0,0'].co2).toBeCloseTo(
    AIR.coolantCo2 * 24
  );
  expect(paid.next.cells['8,0'].co2).toBe(baseline.next.cells['8,0'].co2);
  expect(paid.next.heat).toBe(baseline.next.heat);
  const restored = restoreAtmosphere(JSON.parse(JSON.stringify(paid.next)));
  expect(advanceAtmosphere(restored, input).report.vented).toBe(baseline.report.vented);
  for (let i = 0; i < PRODUCTION_CYCLE_SECONDS; i++) await tick();
  input.production = p;
  expect(advanceAtmosphere(restored, input).report.vented).toBeCloseTo(paid.report.vented);
  const dismantled = advanceAtmosphere(restored, { ...input, sites: [] });
  expect(dismantled.report.vented).toBe(AIR.coolantCo2);
  expect(advanceAtmosphere(dismantled.next, input).report.vented).toBe(baseline.report.vented);
  expect(() => restoreProduction({ ...p, ventedCoolant: { shop: 0.5 } })).toThrow(/coolant/);
});

const equipment = (id: string, x: number) => [
  site('terminal' + id, AIR_TERMINAL, x),
  site('vault' + id, CARBON_VAULT, x + 10),
  site('mirror' + id, SOLAR_MIRROR, x + 20),
];

it('credits paid fractions once and keeps partial pressure separate from concentration', () => {
  const input = setup(equipment('A', 0));
  const initial = newAtmosphere();
  const mars = airAt(initial);
  expect(mars.pressure).toBeCloseTo(0.61);
  expect(mars.oxygenKPa).toBeCloseTo(0.61 * 0.0013, 9);
  expect(mars.co2KPa).toBeCloseTo(0.61 * 0.9532, 9);
  expect(mars.breathable).toBe(false);

  input.production.planetCycles = { terminalA: 0.5, vaultA: 0.25, mirrorA: 0.375 };
  input.productionReady = false;
  const pending = advanceAtmosphere(initial, input).next;
  expect(pending.planetReceipts).toEqual({});
  expect(pending.imported + pending.sequestered + pending.solarHeat).toBe(0);
  input.productionReady = true;
  const paid = advanceAtmosphere(pending, input).next;
  expect(paid.planetReceipts).toEqual(input.production.planetCycles);
  expect(paid.imported).toBeCloseTo(0.01);
  expect(paid.sequestered).toBe(45);
  expect(paid.solarHeat).toBeCloseTo(0.375 * AIR.solarPerSecond);
  expect(paid.oxygen).toBe(initial.oxygen);
  expect(paid.co2 + paid.sequestered).toBe(initial.co2);
  const planet = airAt(paid);
  expect(planet.oxygenKPa - mars.oxygenKPa).toBeCloseTo(0.21 * paid.imported, 9);
  expect(planet.pressure).toBeCloseTo(0.62 - (0.61 * 45) / 1e6, 9);
  expect(planet.co2).toBeCloseTo((100 * planet.co2KPa) / planet.pressure, 9);
  const restored = restoreAtmosphere(JSON.parse(JSON.stringify(paid)));
  expect(restored).toEqual(paid);
  input.production.planetCycles = { terminalA: 0.1, vaultA: -1, mirrorA: Infinity };
  const rollback = advanceAtmosphere(restored, input).next;
  input.production.planetCycles = paid.planetReceipts;
  const replay = advanceAtmosphere(rollback, input).next;
  expect(replay.imported).toBe(paid.imported);
  expect(replay.sequestered).toBe(paid.sequestered);
  expect(replay.solarHeat).toBeLessThan(paid.solarHeat);
  expect(replay.planetReceipts).toEqual(paid.planetReceipts);
});

it('honors pending work from a dismantled terminal without replaying it', () => {
  const input = setup([]);
  const id = AIR_TERMINAL + '_1720056489123_ae4b78';
  input.production.planetCycles = { [id]: 3 };
  const { next } = advanceAtmosphere(newAtmosphere(), input);
  expect(next.imported).toBeCloseTo(3 * AIR.importPerSecond);
  expect(next.planetReceipts[id]).toBe(3);
  expect(advanceAtmosphere(restoreAtmosphere(next), input).next.imported).toBe(next.imported);
});

function settlements() {
  const sites = ['A', 'B', 'C'].flatMap((id, index) => [
    ...district(id, 1000 * index),
    ...equipment(id, 1000 * index + 300),
  ]);
  const input = setup(sites);
  input.residents = ['A', 'B', 'C'].map((id) => ({ home: 'home' + id }));
  return input;
}

it('keeps CO₂ for native plants even if vaults and imports finish before the first settlement', () => {
  const input = setup(equipment('A', 0));
  input.production.planetCycles = { terminalA: 1e6, vaultA: 1e6, mirrorA: 1e6 };
  const built = advanceAtmosphere(newAtmosphere(), input).next;
  expect(built.imported).toBe(AIR.importTarget);
  expect(atClimateTarget(built, AIR_TERMINAL)).toBe(true);
  expect(atClimateTarget(built, CARBON_VAULT)).toBe(true);
  expect(atClimateTarget(built, SOLAR_MIRROR)).toBe(false);
  expect(airAt(built).temperature).toBeCloseTo(AIR.temperatureTarget);
  expect(airAt(built).oxygen).toBeGreaterThan(20);
  expect(airAt(built).co2KPa).toBeGreaterThan(AIR.co2Max);
  expect(nativeOxygen(built)).toBeCloseTo(0.13);
  const towns = settlements();
  let air = restoreAtmosphere(built);
  air.stations = ['A', 'B', 'C'].map((id) => ({ id: 'exchange' + id, seconds: 59 }));
  const step = advanceAtmosphere(air, towns);
  expect(step.xp).toBe(10);
  expect(step.next.awards).toBe(1);
  for (let i = 0; i < 1200; i++) air = advanceAtmosphere(air, towns).next;
  expect(air.awards).toBe(3);
  expect(nativeOxygen(air)).toBeCloseTo(21);
  expect(airAt(air).co2KPa).toBeCloseTo(AIR.co2Target, 8);
  expect(air.oxygen + air.co2 + air.sequestered).toBeCloseTo(AIR.oxygen + AIR.co2, 6);
});

it('reaches open sky from native air with three powered, supplied districts and no free gas', () => {
  const input = settlements();
  const counters: Record<string, number> = (input.production.planetCycles = {});
  let air = newAtmosphere();
  const awards = [];
  for (let second = 1; second <= 2400; second++) {
    // Simulate only the paid runtime counters. Production tests cover actual deliveries.
    for (const { id, blueprintId } of input.sites) {
      if (![AIR_TERMINAL, CARBON_VAULT, SOLAR_MIRROR].includes(blueprintId)) continue;
      if (!atClimateTarget(air, blueprintId)) counters[id] = (counters[id] ?? 0) + 1;
    }
    const step = advanceAtmosphere(air, input);
    air = step.next;
    if (step.xp) awards.push({ second, xp: step.xp });
    if (air.stableSeconds === 119) {
      expect(canUnseal(air)).toBe(false);
      air = restoreAtmosphere(JSON.parse(JSON.stringify(air)));
    }
    if (air.awards === OPEN_SKY_AWARD) break;
  }
  expect(awards.map((a) => a.xp)).toEqual([10, 30, 60, 100]);
  expect(awards[3].second).toBeGreaterThanOrEqual(1200);
  expect(awards[3].second - awards[2].second).toBeGreaterThanOrEqual(AIR.stableSeconds);
  expect(air.stableSeconds).toBe(AIR.stableSeconds);
  expect(canUnseal(air, input.origin)).toBe(true);
  expect(canUnseal(air, { x: NaN, z: 0 })).toBe(false);
  expect(air.imported).toBe(AIR.importTarget);
  expect(air.oxygen + air.co2 + air.sequestered).toBeCloseTo(AIR.oxygen + AIR.co2, 6);
  const reading = airAt(air);
  expect(reading.co2KPa).toBeCloseTo(AIR.co2Target, 3);
  expect(reading.temperature).toBeCloseTo(AIR.temperatureTarget);
  expect(reading.dustFactor).toBeLessThan(airAt(newAtmosphere()).dustFactor);

  // A local plume makes this district unsafe immediately, even with a permanent award.
  const plume = releaseCoolant(air, 500, input.origin);
  expect(canUnseal(plume)).toBe(true);
  expect(canUnseal(plume, input.origin)).toBe(false);
  const polluted = advanceAtmosphere(plume, input);
  expect(polluted.report.safeDistricts).toBe(2);
  expect(polluted.next.stableSeconds).toBe(0);
  expect(atClimateTarget(polluted.next, CARBON_VAULT)).toBe(false);
  const global = releaseCoolant(air, 8000, { x: 4000, z: 0 });
  expect(canUnseal(global, input.origin)).toBe(false);
  expect(global.stableSeconds).toBe(0);
  expect(atClimateTarget(global, CARBON_VAULT)).toBe(false);

  // Paid seconds stop while grid power remains on. Solar coverage must decay.
  const previous = air;
  for (let i = 0; i < 200; i++) air = advanceAtmosphere(air, input).next;
  expect(airAt(air).temperature).toBeLessThan(AIR.temperatureMin);
  expect(air.stableSeconds).toBe(0);
  expect(air.imported).toBe(previous.imported);
  expect(air.sequestered).toBe(previous.sequestered);
  expect(canUnseal(air)).toBe(false);
  expect(air.awards).toBe(OPEN_SKY_AWARD);
  let xp = 0;
  for (let i = 0; i < 300; i++) {
    for (const id of ['mirrorA', 'mirrorB', 'mirrorC']) counters[id]++;
    const step = advanceAtmosphere(air, input);
    air = step.next;
    xp += step.xp;
  }
  expect(xp).toBe(0);
  expect(air.stableSeconds).toBe(AIR.stableSeconds);
  expect(canUnseal(air)).toBe(true);
});

it('requires consecutive safe seconds and three inhabited, sustained districts', () => {
  const input = settlements();
  const air = newAtmosphere();
  air.awards = 3;
  air.oxygen = 210000;
  air.co2 = AIR.oxygen + AIR.co2 - air.oxygen;
  air.stations = ['A', 'B', 'C'].map((id) => ({ id: 'exchange' + id, seconds: 60 }));
  input.production.planetCycles = { terminalA: 5000, vaultA: 5000, mirrorA: 2000 };
  const ready = advanceAtmosphere(air, input).next;
  expect(ready.stableSeconds).toBe(1);
  ready.stableSeconds = AIR.stableSeconds - 1;
  const blackout = advanceAtmosphere(ready, { ...input, efficiency: 0 });
  expect(blackout.next.stableSeconds).toBe(0);
  expect(blackout.xp).toBe(0);
  const moved = advanceAtmosphere(ready, { ...input, residents: input.residents.slice(0, 2) });
  expect(moved.next.stableSeconds).toBe(0);
  expect(moved.report.safeDistricts).toBe(2);
  expect(advanceAtmosphere(moved.next, input).next.stableSeconds).toBe(1);
  const unsafe = releaseCoolant(ready, 500, input.origin);
  const local = advanceAtmosphere(unsafe, input);
  expect(airAt(unsafe).breathable).toBe(true);
  expect(local.xp).toBe(0);
  expect(local.next.stableSeconds).toBe(0);
  expect(advanceAtmosphere(ready, input).xp).toBe(100);
});

it('restores legacy v1 air and commits orbital receipts with the colony snapshot', async () => {
  const saved = {
    version: 1,
    oxygen: 10000,
    co2: AIR.co2 - 8700,
    heat: 1,
    awards: 2,
    coolantReceipts: { press: 2 },
    paidFlights: 4,
    cells: {},
    stations: [],
  };
  localStorage.setItem('terraform-colony-v1', JSON.stringify({ atmosphere: saved }));
  await hydrateRecords();
  const c = useColonyStore();
  expect(c.data.atmosphere).toEqual({ ...newAtmosphere(), ...saved });
  const p = useProductionStore();
  p.ready = true;
  p.data.planetCycles = { terminalA: 1.5, vaultA: 1.25 };
  await seedProduction();
  const sites = equipment('A', 0);
  const spy = failRecord();
  await c.tick(sites, new Map(), 1, 0);
  spy.mockRestore();
  expect(c.data.atmosphere.planetReceipts).toEqual({});
  await c.tick(sites, new Map(), 1, 0);
  const next = c.data.atmosphere;
  expect(next.imported).toBeCloseTo(1.5 * AIR.importPerSecond);
  expect(next.sequestered).toBeCloseTo(1.25 * AIR.sequestrationPerSecond);
  expect(next.planetReceipts).toEqual(p.data.planetCycles);
  setActivePinia(createPinia());
  const reloaded = useColonyStore();
  expect(reloaded.data.atmosphere).toEqual(next);
  useProductionStore().ready = true;
  useProductionStore().data.planetCycles = p.data.planetCycles;
  await reloaded.tick(sites, new Map(), 1, 0);
  expect(reloaded.data.atmosphere.imported).toBe(next.imported);
  expect(reloaded.data.atmosphere.sequestered).toBe(next.sequestered);
});

it('credits living outdoor coverage once and never awards capture for bare irrigation', () => {
  const field = site('bed', SEEDER);
  field.irrigatedLitres = 0;
  const input = setup([field]);
  const b = (input.production.biology = newBiosphere());
  const s = newStand();
  s.water = 1;
  s.plants = [{ id: 1, x: 2, z: 0, age: 0, genes: pioneerSeed('moss'), health: 0.5, growth: 1 }];
  s.serial = 1;
  b.stands = { bed: s };
  const capture = () => advanceAtmosphere(newAtmosphere(), input).report.captured;
  expect(capture()).toBeCloseTo((AIR.moss * 0.5) / standLimit);
  s.plants[0].health = 0;
  expect(capture()).toBe(0);
  s.plants[0].health = 1;
  field.irrigatedLitres = MATURE_LITRES;
  expect(capture()).toBeCloseTo(AIR.moss / standLimit);
  s.plants = [];
  expect(capture()).toBe(0);
});
