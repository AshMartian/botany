import { freshStorage, seedColony } from '../persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { levelStart } from '@/models/ColonyLevels';
import { activeIds } from '@/models/QuestProgress';
import { CraftingRegistry, isRefineryRecipe } from '@/models/building/CraftingRecipe';
import {
  borerPartIds,
  borerParts,
  BORER_KIT,
  BORER_LEVEL,
  BORER_RECIPE,
} from '@/models/machines/BorerCrafting';
import { BORE_TRAINING, newBorer } from '@/models/machines/Borer';
import { starterLine } from '@/models/machines/FactoryStarters';
import { ingredientId } from '@/models/machines/FactoryBays';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import { planCrafting, planMaterials } from '@/models/machines/Progression';
import {
  advanceProduction,
  unitFor,
  usedCapacity,
  recipeInputs,
  bufferCapacity,
  PRODUCTION_CYCLE_SECONDS,
  type ProductionState,
} from '@/models/machines/Production';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useQuestStore } from '@/stores/questStore';
import { useGuidanceStore } from '@/stores/guidanceStore';

const player = 'borer-crafting';
const site = (id: string, blueprintId: string) => ({
  id,
  blueprintId,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: player,
});
const factory = { ...site('floor', 'industrial_factory_01'), factoryLayout: 1 as const };
const generators = Array.from({ length: 7 }, (_, i) => site('sun' + i, 'solar_array_01'));
const kitPlan = planCrafting(BORER_RECIPE, {});
const line = starterLine('borer');
const equipment = planMaterials(line.cost, {});
type Stock = Record<string, number>;
function draw(bank: Stock, destination: Stock, id: string, amount: number) {
  expect(bank[id], id).toBeGreaterThanOrEqual(amount);
  bank[id] -= amount;
  destination[id] = (destination[id] ?? 0) + amount;
}

// Keep each machine batch inside the buffer limit. Debit raw ore from
// storage, then return the actual output so later batches can consume it.
function refine(state: ProductionState, processor: string, supply: typeof kitPlan) {
  const bank = unitFor(state, 'storage').stock;
  for (const [name, q] of Object.entries(supply.gather)) {
    const id = ingredientId(name);
    bank[id] = (bank[id] ?? 0) + q;
  }
  expect(usedCapacity(state.units.storage)).toBeLessThanOrEqual(bufferCapacity('storage_depot_01'));
  for (const { recipeId, batches } of supply.steps) {
    const refining = isRefineryRecipe(recipeId);
    if (!refining && CraftingRegistry.getById(recipeId)?.requiresFactory) continue;
    const machine = refining
      ? site(processor + '-refinery', 'refinery_01')
      : site(processor, 'replicator_01');
    const unit = unitFor(state, machine.id);
    const inputs = recipeInputs(recipeId);
    const capacity = bufferCapacity(machine.blueprintId);
    for (let i = 0; i < batches; i++) {
      for (const [id, q] of Object.entries(inputs)) draw(bank, unit.stock, id, q);
      expect(usedCapacity(unit)).toBeLessThanOrEqual(capacity);
      unit.recipeId = recipeId;
      unit.batches = 1;
      for (let t = 0; t < 2 * PRODUCTION_CYCLE_SECONDS && unit.batches; t++)
        advanceProduction(state, [machine], () => 1, {}, undefined, undefined, BORER_LEVEL);
      expect(unit.batches, recipeId + ' / ' + unit.status).toBe(0);
      for (const [id, q] of Object.entries(unit.stock)) if (q) draw(unit.stock, bank, id, q);
    }
  }
}

function run(state: ProductionState, seconds: number, powered: boolean) {
  const sites = powered ? [factory, ...generators] : [factory];
  for (let i = 0; i < seconds; i++) {
    const energy = dispatchFactoryEnergy(state, sites, {});
    advanceProduction(
      state,
      sites,
      () => 1,
      {},
      undefined,
      undefined,
      BORER_LEVEL,
      energy.gridEfficiency,
      energy
    );
  }
}

