import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { assert, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import {
  DOME,
  GLASSHOUSE,
  LAB,
  advanceBiology,
  newBiosphere,
  newHabitat,
  validBiosphere,
} from '@/models/biology/Biosphere';
import { groundIssue, groundPlan } from '@/models/biology/GroundPlan';
import { advanceGrove, advancePlanters, driftLimit } from '@/models/biology/GrovePlants';
import { crossFlower, flowerBeds, wildFlower, kindOf } from '@/models/biology/FlowerGenes';
import { Water } from '@/models/inventory/items';
import { SEEDER } from '@/models/machines/Irrigation';
import { book } from '@/models/biology/Botany';
import { FlowerSeed } from '@/models/inventory/items/Biology';
import { wildPlant, pioneerSeed } from '@/models/biology/FlowerGenes';
import { planPantry } from '@/stores/colonyStore';
import { InventoryItem } from '@/models/inventory/InventoryItem';
import { unitFor } from '@/models/machines/Production';
import { allocateBeds } from '@/services/Residents';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { spliceSeeds } from '@/stores/flowerActions';

const player = 'floriculture';
async function colony() {
  setActivePinia(createPinia());
  const pack = useInventoryStore(),
    p = useProductionStore(),
    machine = useMachineStore();
  usePlayerStore().setPlayerId(player);
  await pack.initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], player);
  db.close();
  expect(await p.load()).toBe(true);
  useBuildingStore().placedBuildings = [
    ['dome', DOME],
    ['lab', LAB],
    ['home', 'habitat_dome_01'],
    ['power', 'wind_turbine_01'],
  ].map(([id, blueprintId], i) => ({
    id,
    blueprintId,
    position: { x: i * 25, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: player,
  }));
  const crew = useColonyStore().data;
  crew.settlers = 1;
  crew.clock = 0;
  allocateBeds(crew, ['home']);
  expect(
    await p.transact(({ production }) => {
      const bio = (production.biology = newBiosphere());
      bio.research = 96;
      const dome = (bio.beds.dome = newHabitat('dome'));
      dome.growth = 1;
      dome.forest = 1;
      dome.nutrients = 8;
      dome.flowers = flowerBeds.map((_, i) => ({ genes: wildFlower('dome', i), growth: 1 }));
      unitFor(production, 'lab').stock.soil = 3;
      return '';
    })
  ).toBe(true);
  const bed = () => p.data.biology?.beds.dome;
  return { pack, p, machine, crew, bed };
}

