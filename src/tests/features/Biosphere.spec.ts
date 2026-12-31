import { seedColony, seedProduction, freshStorage } from '../persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { Quaternion, Vector3 } from '@babylonjs/core';
import { render, fireEvent, screen, waitFor } from '@testing-library/vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { useMachineStore } from '@/stores/machineStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { allocateBeds, type Population } from '@/services/Residents';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
} from '@/models/machines/Production';
import {
  LAB,
  COMPOSTER,
  MAT,
  DOME,
  GLASSHOUSE,
  advanceBiology,
  newBiosphere,
  newHabitat,
  pickSpore,
  sporeFlight,
  sporeSites,
  sporeMaturity,
  splitGround,
  soilAt,
  gardenFood,
} from '@/models/biology/Biosphere';
import { trimLivingPort } from '@/models/biology/Ports';
import BiologyPanel from '@/views/gui/BiologyPanel.vue';

freshStorage();

const site = (id: string, blueprintId: string, x = 0) => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'bio',
});
function population() {
  const p: Population = { residents: [], settlers: 1, nextResident: 1, clock: 0 };
  allocateBeds(p, ['home']);
  return p;
}
const origin = { x: 400, z: 50 };
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

it('uses one awake resident per powered center and waits for field evidence between breakthroughs', () => {
  const state = newProduction(),
    crew = population(),
    sites = [site('lab', LAB), site('b', LAB)];
  const run = (n: number) => {
    for (let i = 0; i < n; i++) advanceBiology(state, sites, () => 1, origin, crew);
  };
  advanceBiology(state, sites, () => 0, origin, crew);
  advanceBiology(state, sites, () => 1, origin);
  crew.clock = 150;
  run(1);
  expect(state.biology?.research).toBe(0);
  crew.clock = 0;
  run(10);
  expect(state.biology?.research).toBe(10);
  run(40);
  expect(state.biology?.research).toBe(18);
  expect(state.units.b.stock.mycelium_culture).toBe(1);
  expect(state.units.lab.stock.mycelium_culture).toBeUndefined();
  sites.push(site('bed', MAT));
  unitFor(state, 'bed').stock.water = 1;
  run(80);
  if (!state.biology) throw Error('No research ledger');
  const patch = state.biology.patches.bed;
  expect(patch.quality).toBeCloseTo(0.364);
  expect(state.biology?.research).toBe(42);
  expect(state.units.b.stock.dome_spore).toBe(1);
  expect(patch.radius).toBeCloseTo(10.64);
  state.units.bed.stock.soil = 2;
  sites.push(site('dome', DOME, 18));
  run(140);
  const h = state.biology.beds.dome;
  expect(patch.radius).toBe(36);
  expect(h.growth).toBe(1);
  expect(h.pods).toBeGreaterThanOrEqual(1);
  expect(state.biology?.research).toBe(70);
  expect(h.forest).toBeGreaterThan(0);
  expect(h.forest).toBeLessThan(0.2);
  state.units.dome.stock.soil = 2;
  run(240);
  expect(state.biology?.research).toBe(96);
  expect(h.forest).toBe(1);
  expect(h.cycles).toBeGreaterThan(0);
  expect(h.pollinators).toBeGreaterThan(0);
  expect(gardenFood(h)).toBeGreaterThan(1 / 40);
  const saved = restoreProduction(JSON.parse(JSON.stringify(state)));
  const seed = pickSpore(state.biology, 'dome');
  expect(seed.generation).toBe(2);
  expect(Math.abs(seed.lobes - h.genes.lobes)).toBeLessThanOrEqual(1);
  if (!saved.biology) throw Error('Lost research ledger');
  expect(pickSpore(saved.biology, 'dome')).toEqual(seed);
  const descendant = site('child', DOME, 90);
  advanceBiology(saved, [{ ...descendant, lineage: seed }], () => 1, origin);
  expect(saved.biology?.beds.child.genes).toEqual(seed);
  expect(saved.biology?.beds.dome).toBeUndefined();
  expect(soilAt(saved.biology, origin).quality).toBe(1);
});
it('shares finite waste between reclaimers and grows food in the legacy glasshouse only after soil arrives', async () => {
  const p = population(),
    state = newProduction(),
    sites = [site('a', COMPOSTER), site('b', COMPOSTER), site('g', GLASSHOUSE)];
  unitFor(state, 'a').stock.regolith = 1;
  unitFor(state, 'b').stock.regolith = 1;
  for (let i = 0; i < 32; i++) advanceBiology(state, sites, () => 1, origin, p);
  expect(state.units.a.stock).toEqual({ regolith: 0, soil: 1 });
  expect(state.units.b.stock.regolith).toBe(1);
  expect(state.biology?.beds.g.forest).toBe(0);
  state.units.g.stock.soil = 1;
  advanceBiology(state, sites, () => 1, origin, p);
  expect(state.biology?.beds.g.forest).toBeGreaterThan(0);
  const c = useColonyStore();
  useProductionStore().data = state;
  c.data.names.g = 'Mycelium Forest-023';
  await seedColony();
  await seedProduction();
  await c.tick(sites, new Map(), 1, 0);
  expect(c.data.names.g).toBe('Glasshouse Forest-023');
  expect(c.data.food).toBeGreaterThan(0);
});
it('preserves total throughput, fractional soil and depletion across save, travel and overlapping beds', () => {
  const state = newProduction(),
    bio = (state.biology = newBiosphere());
  bio.patches.north = { ...origin, quality: 1, radius: 30, carry: 0 };
  bio.patches.south = { ...origin, quality: 0.4, radius: 20, carry: 0 };
  expect(soilAt(bio, { x: 428, z: 50 }).quality).toBeLessThan(0.12);
  expect(splitGround(bio, { x: 0, z: 0 }, 8)).toEqual({ regolith: 8, soil: 0 });
  expect(splitGround(bio, origin, 6)).toEqual({ regolith: 2, soil: 4 });
  const saved = restoreProduction(JSON.parse(JSON.stringify(state)));
  expect(splitGround(saved.biology, origin, 2)).toEqual({ regolith: 0, soil: 2 });
  const drill = { ...site('dig', 'excavator_01', -50), globalPosition: { ...origin, y: 0 } };
  for (let i = 0; i < 20; i++) advanceProduction(saved, [drill], () => 1, {});
  expect(saved.units.dig.stock).toEqual({ regolith: 1, soil: 3 });
  expect(Object.values(saved.groundSpent)).toEqual([4]);
  expect(restoreProduction(newProduction()).biology).toBeUndefined();
  bio.patches.north.carry = -1;
  expect(() => restoreProduction(state)).toThrow(/biosphere/);
});
it('trims bent belts at the first crossing of the living wall', () => {
  const path = [
    { x: 0, z: 0 },
    { x: 2, z: 0 },
    { x: 2, z: 18 },
  ];
  const angle = trimLivingPort(path);
  expect(Math.hypot(path[0].x, path[0].z)).toBeCloseTo(7.32);
  expect(angle).toBeCloseTo(Math.asin(2 / 7.32));
  expect(path).toHaveLength(2);
});
it('harvests a single pod through the console, reloads its lineage and spends it exactly once on placement', async () => {
  const p = useProductionStore(),
    pack = useInventoryStore(),
    buildings = useBuildingStore();
  usePlayerStore().setPlayerId('bio');
  buildings.placedBuildings = [site('d', DOME)];
  await pack.initializeInventory('bio');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], 'bio');
  db.close();
  expect(await p.load()).toBe(true);
  expect(
    await p.transact(({ production }) => {
      const b = (production.biology = newBiosphere());
      b.beds.d = { ...newHabitat('d'), growth: 1, pods: 1 };
      return '';
    })
  ).toBe(true);
  render(BiologyPanel, { props: { id: 'd' } });
  await fireEvent.click(screen.getByRole('button', { name: /Harvest spore/ }));
  await waitFor(() => expect(pack.items).toHaveLength(1));
  expect(await p.collectCulture('d', 'dome_spore')).toBe(false);
  await pack.forceRefreshInventory('bio');
  const pod = pack.items[0];
  expect(pod.lineage?.generation).toBe(2);
  expect(buildings.startPlacementFromInventory(pod.stackId, DOME)).toBe(true);
  buildings.setPlacementStatus(true);
  expect(await buildings.confirmPlacement(new Vector3(30, 0, 0), Quaternion.Identity())).toBe(true);
  expect(pack.items).toHaveLength(0);
  expect(buildings.placedBuildings[1].lineage).toEqual(pod.lineage);
  p.$reset();
  await p.load();
  expect(p.data.biology?.beds.d.pods).toBe(0);
});

