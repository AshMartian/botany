import 'fake-indexeddb/auto';
import { ColonyDraft } from '@/services/ColonySession';
import { initial } from '@/models/ColonyState';
import { freshStorage, seedSites } from '../persistence/gameStorage';
import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { advanceSoy, newSoyTray, soyDemand, soySlots } from '@/models/biology/Soy';
import { newBiosphere } from '@/models/biology/Biosphere';
import { pioneerSeed } from '@/models/biology/FlowerGenes';
import { FlowerSeed } from '@/models/inventory/items/Biology';
import { buildUndoIssue } from '@/models/machines/ConstructionHistory';
import { FARM, type Circuit } from '@/models/machines/Irrigation';
import { newProduction, productionItem, restoreProduction } from '@/models/machines/Production';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { planInventoryAddition, useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useRecoveryStore } from '@/stores/recoveryStore';

freshStorage();
const id = 'greenhouse';
const site = {
  id,
  blueprintId: FARM,
  anchorVersion: 2 as const,
  position: { x: 0, y: 0, z: 0 },
  globalPosition: { x: 200, y: 0, z: 100 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'soy',
  paidMaterials: { Iron: 2, Silicon: 2, Water: 1 },
};
const water = new Map<string, Circuit>([
  [
    id,
    {
      litresPerMinute: 1,
      clients: 1,
      links: [],
      status: 'Irrigating',
      storedDelta: 0,
      drawn: 0,
    },
  ],
]);
const count = (item: string) =>
  useInventoryStore()
    .items.filter((i) => i.id === item)
    .reduce((s, i) => s + i.quantity, 0);
async function farm(seeds = 48) {
  localStorage.clear();
  setActivePinia(createPinia());
  WorldManager.setGlobalPlayerPosition(new Vector3(200, 0, 100));
  usePlayerStore().setPlayerId('soy');
  const p = useProductionStore();
  const pack = useInventoryStore();
  await pack.initializeInventory('soy');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], 'soy');
  db.close();
  const buildings = useBuildingStore();
  buildings.placedBuildings = [site];
  await seedSites([site]);
  expect(await p.load()).toBe(true);
  expect(
    await p.transact((draft) => {
      draft.production.soy = {};
      draft.production.biology = newBiosphere();
      for (const item of [productionItem('soil'), productionItem('soy_seed', seeds)])
        draft.items = planInventoryAddition(draft.items, item, pack.maxInventorySize).items;
      return '';
    })
  ).toBe(true);
  return p;
}

it('keeps legacy saves identifiable, rejects malformed trays and preserves paid progress', () => {
  const production = newProduction();
  expect(restoreProduction(production).soy).toBeUndefined();
  expect(soyDemand(production, id)).toBe(0);
  const tray = newSoyTray(14);
  production.soy = { [id]: tray };
  for (let n = 0; n < 10; n++) advanceSoy(tray, 0.5);
  advanceSoy(tray, 0);
  expect(restoreProduction(JSON.parse(JSON.stringify(production))).soy?.[id].progress).toBe(5);
  for (const invalid of [
    { planted: 15 },
    { planted: -1 },
    { soil: false },
    { progress: 31 },
    { enrichedPots: 57 },
    { bonusFood: 1 },
    { biomass: 1 },
    { savedSeeds: 1 },
  ])
    expect(() =>
      restoreProduction({ ...production, soy: { [id]: { ...tray, ...invalid } } })
    ).toThrow(/Garden/);
});