it('persists distinct seeds, spends two per splice and plants the chosen lineage only once', async () => {
  const { pack, p, bed } = await colony();
  const harvest = (index: number) => p.harvestFlower('dome', index);
  expect(await Promise.all([harvest(0), harvest(0)])).toEqual([true, false]);
  expect(pack.items[0].flower).not.toBe(pack.items[1].flower);
  expect(bed()?.flowers?.[0].growth).toBe(0.55);
  expect(await harvest(1)).toBe(true);
  expect(pack.items).toHaveLength(4);
  expect(new Set(pack.items.map((i) => i.stackId)).size).toBe(4);
  const [a, spare, b, other] = pack.items;
  expect(a).toMatchObject({
    id: 'flower_seed',
    quantity: 1,
    stackable: false,
    maxStackSize: 1,
    flower: wildFlower('dome', 0),
  });
  expect(new InventoryItem(a).clone().serialize().flower).toEqual(a.flower);
  expect(pack.getItemClass(a)?.getDescription()).toContain('Generation 1');
  const dials = { size: 1.42, petals: 13, curl: 0.2 };
  const result = crossFlower(wildFlower('dome', 0), wildFlower('dome', 1), dials);
  const study = () => p.studyFlowers('lab');
  const splice = () => p.spliceSeeds('lab', a.stackId, b.stackId, dials);
  for (let level = 0; level < 3; level++) {
    expect(await splice()).toBe(false);
    expect(await study()).toBe(true);
    expect(p.data.units.lab.stock.soil).toBe(2 - level);
  }
  expect(await study()).toBe(false);
  expect(await splice()).toBe(true);
  expect(await splice()).toBe(false);
  await pack.forceRefreshInventory(player);
  expect(pack.items.map((i) => i.stackId).slice(0, 2)).toEqual([spare.stackId, other.stackId]);
  expect(pack.items).toHaveLength(3);
  const child = pack.items[2];
  expect(child.flower).toEqual(result);
  expect(await p.plantFlower('dome', 2, child.stackId)).toBe(true);
  expect(await p.plantFlower('dome', 1, spare.stackId)).toBe(false);
  p.$reset();
  expect(await p.load()).toBe(true);
  expect(bed()?.flowers?.[2]).toEqual({ genes: result, growth: 0 });
  expect(bed()?.nutrients).toBe(0);
  expect(p.data.biology?.flowerStudy).toBe(3);
  expect(pack.items.map((i) => i.stackId)).toEqual([spare.stackId, other.stackId]);
  expect(await harvest(2)).toBe(false);
  expect(
    await p.transact(({ production }) => {
      unitFor(production, 'dome').stock.soil = 2;
      const sites = useBuildingStore().placedBuildings;
      for (let i = 0; i < 100; ++i) advanceBiology(production, sites, () => 1, { x: 0, z: 0 });
      return '';
    })
  ).toBe(true);
  expect(await harvest(2)).toBe(true);
  expect(pack.items.slice(2).map((i) => i.flower)).toEqual([result, result]);
});

it('rolls back partial harvests and rejects unavailable labs, stale selections and forged inputs', async () => {
  const { pack, p, bed, machine, crew } = await colony();
  const harvest = (i: number) => p.harvestFlower('dome', i);
  pack.maxInventorySize = 1;
  expect(await harvest(0)).toBe(false);
  expect(bed()?.flowers?.[0].growth).toBe(1);
  expect(pack.items).toHaveLength(0);
  pack.maxInventorySize = 2;
  machine.disabledBuildingIds.dome = true;
  expect(await harvest(0)).toBe(false);
  delete machine.disabledBuildingIds.dome;
  expect(await harvest(0.5)).toBe(false);
  expect(await harvest(0)).toBe(true);
  const [a, b] = pack.items.map((i) => i.stackId);
  const splice = () => p.spliceSeeds('lab', a, b);
  machine.disabledBuildingIds.power = true;
  expect(await splice()).toBe(false);
  delete machine.disabledBuildingIds.power;
  crew.residents[0].nutrition = 0;
  expect(await p.studyFlowers('lab')).toBe(false);
  crew.residents[0].nutrition = 100;
  expect(await p.spliceSeeds('lab', a, a)).toBe(false);
  expect(await p.spliceSeeds('lab', a, 'missing')).toBe(false);
  expect(await p.spliceSeeds('dome', a, b)).toBe(false);
  expect(
    await p.transact((d) => {
      d.items[0].flower = undefined;
      return spliceSeeds(d, 'lab', a, b);
    })
  ).toBe(false);
  expect(
    await p.transact((d) => {
      if (d.production.biology) d.production.biology.research = 95;
      return spliceSeeds(d, 'lab', a, b);
    })
  ).toBe(false);
  expect(await p.studyFlowers('lab')).toBe(true);
  expect(await p.spliceSeeds('lab', a, b, { size: NaN })).toBe(false);
  expect(pack.items).toHaveLength(2);
  expect(p.data.units.lab.stock.soil).toBe(2);
  expect(await splice()).toBe(true);
  expect(pack.items).toHaveLength(1);
});

function required<T>(value: T | undefined) {
  assert.isDefined(value);
  return value;
}