it('runs from a staffed lab to a field harvest using saved inventory and the on-foot shortcut', async () => {
  const production = useProductionStore(),
    pack = useInventoryStore(),
    sites = useBuildingStore();
  usePlayerStore().setPlayerId('bio-live');
  await pack.initializeInventory('bio-live');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], 'bio-live');
  db.close();
  expect(await production.load()).toBe(true);
  Object.assign(useColonyStore().data, population());
  sites.placedBuildings = [
    site('lab', LAB, 0),
    site('home', 'habitat_dome_01', 14),
    site('turbine', 'wind_turbine_01', 30),
    site('soil', COMPOSTER, 42),
  ];
  const machine = useMachineStore();
  machine.disabledBuildingIds.lab = true;
  await seedColony();
  await production.tick();
  expect(production.data.biology?.research).toBe(0);
  delete machine.disabledBuildingIds.lab;
  await seedColony();
  for (let i = 0; i < 18; i++) await production.tick();
  expect(production.data.units.lab.stock.mycelium_culture).toBe(1);
  expect(await production.collectCulture('lab', 'dome_spore')).toBe(false);
  expect(await production.collectCulture('lab', 'mycelium_culture')).toBe(true);
  expect(await production.collectCulture('lab', 'mycelium_culture')).toBe(false);
  async function plant(blueprintId: string, x: number) {
    sites.selectBlueprintToBuild(blueprintId);
    sites.setPlacementStatus(true);
    expect(await sites.confirmPlacement(new Vector3(x, 0, 0), Quaternion.Identity())).toBe(true);
    const id = sites.placedBuildings.at(-1)?.id;
    if (!id) throw Error('Missing site');
    return id;
  }
  const bed = await plant(MAT, 60);
  const { Regolith } = await import('@/models/inventory/items');
  await pack.addItem('bio-live', new Regolith());
  expect(await production.transfer('soil', 'regolith', 1, 'deposit')).toBe(true);
  for (let i = 0; i < 18; i++) await production.tick();
  expect(await production.transfer('soil', 'soil', 1, 'withdraw')).toBe(true);
  expect(await production.transfer(bed, 'soil', 1, 'deposit')).toBe(true);
  for (let i = 0; i < 64; i++) await production.tick();
  expect(await production.collectCulture('lab', 'dome_spore')).toBe(true);
  const dome = await plant(DOME, 80);
  for (let i = 0; i < 115; i++) await production.tick();
  const glance = useMachineGlanceStore();
  glance.aim(dome, true);
  expect(glance.action?.kind).toBe('harvest');
  await glance.perform(dome);
  expect(pack.items.find((i) => i.id === 'dome_spore')?.lineage?.generation).toBe(2);
  expect(production.data.biology?.beds[dome].pods).toBe(0);
});