it('charges one batch only and restarts after a persisted harvest without draining the pack', async () => {
  const p = await farm();
  expect(await Promise.all([p.sowSoy(id), p.sowSoy(id)])).toEqual([true, false]);
  expect(count('soil')).toBe(0);
  expect(count('soy_seed')).toBe(34);
  expect(buildUndoIssue(p.data, id)).toContain('Garden');
  for (let n = 0; n < 29; n++) await p.tick(undefined, water);
  await p.tick(undefined, new Map());
  expect(p.data.soy?.[id]).toMatchObject({ progress: 29, produce: 0, biomass: 0 });
  p.$reset();
  expect(await p.load()).toBe(true);
  await p.tick(undefined, water);
  expect(p.data.soy?.[id]).toMatchObject({
    progress: 0,
    produce: 1,
    biomass: 1,
    planted: 14,
    lastReplanted: true,
  });
  expect(await p.setSoyAuto(id, false)).toBe(true);
  expect(p.data.soy?.[id].lastReplanted).toBe(true);
  expect(await Promise.all([p.collectSoy(id), p.collectSoy(id)])).toEqual([true, false]);
  expect(count('biomass')).toBe(1);
  for (let n = 0; n < 30; n++) await p.tick(undefined, water);
  expect(p.data.soy?.[id]).toMatchObject({
    planted: 0,
    produce: 2,
    biomass: 1,
    lastReplanted: false,
  });
  expect(count('soy_seed')).toBe(48);
  expect(await p.sowSoy(id)).toBe(true);
  expect(count('soy_seed')).toBe(34);
});

it('fails atomically when seeds run short, and holds returned seeds when the pack fills', async () => {
  let p = await farm(13);
  expect(await p.sowSoy(id)).toBe(false);
  expect(count('soil')).toBe(1);
  expect(count('soy_seed')).toBe(13);
  p = await farm(14);
  expect(await p.setSoyAuto(id, false)).toBe(true);
  expect(await p.sowSoy(id)).toBe(true);
  const pack = useInventoryStore();
  pack.maxInventorySize = 0;
  await p.transact(({ production }) => {
    production.soy![id].progress = 29;
    return '';
  });
  await p.tick(undefined, water);
  expect(p.data.soy?.[id]).toMatchObject({ savedSeeds: 14, biomass: 1, planted: 0 });
  expect(await p.collectSoy(id)).toBe(false);
  expect(await p.sowSoy(id)).toBe(true);
  expect(p.data.soy?.[id]).toMatchObject({ savedSeeds: 0, planted: 14 });
});

it('reserves specialty cups, pays proportional harvests and refunds displaced soy only once', async () => {
  const p = await farm();
  async function flower(slot: string) {
    const seed = new FlowerSeed(1, pioneerSeed('moss')).serialize();
    await p.transact((draft) => {
      draft.items = planInventoryAddition(draft.items, seed, 40).items;
      return '';
    });
    const stackId = useInventoryStore().items.find((i) => i.id === 'flower_seed')!.stackId;
    expect(await p.managePlants(id, { kind: 'pot', slot, stackId }), p.message).toBe(true);
  }
  await flower('ring-1');
  expect(soySlots(p.data, id)).toBe(13);
  expect(await p.sowSoy(id)).toBe(true);
  expect(count('soy_seed')).toBe(35);
  await flower('ring-2');
  await flower('ring-2');
  expect(count('soy_seed')).toBe(36);
  expect(soyDemand(p.data, id)).toBeCloseTo(12 / 14);
  expect(p.data.soy?.[id].planted).toBe(12);
  const recovery = useRecoveryStore();
  expect(recovery.blocked(id, 'pack')).toContain('Specialty');
  expect(recovery.blocked(id, 'salvage')).toContain('Specialty');
  for (const slot of ['ring-1', 'ring-2']) {
    expect(await p.managePlants(id, { kind: 'liftPot', slot })).toBe(true);
    expect(await p.managePlants(id, { kind: 'liftPot', slot })).toBe(false);
  }
  expect(count('flower_seed')).toBe(2);
  expect(soySlots(p.data, id)).toBe(14);
  expect(recovery.blocked(id, 'pack')).toBe('');
  const tray = newSoyTray(12);
  for (let n = 0; n < 30 * 7; n++) advanceSoy(tray, 12 / 14);
  expect(tray).toMatchObject({ harvests: 7, produce: 6, biomass: 6 });
});