freshStorage();
it('requires a paid multi-stage factory build, persists belt cargo, then releases one kit into the pack', async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  const inventory = useInventoryStore();
  await inventory.initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], player);
  db.close();
  inventory.items = [];
  const buildings = useBuildingStore();
  buildings.placedBuildings = [
    factory,
    site('storage', 'storage_depot_01'),
    site('processor', 'replicator_01'),
    site('processor-2', 'replicator_01'),
    ...generators,
  ];
  const colony = useColonyStore();
  const production = useProductionStore();
  expect(await production.load()).toBe(true);
  const quests = useQuestStore();
  const chapter = () => quests.objectives.filter((q) => q.chapter === 'tunnel-boring');
  const activeJobs = () => activeIds(quests.objectives).filter((id) => id.startsWith('borer-'));
  expect(chapter()).toHaveLength(8);
  expect(activeJobs()).toEqual([]);
  expect(line.level).toBe(BORER_LEVEL);
  expect(line.power).toBe(79.5);
  expect(line.cost).toEqual({ Iron: 15, Wire: 11, 'Silicon Wafer': 3 });
  expect(equipment.gather).toEqual({ 'Iron Ore': 46, 'Silica Ore': 8 });
  expect(equipment.steps.reduce((total, step) => total + step.batches, 0)).toBe(33);
  expect(line.inputs).toEqual({
    Iron: 50,
    Silicon: 8,
    Water: 8,
    'Power Core': 6,
    Wire: 10,
    'Silicon Wafer': 6,
    'Maintenance Kit': 2,
  });
  expect(kitPlan.gather).toEqual({ 'Iron Ore': 172, 'Silica Ore': 40, 'Water Ice': 8 });
  expect(kitPlan.steps.reduce((total, step) => total + step.batches, 0)).toBe(150);

  const ok = await production.transact(({ production: state }) => {
    refine(state, 'processor', equipment);
    return '';
  });
  expect(ok, production.message).toBe(true);
  expect(activeJobs()).toEqual(['borer-workshop']);
  colony.data.xp = levelStart(BORER_LEVEL) - 1;
  await seedColony();
  const remaining = { ...production.data.units.storage.stock };
  expect(await production.buildStarterLine('floor', 'borer')).toBe(false);
  expect(production.message).toMatch(/level 8/);
  expect(production.data.units.storage.stock).toEqual(remaining);
  colony.data.xp++;
  await seedColony();
  for (const id of borerPartIds)
    expect(buildings.canCraftRecipe(borerParts[id].recipe).reason).toMatch(/powered industrial/);
  expect(await production.buildStarterLine('floor', 'borer'), production.message).toBe(true);
  expect(await production.buildStarterLine('floor', 'borer')).toBe(false);
  expect(
    await production.transact(({ production: state }) => {
      // Wire and wafer batches leave one spare of each after installation.
      expect(usedCapacity(state.units.storage)).toBe(2);
      expect(state.units.storage.stock).toMatchObject({ wire: 1, silicon_wafer: 1 });
      refine(state, 'processor-2', kitPlan);
      const stock = state.units.floor.stock;
      for (const [name, q] of Object.entries(line.inputs))
        draw(state.units.storage.stock, stock, ingredientId(name), q);
      // Upstream processing and the line used all other material.
      expect(usedCapacity(state.units.storage)).toBe(2);
      expect(state.units.storage.stock).toMatchObject({ wire: 1, silicon_wafer: 1 });
      run(state, 30, false);
      expect(state.units.floor.bays?.every((b) => !b?.progress && !b?.received)).toBe(true);
      state.lines = generators.map(({ id }) => ({
        id,
        from: id,
        to: 'floor',
        kind: 'wire',
        item: 'iron',
        bends: [],
        reserve: 0,
        fast: false,
        paused: false,
        progress: 0,
        sections: 1,
      }));
      run(state, PRODUCTION_CYCLE_SECONDS + 1, true);
      return '';
    }),
    production.message
  ).toBe(true);
  expect(await production.load(), production.message).toBe(true);
  expect(production.data.completed[borerParts.cutter_disc.recipe]).toBe(1);
  expect(production.data.units.floor.stock[BORER_KIT]).toBeUndefined();
  expect(activeJobs()).toEqual(['borer-cutter-disc']);
  expect(
    await production.transact(({ production: state }) => {
      run(state, 200, true);
      return '';
    }),
    production.message
  ).toBe(true);
  expect(await production.load(), production.message).toBe(true);
  expect(
    chapter()
      .slice(0, 5)
      .every((q) => q.complete)
  ).toBe(true);
  expect(activeJobs()).toEqual(['borer-drive']);
  expect(production.data.units.floor.stock[BORER_KIT]).toBe(1);
  expect(usedCapacity(production.data.units.floor)).toBe(1);
  expect(await production.transfer('floor', BORER_KIT, 1, 'withdraw'), production.message).toBe(
    true
  );
  expect(await production.transfer('floor', BORER_KIT, 1, 'withdraw')).toBe(false);
  expect(inventory.items).toMatchObject([{ id: BORER_KIT, name: 'Tunnel Borer Kit', quantity: 1 }]);

  expect(inventory.getItemClass(inventory.items[0])?.getDescription()).toContain('Terr-C');

  // General haul and excavation counters must not grant the field rewards.
  buildings.placedBuildings.push(site('dock', 'excavator_01'));
  unitFor(production.data, 'dock');
  const dock = production.data.units.dock;
  dock.borer = newBorer({ x: 0, y: 0, z: 0 }, 0);
  production.data.hauled = 20;
  dock.borer.strokes = dock.borer.driven = BORE_TRAINING;
  dock.borer.extracted = 1;
  expect(activeJobs()).toEqual(['borer-auto']);
  dock.borer.strokes++;
  expect(activeJobs()).toEqual(['borer-freight']);
  await seedColony();
  const guidance = useGuidanceStore();
  expect(await guidance.submit('borer-freight')).toBe(false);
  dock.borer.delivered = 1;
  expect(await guidance.submit('borer-freight')).toBe(true);
  expect(await guidance.submit('borer-freight')).toBe(false);
  delete dock.borer;
  expect(chapter().every((q) => q.complete)).toBe(true);
});