it('sows a crossed tree on open ground, preserves its descendants on reload and supports thinning', async () => {
  const { pack, p, bed } = await colony();
  const sites = useBuildingStore().placedBuildings;
  const site = sites[0];
  expect(
    await p.transact(({ production }) => {
      unitFor(production, 'dome').stock.soil = 9;
      for (let i = 0; i < 155; i++) advanceBiology(production, sites, () => 1, { x: 0, z: 0 });
      return '';
    })
  ).toBe(true);
  const plants = () => required(bed()?.plants);
  expect(plants().map((plant) => kindOf(plant.genes))).toEqual(['tree', 'vine', 'mushroom']);
  for (const plant of plants().slice(0, 2)) {
    expect(await p.managePlants('dome', { kind: 'collect', plantId: plant.id })).toBe(true);
  }
  expect(await p.spliceSeeds('lab', pack.items[0].stackId, pack.items[2].stackId)).toBe(true);
  const packet = pack.items[2];
  expect(packet.flower?.kinds).toEqual(['tree', 'vine']);
  const sow = (point: { x: number; z: number }, stackId = packet.stackId) =>
    p.managePlants('dome', { kind: 'plant', point, stackId });
  const supply = required(bed()).nutrients;
  expect(await sow({ x: 0, z: 4 })).toBe(false);
  expect(await sow({ x: NaN, z: 2 })).toBe(false);
  const plan = groundPlan(site, required(bed()), false, sites);
  const point = Array.from({ length: 41 }, (_, i) => ({ x: 2 + i * 0.1, z: -2 })).find(
    (pt) => !groundIssue(plan, pt, required(bed()))
  );
  assert.isDefined(point);
  expect(await sow(point)).toBe(true);
  expect(await sow(point, pack.items[0].stackId)).toBe(false);
  expect(pack.items).toHaveLength(2);
  expect(required(bed()).nutrients).toBeCloseTo(supply - 8);
  expect(plants()[3]).toMatchObject({ ...point, source: 'sown', genes: packet.flower });
  const simulate = (seconds: number) =>
    p.transact(({ production }) => {
      for (let i = 0; i < seconds; i++) advanceBiology(production, sites, () => 1, { x: 0, z: 0 });
      return '';
    });
  expect(await p.managePlants('dome', { kind: 'spread', enabled: false })).toBe(true);
  expect(await simulate(260)).toBe(true);
  expect(plants()).toHaveLength(4);
  expect(plants()[3].growth).toBe(1);
  expect(await p.managePlants('dome', { kind: 'spread', enabled: true })).toBe(true);
  const copy = JSON.parse(JSON.stringify(bed()));
  copy.nutrients = 13;
  for (let t = 0; t < 90; t++) advanceGrove(site, sites, copy, false, false);
  expect(copy.plants).toHaveLength(4);
  expect(await simulate(90)).toBe(true);
  const snapshot = JSON.parse(JSON.stringify(p.data));
  p.$reset();
  expect(await p.load()).toBe(true);
  expect(await simulate(620)).toBe(true);
  for (let i = 0; i < 620; i++) advanceBiology(snapshot, sites, () => 1, { x: 0, z: 0 });
  expect(plants()).toEqual(snapshot.biology.beds.dome.plants);
  expect(plants().length).toBeLessThanOrEqual(driftLimit);
  expect(Math.max(...plants().map((plant) => plant.genes.generation))).toBeGreaterThanOrEqual(4);
  for (const child of plants().slice(4)) {
    const parent = plants().find((plant) => plant.id === child.parent);
    assert.isDefined(parent);
    expect(child.genes.generation).toBe(parent.genes.generation + 1);
    expect(child.genes.kinds).toEqual(parent.genes.kinds);
    expect(child.genes.key).not.toBe(parent.genes.key);
  }
  const count = plants().length;
  expect(await p.managePlants('dome', { kind: 'thin', plantId: 1 })).toBe(false);
  expect(await p.managePlants('dome', { kind: 'thin', plantId: 4 })).toBe(true);
  expect(plants()).toHaveLength(count - 1);
  expect(validBiosphere(required(p.data.biology))).toBe(true);
  snapshot.biology.beds.dome.plants[4].parent = 99;
  expect(validBiosphere(snapshot.biology)).toBe(false);
});