it.each(['pack', 'salvage'] as const)('returns garden supplies once on %s', async (mode) => {
  const p = await farm();
  await p.sowSoy(id);
  await p.transact(({ production }) => {
    production.soy![id].progress = 29;
    return '';
  });
  await p.tick(undefined, water);
  const r = useRecoveryStore();
  expect(r.blocked(id, mode)).toContain('pantry');
  // A stale preview must not allow removal before the authoritative pantry receipt.
  useColonyStore().data.gardenReceipts['soy:' + id] = 1;
  expect(await r.recover(id, mode)).toBe(false);
  await p.tick(undefined, 'colony');
  expect(useColonyStore().data.gardenReceipts['soy:' + id]).toBe(1);
  expect(await r.recover(id, mode)).toBe(true);
  expect(p.data.soy?.[id]).toBeUndefined();
  expect(await r.collect('building:' + id)).toBe(true);
  expect(await r.collect('building:' + id)).toBe(false);
  expect(count('soy_seed')).toBe(48);
  expect(count('soil')).toBe(1);
  expect(count('biomass')).toBe(1);
});

it('issues one starter kit per player, migrates only existing gardens and retries a full pack atomically', async () => {
  const { prepareSoy } = await import('@/stores/soySetup');
  const draft = {
    colony: new ColonyDraft(initial()),
    production: newProduction(),
    items: [] as ReturnType<typeof planInventoryAddition>['items'],
    polarSpent: {},
  };
  prepareSoy(draft, [site], 'one', 1);
  expect(draft.items).toEqual([]);
  expect(draft.production.soy?.[id]?.planted).toBe(14);
  const next = { ...site, id: 'new' };
  prepareSoy(draft, [site, next], 'one', 2);
  prepareSoy(draft, [site, next], 'one', 2);
  expect(draft.production.soy?.new).toBeUndefined();
  expect(draft.items.map((i) => [i.id, i.quantity])).toEqual([
    ['soy_seed', 48],
    ['soil', 1],
  ]);
  draft.items = [];
  prepareSoy(draft, [site, next], 'one', 2);
  expect(draft.items).toEqual([]);
  prepareSoy(draft, [site, next], 'two', 2);
  expect(draft.items.map((i) => i.quantity)).toEqual([48, 1]);
});

it('ties water, air, quest and pantry to actual crops and credits each harvest once across reloads', async () => {
  const { useQuestStore } = await import('@/stores/questStore');
  const p = await farm();
  const colony = useColonyStore();
  const sites = useBuildingStore().placedBuildings;
  sites.push(
    { ...site, id: 'tank', blueprintId: 'water_tank_01' },
    { ...site, id: 'sun', blueprintId: 'solar_array_01' }
  );
  await colony.edit((d) => {
    d.stored.tank = 8;
  });
  const oxygen = colony.data.atmosphere.oxygen;
  const tick = async () => {
    await p.tick(undefined, 'colony');
  };
  await tick();
  expect(colony.data.stored.tank).toBe(8);
  expect(colony.data.food).toBe(0);
  expect(colony.data.atmosphere.oxygen).toBe(oxygen);
  const quest = () => useQuestStore().objectives.find((q) => q.id === 'food');
  expect(quest()?.section).toBe('soy-tray');
  expect(await p.sowSoy(id)).toBe(true);
  expect(await p.setSoyAuto(id, false)).toBe(true);
  for (let i = 0; i < 30; i++) await tick();
  expect(colony.data.stored.tank).toBeCloseTo(7.5);
  expect(colony.data.atmosphere.oxygen).toBeGreaterThan(oxygen);
  await tick();
  expect(quest()?.complete).toBe(true);
  expect(colony.data.food).toBe(1);
  await colony.save();
  colony.$reset();
  await p.load(sites);
  await tick();
  expect(colony.data.food).toBe(1);
  expect(colony.data.stored.tank).toBeCloseTo(7.5);
  expect(p.data.soy?.[id].planted).toBe(0);
});