it('opens individual jobs at levels five through eight, with no bypass by direct order', async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  const inventory = useInventoryStore();
  await inventory.initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
  const colony = useColonyStore(),
    production = useProductionStore();
  useBuildingStore().placedBuildings = [factory];
  expect(await production.load()).toBe(true);
  expect(
    await production.transact(({ production: s }) => {
      const bays = (unitFor(s, 'floor').bays = structuredClone(line.bays));
      for (const bay of bays)
        if (bay) {
          bay.batches = 0;
          delete bay.recipeId;
        }
      return '';
    })
  ).toBe(true);
  for (const [id, index] of [
    ['cutter_disc', 0],
    ['crawler_drive', 2],
    ['guidance_array', 4],
    [BORER_KIT, 1],
  ] as const) {
    const { recipe, level } = borerParts[id];
    colony.data.xp = levelStart(level) - 1;
    await seedColony();
    expect(await production.orderBay('floor', index, recipe, 1)).toBe(false);
    expect(production.message).toContain('level ' + level);
    expect(production.data.units.floor.bays?.[index]?.batches).toBe(0);
    colony.data.xp++;
    await seedColony();
    expect(await production.orderBay('floor', index, recipe, 1), production.message).toBe(true);
    expect(production.data.units.floor.bays?.[index]).toMatchObject({
      recipeId: recipe,
      batches: 1,
    });
  }
});