it('plants in glass, replaces a habitat tray, and only grows a persistent pot with power', async () => {
  const { pack, p } = await colony();
  const sites = useBuildingStore().placedBuildings;
  sites.push({
    ...sites[0],
    id: 'glass',
    blueprintId: GLASSHOUSE,
    position: { x: 100, y: 0, z: 0 },
  });
  expect(
    await p.transact(({ production }) => {
      unitFor(production, 'glass').stock.soil = 4;
      for (let i = 0; i < 200; i++) advanceBiology(production, sites, () => 1, { x: 0, z: 0 });
      return '';
    })
  ).toBe(true);
  const plants = () => required(p.data.biology?.beds.glass.plants);
  expect(plants().map((plant) => kindOf(plant.genes))).toEqual([
    'tree',
    'vine',
    'mushroom',
    'flower',
  ]);
  for (const id of [1, 3])
    expect(await p.managePlants('glass', { kind: 'collect', plantId: id })).toBe(true);
  const [tree, other, cap, secondCap] = pack.items;
  sites.push({
    ...sites[0],
    id: 'tower',
    blueprintId: 'residential_tower_01',
    position: { x: 128, y: 0, z: 0 },
  });
  const slot = 'hydro-1';
  const pot = () => required(p.data.biology?.planters?.home[slot]);
  expect(
    await p.managePlants('home', { kind: 'pot', slot: 'missing', stackId: tree.stackId })
  ).toBe(false);
  expect(await p.managePlants('home', { kind: 'pot', slot, stackId: cap.stackId })).toBe(true);
  expect(pot().genes).toEqual(cap.flower);
  expect(await p.managePlants('home', { kind: 'pot', slot, stackId: tree.stackId })).toBe(false);
  expect(p.message).toMatch(/socket/);
  expect(pack.items.some((s) => s.stackId === tree.stackId)).toBe(true);
  expect(pot().genes).toEqual(cap.flower);
  expect(await p.managePlants('home', { kind: 'pot', slot, stackId: secondCap.stackId })).toBe(
    true
  );
  expect(
    await p.managePlants('tower', { kind: 'pot', slot: 'lobby-1', stackId: tree.stackId })
  ).toBe(true);
  expect(
    await p.managePlants('glass', { kind: 'plant', stackId: other.stackId, point: { x: -2, z: 2 } })
  ).toBe(true);
  expect(plants()[4].genes).toEqual(other.flower);
  p.$reset();
  expect(await p.load()).toBe(true);
  expect(pot().genes).toEqual(secondCap.flower);
  expect(p.data.biology?.planters?.tower['lobby-1'].genes).toEqual(tree.flower);
  expect(
    await p.transact(({ production }) => {
      const bio = required(production.biology);
      advancePlanters(bio, sites, () => 0, production);
      expect(bio.planters?.home[slot].growth).toBe(0);
      for (let i = 0; i < 135; i++) advancePlanters(bio, sites, () => 1, production);
      return '';
    })
  ).toBe(true);
  expect(await p.managePlants('home', { kind: 'pickPot', slot })).toBe(true);
  expect(pack.items.slice(-2).map((s) => s.flower)).toEqual([secondCap.flower, secondCap.flower]);
  expect(await p.managePlants('tower', { kind: 'pickPot', slot: 'lobby-1' })).toBe(true);
  expect(pack.items.slice(-2).map((s) => s.flower)).toEqual([tree.flower, tree.flower]);
  expect(pot().growth).toBe(0.55);
  const bio = required(p.data.biology);
  advancePlanters(
    bio,
    sites.filter((s) => s.id !== 'home' && s.id !== 'tower'),
    () => 1,
    p.data
  );
  expect(bio.planters).toEqual({});
});