it('keeps overflow from two harvests claimable when only half a ration fits', async () => {
  const { planPantry } = await import('@/stores/colonyStore');
  const a = { ...newSoyTray(14), harvests: 1, produce: 1 };
  const sites = [site, { ...site, id: 'two' }];
  const soy = { [id]: a, two: a };
  const first = planPantry(
    sites,
    { food: 23.5, settlers: 23, disabled: {}, gardenReceipts: {} },
    1,
    undefined,
    soy
  );
  expect(first.food).toBe(24);
  const next = planPantry(
    sites,
    { food: 0, settlers: 1, disabled: {}, gardenReceipts: first.receipts },
    1,
    undefined,
    soy
  );
  expect(next.food).toBe(1.5);
  expect(next.receipts).toEqual({ ['soy:' + id]: 1, 'soy:two': 1 });
});

const belt = (from: string, to: string) => ({
  from,
  to,
  id: from + '-' + to,
  kind: 'belt' as const,
  item: 'food',
  auto: true,
  reserve: 0,
  paused: false,
  fast: false,
  sections: 2,
  bends: [],
  progress: 0,
});

it('protects the first pantry ration and ships subsequent food through storage, freezer and restaurant exactly once', async () => {
  const p = await farm();
  const colony = useColonyStore();
  const sites = useBuildingStore().placedBuildings;
  for (const blueprintId of [
    'storage_depot_01',
    'freezer_01',
    'restaurant_01',
    'water_tank_01',
    'solar_array_01',
    'wind_turbine_01',
  ]) {
    sites.push({ ...site, id: blueprintId, blueprintId });
  }
  await colony.edit((d) => {
    d.stored.water_tank_01 = 8;
  });
  expect(await p.sowSoy(id)).toBe(true);
  expect(
    await p.transact(({ production }) => {
      production.lines = [
        belt(id, 'storage_depot_01'),
        belt('storage_depot_01', 'freezer_01'),
        belt('freezer_01', 'restaurant_01'),
      ];
      return '';
    }),
    p.message
  ).toBe(true);
  const tick = async (seconds: number) => {
    for (let k = 0; k < seconds; k++) await p.tick(undefined, 'colony');
  };
  await tick(31);
  expect(colony.data.food).toBe(1);
  expect(await p.packSoyFood(id)).toBe(false);
  await tick(35);
  expect(p.data.soy?.[id]).toMatchObject({ produce: 2, packed: 1, biomass: 2 });
  expect(colony.data.food).toBe(1);
  expect(p.data.units.storage_depot_01.stock.food).toBe(1);
  await colony.save();
  colony.$reset();
  await p.load(sites);
  await tick(12);
  expect(p.data.units.restaurant_01.stock.food).toBe(1);
  expect(p.data.units.storage_depot_01.stock.food).toBe(0);
  expect(p.data.units.freezer_01.stock.food).toBe(0);
  expect(colony.data.food).toBe(1);
  expect(await p.transfer('restaurant_01', 'food', 1, 'withdraw')).toBe(true);
  expect(count('food')).toBe(1);
  expect(await p.transfer('freezer_01', 'food', 1, 'deposit')).toBe(true);
  expect(await p.transfer('freezer_01', 'soy_seed', 1, 'deposit')).toBe(false);
  expect(await p.transfer(id, 'soy_seed', 1, 'deposit')).toBe(false);
});
it('keeps surplus local, pauses ripe without water and resumes once a bin slot opens', async () => {
  const p = await farm();
  const sites = useBuildingStore().placedBuildings;
  const colony = useColonyStore();
  for (const blueprintId of ['water_tank_01', 'grocery_01', 'wind_turbine_01'])
    sites.push({ ...site, id: blueprintId, blueprintId });
  await colony.edit((d) => {
    d.stored.water_tank_01 = 8;
    d.food = 24;
  });
  expect(await p.sowSoy(id)).toBe(true);
  // The greenhouse no longer withdraws pooled pantry food.
  expect(await p.packSoyFood(id)).toBe(false);
  await p.tick(undefined, 'colony');
  expect(colony.data.stored.water_tank_01).toBeCloseTo(8 - 1 / 60);
  const before = colony.data.stored.water_tank_01;
  expect(
    await p.transact(({ production }) => {
      production.soy![id].progress = 29;
      production.units[id].stock.food = 8;
      return '';
    }),
    p.message
  ).toBe(true);
  await p.tick(undefined, 'colony');
  expect(p.data.soy?.[id]).toMatchObject({ progress: 30, harvests: 0 });
  expect(soyDemand(p.data, id)).toBe(0);
  await p.tick(undefined, 'colony');
  expect(colony.data.stored.water_tank_01).toBeCloseTo(before - 1 / 60, 5);
  expect(await p.packSoyFood(id)).toBe(true);
  expect(count('food')).toBe(1);
  expect(p.data.units[id].stock.food).toBe(7);
  await p.tick(undefined, 'colony');
  expect(colony.data.stored.water_tank_01).toBeCloseTo(before - 1 / 60, 5);
  expect(colony.data.food).toBe(24);
  expect(p.data.soy?.[id]).toMatchObject({ progress: 0, harvests: 1, packed: 1 });
  expect(p.data.units[id].stock.food).toBe(8);
  expect(await p.collectSoy(id)).toBe(true);
  expect(count('biomass')).toBe(1);
  expect(count('food')).toBe(1);
  expect(
    await p.transact(({ production }) => {
      production.lines = [belt(id, 'grocery_01')];
      production.units.grocery_01.stock.food = 7;
      return '';
    })
  ).toBe(true);
  for (let t = 0; t < 4; t++) await p.tick(undefined, 'colony');
  expect(p.data.units.grocery_01.stock.food).toBe(8);
  expect(p.data.units[id].stock.food).toBe(7);
});

