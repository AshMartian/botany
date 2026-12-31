import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, waitFor } from '@testing-library/vue';
import { openDB } from 'idb';
import { levelStart } from '@/models/ColonyLevels';
import { advanceBiology, COMPOSTER, newBiosphere } from '@/models/biology/Biosphere';
import { getItemIconById } from '@/models/inventory/ItemIconRegistry';
import {
  newProduction,
  productionItem,
  restoreProduction,
  unitFor,
} from '@/models/machines/Production';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import BiologyPanel from '@/views/gui/BiologyPanel.vue';

const player = 'biomass-test';
const site = {
  id: 'reclaimer',
  blueprintId: COMPOSTER,
  placedByPlayerId: player,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
};

beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  const pack = useInventoryStore();
  await pack.initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.delete('player-inventories', player);
  db.close();
  pack.$reset();
  await pack.initializeInventory(player);
});

it('keeps basic soy seeds in a single stack and restores both garden resources', async () => {
  const pack = useInventoryStore();
  for (const [id, quantity] of [
    ['soy_seed', 48],
    ['biomass', 3],
  ] as const) {
    const item = productionItem(id, quantity);
    expect(item.iconPath).toEqual(getItemIconById(id));
    expect(pack.createItemFromId(id, quantity)).toEqual(item);
    expect(await pack.addItem(player, item)).toBe(quantity);
  }
  pack.$reset();
  await pack.initializeInventory(player);
  expect(pack.items.filter((i) => i.id === 'soy_seed')).toHaveLength(1);
  expect(pack.getItemById('soy_seed')?.quantity).toBe(48);
  expect(pack.getItemById('biomass')?.quantity).toBe(3);
});

it('uses loaded biomass first, then shared waste, exactly once across a mid-cycle reload', () => {
  const state = newProduction();
  const bio = (state.biology = newBiosphere());
  bio.waste = 1;
  const unit = unitFor(state, site.id);
  unit.stock = { regolith: 3, biomass: 1 };
  for (let i = 0; i < 7; i++) advanceBiology(state, [site], () => 1, site.position);
  advanceBiology(state, [site], () => 0, site.position);
  expect(unit.progress).toBe(7);
  expect(unit.stock).toEqual({ regolith: 3, biomass: 1 });
  const saved = restoreProduction(JSON.parse(JSON.stringify(state)));
  advanceBiology(saved, [site], () => 1, site.position);
  expect(saved.units.reclaimer.stock).toEqual({ regolith: 2, biomass: 0, soil: 1 });
  expect(saved.biology?.waste).toBe(1);
  for (let i = 0; i < 16; i++) advanceBiology(saved, [site], () => 1, site.position);
  expect(saved.units.reclaimer.stock).toEqual({ regolith: 1, biomass: 0, soil: 2 });
  expect(saved.biology?.waste).toBe(0);
});

it('reclaims biomass without residents and prevents respending it on fuel', async () => {
  const build = useBuildingStore(),
    pack = useInventoryStore(),
    production = useProductionStore();
  build.placedBuildings = [site];
  expect(await production.load()).toBe(true);
  await pack.addItem(player, productionItem('regolith'));
  await pack.addItem(player, productionItem('biomass', 2));
  const view = render(BiologyPanel, { props: { id: site.id } });
  for (const item of ['biomass', 'regolith']) {
    const load = view.getByRole('button', { name: 'Load 1 ' + item });
    await waitFor(() => expect(load.hasAttribute('disabled')).toBe(false));
    await fireEvent.click(load);
    await waitFor(() => expect(production.data.units.reclaimer.stock[item]).toBe(1));
  }
  useColonyStore().data.xp = levelStart(3);
  expect((await build.craftRecipe('digest_biomass')).success).toBe(false);
  expect(
    await production.transact(({ production: state }) => {
      for (let i = 0; i < 8; i++) advanceBiology(state, [site], () => 1, site.position);
      return '';
    })
  ).toBe(true);
  const soil = pack.getItemById('soil')?.quantity ?? 0;
  const take = view.getByRole('button', { name: 'Take 1 soil' });
  await waitFor(() => expect(take.hasAttribute('disabled')).toBe(false));
  await fireEvent.click(take);
  await waitFor(() => expect(pack.getItemById('soil')?.quantity).toBe(soil + 1));
  production.$reset();
  expect(await production.load()).toBe(true);
  expect(production.data.units.reclaimer.stock).toEqual({ regolith: 0, biomass: 0, soil: 0 });
  expect(pack.getItemById('biomass')?.quantity).toBe(1);
});

it('unlocks methane at level three and persists a single payment for two concurrent requests', async () => {
  const build = useBuildingStore(),
    pack = useInventoryStore(),
    colony = useColonyStore();
  await pack.addItem(player, productionItem('biomass', 2));
  colony.data.xp = levelStart(3) - 1;
  expect((await build.craftRecipe('digest_biomass')).message).toMatch(/level 3/);
  expect(pack.getItemById('biomass')?.quantity).toBe(2);
  colony.data.xp++;
  const results = await Promise.all([
    build.craftRecipe('digest_biomass'),
    build.craftRecipe('digest_biomass'),
  ]);
  expect(results.filter((r) => r.success)).toHaveLength(1);
  pack.$reset();
  await pack.initializeInventory(player);
  expect(pack.getItemById('methane')?.quantity).toBe(1);
  expect(pack.getItemById('biomass')).toBeFalsy();
});

it('supplies another full tray from a harvest before fuel unlocks', async () => {
  const pack = useInventoryStore();
  await pack.addItem(player, productionItem('biomass', 1));
  const build = useBuildingStore();
  expect((await build.craftRecipe('sort_soy_seeds')).success).toBe(true);
  expect((await build.craftRecipe('sort_soy_seeds')).success).toBe(false);
  expect(pack.getItemById('soy_seed')?.quantity).toBe(14);
  expect(pack.getItemById('biomass')).toBeFalsy();
});