it('awards discovery XP once, persists both parents and propagates a lab rename to copies and planted seeds', async () => {
  const { p, pack, bed } = await colony();
  expect(await p.harvestFlower('dome', 0)).toBe(true);
  expect(await p.harvestFlower('dome', 1)).toBe(true);
  const [a, a2, b, b2] = pack.items;
  const genes = crossFlower(wildFlower('dome', 0), wildFlower('dome', 1));
  expect(
    await p.spliceSeeds('lab', a.stackId, b.stackId, {
      art: { glow: { target: 'all', pattern: 'dots' } },
    })
  ).toBe(false);
  expect(pack.items).toHaveLength(4);
  expect(await p.spliceSeeds('lab', a.stackId, b.stackId, {}, ' Evening   bells ')).toBe(true);
  expect(p.data.biology?.botany?.xp).toBe(25);
  expect(await p.spliceSeeds('lab', a2.stackId, b2.stackId)).toBe(true);
  expect(p.data.biology?.botany?.xp).toBe(25);
  expect(pack.items.map((x) => x.flower?.name)).toEqual(['Evening bells', 'Evening bells']);
  expect(await p.plantFlower('dome', 2, pack.items[0].stackId)).toBe(true);
  expect(await p.renameSpecies('lab', wildFlower('dome', 0).key, 'Bad')).toBe(false);
  expect(await p.renameSpecies('lab', genes.key, 'A'.repeat(49))).toBe(false);
  expect(await p.renameSpecies('lab', genes.key, 'Dusk')).toBe(true);
  p.$reset();
  expect(await p.load()).toBe(true);
  await pack.forceRefreshInventory(player);
  expect(bed()?.flowers?.[2]?.genes.name).toBe('Dusk');
  expect(pack.items[0].name).toBe('Dusk seed');
  expect(p.data.biology?.botany?.species[genes.key].parents).toEqual([
    a.flower?.key,
    b.flower?.key,
  ]);
  expect(await p.renameSpecies('lab', genes.key, '')).toBe(true);
  expect(pack.items[0].flower).toEqual(genes);
  expect(bed()?.flowers?.[2]?.genes).toEqual(genes);
});

it('makes pioneers at the first staffed study and persists a sprayed lineage without duplicating packets', async () => {
  const { pack, p, machine } = await colony();
  const sites = useBuildingStore().placedBuildings;
  sites.push({ ...sites[3], id: 'reserve', position: { x: 150, y: 0, z: 0 } });
  sites.push({ ...sites[1], id: 'field', blueprintId: SEEDER, position: { x: 120, y: 0, z: 0 } });
  const study = async (n: number) =>
    p.transact(({ production }) => {
      assert(production.biology);
      production.biology.research = n;
      return '';
    });
  await study(17);
  await pack.addItem(player, new Water(6));
  const water = () => pack.items.find((i) => i.id === 'water')?.quantity;
  expect(await p.issuePioneer('lab', 'moss')).toBe(false);
  expect(water()).toBe(6);
  await study(18);
  expect(await p.issuePioneer('lab', 'moss'), p.message).toBe(true);
  expect(await p.issuePioneer('lab', 'mycelium')).toBe(true);
  const seeds = () => pack.items.filter((i) => i.flower);
  const [moss, mat] = seeds();
  await pack.addItem(player, new FlowerSeed(1, wildPlant('mars', 2, 'tree')));
  expect(await p.spliceSeeds('lab', seeds()[2].stackId, mat.stackId)).toBe(false);
  expect(await p.spraySeeds('field', moss.stackId)).toBe(false);
  expect(p.message).toMatch(/mycelium spores/);
  expect(water()).toBe(4);
  expect(await p.spliceSeeds('lab', mat.stackId, moss.stackId)).toBe(true);
  const [tree, child] = seeds();
  expect(await p.spraySeeds('field', tree.stackId)).toBe(false);
  machine.disabledBuildingIds.field = true;
  expect(await p.spraySeeds('field', child.stackId)).toBe(false);
  delete machine.disabledBuildingIds.field;
  expect(water()).toBe(4);
  const spray = () => p.spraySeeds('field', child.stackId);
  expect(await Promise.all([spray(), spray()])).toEqual([true, false]);
  expect(water()).toBe(3);
  expect(await p.waterStand('field')).toBe(true);
  assert(child.flower);
  const key = child.flower.key;
  expect(await p.renameSpecies('lab', key, 'North Star')).toBe(true);
  expect(
    await p.transact(({ production }) => {
      for (let i = 0; i < 121; i++)
        advanceBiology(production, sites, () => 1, useColonyStore().waterContext().engineOrigin);
      return '';
    })
  ).toBe(true);
  p.$reset();
  expect(await p.load()).toBe(true);
  const stand = () => {
    const field = p.data.biology?.stands?.field;
    assert(field);
    return field;
  };
  expect(stand().plants[0].genes.name).toBe('North Star');
  expect(stand().plants.length).toBeGreaterThan(1);
  expect(stand().water).toBe(1);
  expect(await p.harvestStand('field', 1)).toBe(true);
  expect(await p.harvestStand('field', 1)).toBe(false);
  expect(seeds().filter((i) => i.flower?.key === key)).toHaveLength(2);
  expect(await p.clearStand('field', 1)).toBe(true);
  expect(stand().plants[0].id).not.toBe(1);
});