it('carries mixed crop fractions through reload and route changes independent of pantry credit', async () => {
  const { planPantry } = await import('@/stores/colonyStore');
  const { growSoy } = await import('@/stores/soyActions');
  const sites = [site, { ...site, id: 'cold', blueprintId: 'freezer_01' }];
  const colony = new ColonyDraft(initial());
  colony.data.food = 1;
  const draft = { production: newProduction(), colony, items: [], polarSpent: {} };
  draft.production.soy = { [id]: newSoyTray(12) };
  draft.production.lines = [belt(id, 'cold')];
  for (let t = 0; t < 30; t++) growSoy(draft, sites, water);
  const pantry = () => planPantry(sites, colony.data, 1, undefined, draft.production.soy);
  expect(pantry().food).toBe(1);
  expect(draft.production.soy[id].packing).toBeCloseTo(12 / 14);
  draft.production = restoreProduction(JSON.parse(JSON.stringify(draft.production)));
  for (let t = 0; t < 30; t++) growSoy(draft, sites, water);
  expect(draft.production.units[id].stock.food).toBe(1);
  expect(pantry().food).toBe(1);
  draft.production.lines![0].paused = true;
  growSoy(draft, sites, new Map());
  expect(pantry().food).toBe(1);
  expect(draft.production.soy?.[id].packing).toBeCloseTo(10 / 14);
  for (let t = 0; t < 30; t++) growSoy(draft, sites, water);
  expect(draft.production.units[id].stock.food).toBe(2);
  expect(draft.production.soy?.[id].packing).toBeCloseTo(8 / 14);
});

