import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { machineGlance, useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { DOME, newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { type FlowContext } from '@/models/machines/AutomationFlow';
import { newProduction, productionItem, unitFor } from '@/models/machines/Production';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';

function fixture(blueprintId = 'replicator_01') {
  const site = { id: 'bench', blueprintId, position: { x: 0, y: 0, z: 0 } };
  const ctx: FlowContext = {
    sites: [site],
    data: newProduction(),
    disabled: {},
    circuits: new Map(),
    stored: {},
    efficiency: 1,
    level: 1,
  };
  const unit = unitFor(ctx.data, site.id);
  const read = (quantity = 0, slots = 4) =>
    machineGlance(
      ctx,
      site,
      quantity ? planInventoryAddition([], productionItem('iron_ore', quantity), slots).items : [],
      slots
    );
  return { unit, ctx, read, site };
}

it('offers only the missing input for one batch and explains short packs or buffers', () => {
  const { unit, read } = fixture();
  Object.assign(unit, { recipeId: 'refine_iron_ore', batches: 10, stock: { iron_ore: 0 } });
  expect(read(0)).toMatchObject({ hint: 'None in pack' });
  expect(read(1)).toMatchObject({ hint: 'Pack short by 1 Iron Ore' });
  expect(read(1)?.offer).toBeUndefined();
  expect(read(10)?.offer).toMatchObject({ kind: 'deposit', quantity: 2, itemId: 'iron_ore' });
  unit.stock.iron = 63;
  expect(read(10)?.hint).toContain('Free 1');
  expect(read(10)?.offer).toBeUndefined();
});

it('allocates shared inputs in factory slot order and names the stopped bay', () => {
  const { unit, read } = fixture('industrial_factory_01');
  const order = { kind: 'mill', recipeId: 'refine_iron_ore', batches: 2, progress: 0 };
  Object.assign(unit, { bays: [order, null, order], stock: { iron_ore: 2 } });
  expect(read(5)?.reading.label).toBe('Bay 3 · Need 2 Iron Ore');
  expect(read(5)?.offer).toMatchObject({ quantity: 2, itemId: 'iron_ore' });
});

it('leaves belt and rover pickups in place and respects backpack capacity', () => {
  const { unit, read, ctx } = fixture('excavator_01');
  unit.stock.iron_ore = 8;
  expect(read(0, 0)?.offer).toBeUndefined();
  expect(read()?.offer).toMatchObject({ kind: 'withdraw', quantity: 8, itemId: 'iron_ore' });
  ctx.data.lines = [
    {
      id: 'haul',
      kind: 'belt',
      from: 'bench',
      to: 'storage',
      item: 'iron_ore',
      paused: true,
      reserve: 2,
      fast: false,
      sections: 1,
      bends: [],
      progress: 0,
    },
  ];
  expect(read()?.offer).toBeUndefined();
  ctx.data.lines = [];
  Object.assign(unitFor(ctx.data, 'truck'), { sourceId: 'bench', itemId: 'iron_ore' });
  expect(read()?.offer).toBeUndefined();
  ctx.disabled.bench = true;
  expect(read()?.offer?.kind).toBe('enable');
});

it('rejects a stale prompt if a shipment arrived before the pack transaction', async () => {
  setActivePinia(createPinia());
  const player = 'glance-stale';
  usePlayerStore().setPlayerId(player);
  const inventory = useInventoryStore(),
    production = useProductionStore(),
    glance = useMachineGlanceStore();
  await inventory.initializeInventory(player);
  useBuildingStore().placedBuildings.push({
    ...fixture().site,
    placedByPlayerId: player,
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  });
  await production.load();
  await inventory.addItem(player, productionItem('iron', 4));
  await production.configureProcessor('bench', 'craft_wire', 1);
  glance.aim('bench');
  expect(glance.action).toBeUndefined();
  glance.aim('bench', true);
  expect(glance.action?.label).toBe('Load 2 Iron');
  const shipment = production.transact(({ production: data }) => {
    data.units.bench.stock.iron = 1;
    return '';
  });
  await Promise.all([shipment, glance.perform('bench')]);
  expect(glance.feedback).toContain('changed');
  expect(inventory.getItemById('iron')?.quantity).toBe(4);
  expect(glance.action?.label).toBe('Load 1 Iron');
  await Promise.all([glance.perform('bench'), glance.perform('bench')]);
  expect(inventory.getItemById('iron')?.quantity).toBe(3);
  expect(production.data.units.bench.stock.iron).toBe(2);
  glance.aim();
  expect(glance.card).toBeUndefined();
});

it('copies the current engine-space focus and clears it when the aimed target is lost', () => {
  setActivePinia(createPinia());
  const glance = useMachineGlanceStore(),
    point = { x: 4, y: 2, z: 7 };
  glance.aim('bench', true, false, false, undefined, point);
  point.x = 40;
  expect(glance.focus).toEqual({ x: 4, y: 2, z: 7 });
  glance.aim();
  expect(glance.focus).toBeUndefined();
});

it('keys scrolling to target context without resetting for a moving hit point', () => {
  setActivePinia(createPinia());
  const glance = useMachineGlanceStore();
  glance.aim('bench', true, true, false, 'first', { x: 1, y: 2, z: 3 });
  const key = glance.readingKey;
  glance.aim('bench', true, true, false, 'first', { x: 2, y: 2, z: 3 });
  expect(glance.readingKey).toBe(key);
  glance.aim('bench', true, true, false, 'second');
  expect(glance.readingKey).not.toBe(key);
  const connection = glance.readingKey;
  glance.aim('other', true, true, false, 'second');
  expect(glance.readingKey).not.toBe(connection);
});

it('offers Water for a hungry dome when the pack has no Soil', () => {
  const { ctx, site } = fixture(DOME);
  ctx.data.biology = newBiosphere();
  ctx.data.biology.beds.bench = { ...newHabitat('bench'), growth: 1, nutrients: 0 };
  const pack = planInventoryAddition([], productionItem('water', 2), 4).items;
  expect(machineGlance(ctx, site, pack, 4)?.offer).toMatchObject({
    kind: 'deposit', itemId: 'water', quantity: 1,
  });
});