it('checks site fertility at sowing and credits a hardy outdoor tree exactly once after a reload', async () => {
  const { pack, p } = await colony();
  const sites = useBuildingStore().placedBuildings;
  sites.push({ ...sites[3], id: 'reserve', position: { x: 150, y: 0, z: 0 } });
  const site = { ...sites[1], id: 'field', blueprintId: SEEDER, position: { x: 120, y: 0, z: 0 } };
  sites.push(site);
  const origin = useColonyStore().waterContext().engineOrigin;
  const donor = crossFlower(pioneerSeed('moss'), pioneerSeed('mycelium'));
  const hardy = crossFlower(crossFlower(wildPlant('mars', 2, 'tree'), donor), donor);
  await pack.addItem(player, new FlowerSeed(1, hardy));
  const spray = () => p.spraySeeds('field', pack.items[0].stackId);
  await p.transact(({ production }) => {
    assert(production.biology);
    book(production.biology).xp = 275;
    return '';
  });
  expect(await spray()).toBe(false);
  expect(p.message).toMatch(/Poor soil/);
  await p.transact(({ production }) => {
    assert(production.biology);
    production.biology.patches.alpha = {
      x: origin.x + 120,
      z: origin.z,
      quality: 0.6,
      radius: 8,
      carry: 0,
    };
    return '';
  });
  expect(await spray()).toBe(false);
  expect(pack.items[0].flower).toEqual(hardy);
  await pack.addItem(player, new Water(3));
  expect(await spray(), p.message).toBe(true);
  for (let i = 0; i < 2; i++) expect(await p.waterStand('field')).toBe(true);
  await p.transact(({ production }) => {
    for (let i = 0; i < 195; i++) advanceBiology(production, sites, () => 1, origin);
    return '';
  });
  const pick = () => p.pickOutdoorFruit('field', 1);
  expect(await Promise.all([pick(), pick()])).toEqual([true, false]);
  p.$reset();
  expect(await p.load()).toBe(true);
  const b = p.data.biology;
  const receipt = planPantry([site], { food: 0, disabled: {}, gardenReceipts: {} }, 1, b);
  expect(receipt.food).toBe(2);
  expect(
    planPantry([site], { food: 2, disabled: {}, gardenReceipts: receipt.receipts }, 1, b).food
  ).toBe(2);
  expect(b?.stands?.field.plants[0]).toMatchObject({ growth: 1, fruit: 0 });
});