it('keeps frozen stock safe when the freezer loses power and caps the next delivery at 48', async () => {
  const { advanceProduction, unitFor } = await import('@/models/machines/Production');
  const state = newProduction();
  const sites = [
    site,
    { ...site, id: 'cold', blueprintId: 'freezer_01' },
    { ...site, id: 'shop', blueprintId: 'grocery_01' },
  ];
  state.lines = [belt(id, 'cold'), belt('cold', 'shop')];
  unitFor(state, id).stock.food = 2;
  unitFor(state, 'cold').stock.food = 47;
  const run = (off: string) => {
    for (let t = 0; t < 8; t++) advanceProduction(state, sites, (s) => Number(s.id !== off), {});
  };
  run('cold');
  expect(state.units.cold.stock.food).toBe(47);
  expect(state.units.shop.stock.food).toBeUndefined();
  run('shop');
  expect(state.units.cold.stock.food).toBe(48);
  expect(state.units[id].stock.food).toBe(1);
  run(id);
  expect(state.units.cold.stock.food).toBe(46);
  expect(state.units.shop.stock.food).toBe(2);
});

it('feeds biomass to the digester and food to the freezer without duplicating the harvest', async () => {
  const { growSoy } = await import('@/stores/soyActions');
  const { advanceProduction } = await import('@/models/machines/Production');
  const sites = [
    site,
    { ...site, id: 'cold', blueprintId: 'freezer_01' },
    { ...site, id: 'bio', blueprintId: 'digester_01' },
  ];
  const colony = new ColonyDraft(initial());
  colony.data.food = 1;
  const production = newProduction();
  production.soy = { [id]: newSoyTray(14) };
  production.lines = [belt(id, 'bio'), belt(id, 'cold')];
  for (let t = 0; t < 30; t++)
    growSoy({ production, colony, items: [], polarSpent: {} }, sites, water);
  expect(production.units[id].stock).toMatchObject({ food: 1, biomass: 1 });
  expect(production.soy[id].biomass).toBe(0);
  for (let t = 0; t < 8; t++) advanceProduction(production, sites, () => 1, {});
  expect(production.units.cold.stock.food).toBe(1);
  expect(production.units.bio.stock.biomass).toBe(1);
  expect(production.units[id].stock).toMatchObject({ food: 0, biomass: 0 });
});

it('answers a factory biomass request through a shared depot and reserves the last digester slot for water', async () => {
  const { advanceProduction, unitFor } = await import('@/models/machines/Production');
  const { growSoy } = await import('@/stores/soyActions');
  const sites = [
    site,
    { ...site, id: 'depot', blueprintId: 'storage_depot_01' },
    { ...site, id: 'factory', blueprintId: 'industrial_factory_01', factoryLayout: 1 as const },
    { ...site, id: 'bio', blueprintId: 'digester_01' },
  ];
  const production = newProduction();
  production.soy = { [id]: { ...newSoyTray(14), harvests: 1, produce: 1, biomass: 1 } };
  production.lines = [
    belt(id, 'depot'),
    belt('depot', 'factory'),
    { ...belt('depot', 'bio'), auto: false },
  ];
  const mill = unitFor(production, 'factory');
  mill.bays = [{ kind: 'mill', recipeId: 'digest_crop_residue', progress: 0, batches: 1 }];
  const digester = unitFor(production, 'bio');
  digester.stock.food = 31;
  const colony = new ColonyDraft(initial());
  colony.data.food = 1;
  growSoy({ production, colony, items: [], polarSpent: {} }, sites, new Map());
  for (let t = 0; t < 16; t++) advanceProduction(production, sites, () => 1, {});
  expect(mill.stock.biomass).toBe(1);
  expect(digester.stock.food).toBe(31);
  expect(production.units.depot.stock.food).toBe(1);
});

