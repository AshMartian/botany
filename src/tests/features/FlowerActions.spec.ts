import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { DOME, LAB, advanceBiology, newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { crossFlower, flowerBeds, wildFlower } from '@/models/biology/FlowerGenes';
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