it('settles loose spores after travel, keeps the pod and grows daughters faster on the patch', async () => {
  const state = newProduction(),
    bio = (state.biology = newBiosphere());
  const mother = site('parent', DOME);
  const h = (bio.beds.parent = newHabitat('parent'));
  h.growth = 0.999;
  const keys = sporeSites('parent');
  for (let i = 0; i < 4; i++) advanceBiology(state, [mother], () => 1, origin);
  const first = bio.patches[keys[0]];
  expect(first.sporeAge).toBe(3);
  expect(h.pods).toBe(1);
  const distance = Math.hypot(first.x - origin.x, first.z - origin.z);
  expect(distance).toBeGreaterThanOrEqual(28);
  expect(distance).toBeLessThanOrEqual(34);
  const saved = restoreProduction(JSON.parse(JSON.stringify(state)));
  const resumed = saved.biology;
  if (!resumed) throw Error('Lost spore patches on reload');
  const offset = { x: 100, z: -90 };
  const shifted = { ...mother, position: { x: origin.x - offset.x, z: origin.z - offset.z, y: 0 } };
  const tick = () => advanceBiology(saved, [shifted], () => 1, offset);
  for (let t = 3; t < sporeFlight; t++) await tick();
  expect(soilAt(resumed, first).quality).toBe(0);
  for (let t = sporeFlight; t < sporeMaturity; t++) await tick();
  expect(resumed.patches[keys[0]]).toMatchObject({
    x: first.x,
    z: first.z,
    quality: 0.58,
    radius: 6,
  });
  expect(splitGround(resumed, first, 10)).toEqual({ soil: 4, regolith: 6 });
  const genes = pickSpore(resumed, 'parent');
  for (let i = 0; i < 240; i++) await tick();
  expect(resumed.beds.parent.pods).toBe(3);
  expect(Object.keys(resumed.beds)).toEqual(['parent']);
  expect(Object.keys(resumed.patches).sort()).toEqual(['parent', ...keys].sort());
  const daughter = {
    ...site('sprout', DOME),
    lineage: genes,
    globalPosition: { x: first.x, y: 0, z: first.z },
  };
  const control = { ...site('control', DOME, 1000), lineage: genes };
  advanceBiology(saved, [shifted, daughter, control], () => 1, offset);
  expect(resumed.beds.sprout.growth).toBeGreaterThan(resumed.beds.control.growth);
  resumed.patches[keys[0]].sporeAge = sporeMaturity + 1;
  expect(() => restoreProduction(saved)).toThrow(/biosphere/);
});

it('keeps harvest possible if the colony already surrounds the parent', () => {
  const state = newProduction(),
    bio = (state.biology = newBiosphere());
  const h = (bio.beds.parent = newHabitat('parent'));
  h.growth = 0.999;
  const neighbours = Array.from({ length: 8 }, (_, i) => ({
    ...site('other' + i, 'storage_depot_01'),
    position: { x: 30 * Math.sin((i * Math.PI) / 4), y: 0, z: 30 * Math.cos((i * Math.PI) / 4) },
  }));
  advanceBiology(state, [site('parent', DOME), ...neighbours], () => 1, origin);
  expect(Object.keys(bio.patches)).toEqual(['parent']);
  expect(pickSpore(bio, 'parent').generation).toBe(2);
});