it('waits for both bonus slots, then spends one dose for one extra food only', async () => {
  const { growSoy } = await import('@/stores/soyActions');
  const colony = new ColonyDraft(initial());
  colony.data.food = 1;
  const draft = { production: newProduction(), colony, items: [], polarSpent: {} };
  draft.production.soy = { [id]: newSoyTray(14) };
  draft.production.units[id] = {
    stock: { enriched_soil: 1, spoiled_food: 4 },
    progress: 0,
    batches: 0,
  };
  const grow = (ticks: number) => {
    for (let i = 0; i < ticks; i++) growSoy(draft, [site], water);
  };
  grow(30 * 4);
  const tray = () => draft.production.soy![id];
  expect(tray()).toMatchObject({ harvests: 3, produce: 3, enrichedPots: 14, progress: 30 });
  expect(draft.production.units[id].stock).toMatchObject({ enriched_soil: 0, food: 3 });
  draft.production = restoreProduction(JSON.parse(JSON.stringify(draft.production)));
  grow(3);
  expect(tray().harvests).toBe(3);
  draft.production.units[id].stock.spoiled_food--;
  growSoy(draft, [site], new Map());
  expect(draft.production.units[id].stock.food).toBe(5);
  expect(tray()).toMatchObject({
    harvests: 4,
    biomass: 4,
    produce: 5,
    enrichedPots: 0,
    planted: 14,
    progress: 0,
  });
  draft.production = restoreProduction(JSON.parse(JSON.stringify(draft.production)));
  draft.production.units[id].stock.spoiled_food--;
  grow(30);
  expect(tray()).toMatchObject({ harvests: 5, produce: 6, biomass: 5 });
});

it('counts fertilized pots on mixed trays and spends queued doses only as needed', async () => {
  const { growSoy } = await import('@/stores/soyActions');
  const colony = new ColonyDraft(initial());
  colony.data.food = 1;
  const production = newProduction();
  production.soy = { [id]: newSoyTray(12) };
  production.units[id] = { stock: { enriched_soil: 1 }, progress: 0, batches: 0 };
  const grow = (ticks: number) => {
    for (let i = 0; i < ticks; i++)
      growSoy({ production, colony, items: [], polarSpent: {} }, [site], water);
  };
  grow(30 * 4);
  expect(production.soy[id]).toMatchObject({ enrichedPots: 8, biomass: 3 });
  expect(production.units[id].stock.food).toBe(3);
  production.units[id].stock.enriched_soil++;
  grow(30);
  expect(production.soy[id]).toMatchObject({ enrichedPots: 52, bonusFood: 1, biomass: 4 });
  expect(production.units[id].stock).toMatchObject({ enriched_soil: 0, food: 5 });
});

it('can sow directly with enriched soil, charging one dose without ordinary soil', async () => {
  const p = await farm();
  expect(
    await p.transact((draft) => {
      draft.items = planInventoryAddition(
        draft.items.filter((item) => item.id !== 'soil'),
        productionItem('enriched_soil'),
        30
      ).items;
      return '';
    })
  ).toBe(true);
  expect(await p.sowSoy(id), p.message).toBe(true);
  expect(count('enriched_soil')).toBe(0);
  expect(p.data.soy?.[id]).toMatchObject({ enrichedPots: 56, soil: true, planted: 14 });
});

it('tops off a missing reserve from a stopped tray, keeping ages and leaving all surplus local', async () => {
  const { growSoy } = await import('@/stores/soyActions');
  const colony = new ColonyDraft(initial());
  const production = newProduction();
  production.soy = {
    [id]: { ...newSoyTray(), soil: true, auto: false, harvests: 3, produce: 3, packed: 3 },
  };
  production.units[id] = {
    stock: { food: 3 },
    progress: 0,
    batches: 0,
    foodAges: { 600: 2, 4200: 1 },
  };
  for (let i = 0; i < 2; i++)
    growSoy({ production, colony, items: [], polarSpent: {} }, [site], new Map());
  expect(colony.data.food).toBe(1);
  expect(production.pantryFood?.foodAges).toEqual({ 4200: 1 });
  expect(production.units[id]).toMatchObject({ stock: { food: 2 }, foodAges: { 600: 2 } });
  expect(production.soy[id].packed).toBe(3);
});
