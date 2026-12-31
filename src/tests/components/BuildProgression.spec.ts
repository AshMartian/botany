import { flushPromises } from '@vue/test-utils';
import { gameSaves } from '@/services/GameSaves';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import { openDB } from 'idb';
import { productionItem, PRODUCTION_CYCLE_SECONDS } from '@/models/machines/Production';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useRecoveryStore } from '@/stores/recoveryStore';
import MachineIdentity from '@/views/gui/MachineIdentity.vue';
import ProcessorOrders from '@/views/gui/ProcessorOrders.vue';
import { recoveryPreview } from '@/views/gui/recoveryPreview';
const site = {
  id: 'field-processor',
  blueprintId: 'replicator_01',
  position: { x: 0, y: 0, z: 8 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'field-builder',
  paidMaterials: { Regolith: 3 },
};
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(site.placedByPlayerId);
  useBuildingStore().placedBuildings = [site];
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('queues, loads and takes one working kit in three actions, and protects output when the pack is full', async () => {
  const inv = useInventoryStore(),
    p = useProductionStore();
  await inv.initializeInventory(site.placedByPlayerId);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], site.placedByPlayerId);
  db.close();
  inv.items = [];
  await p.load();
  await inv.addItem(site.placedByPlayerId, productionItem('regolith', 3));
  const view = render(ProcessorOrders, { props: { site, compact: true } });
  const button = (name: string) => view.getByRole('button', { name });
  expect(view.getByTestId('quick-order')).toHaveTextContent('3 Regolith');
  await fireEvent.click(button('Queue 1 batch'));
  await waitFor(() => expect(button('Load 3 Regolith')).toBeEnabled());
  expect(p.data.units[site.id].batches).toBe(1);
  await fireEvent.click(button('Load 3 Regolith'));
  await waitFor(() => expect(p.data.units[site.id].stock.regolith).toBe(3));
  expect(inv.items).toHaveLength(0);
  await waitFor(() => expect(p.busy).toBe(false));
  for (let i = 0; i < PRODUCTION_CYCLE_SECONDS; i++) await p.tick();
  expect(p.data.units[site.id].stock.replicator_kit).toBe(1);
  inv.maxInventorySize = 0;
  await nextTick();
  expect(button('Pack full')).toBeDisabled();
  inv.maxInventorySize = 1;
  await nextTick();
  await fireEvent.click(button('Take 1 Replicator Kit to pack'));
  await waitFor(() => expect(p.data.units[site.id].stock.replicator_kit ?? 0).toBe(0));
  expect(inv.items).toHaveLength(1);
  expect(inv.items[0]).toMatchObject({ id: 'replicator_kit', quantity: 1 });
  expect(p.data.units[site.id].stock.replicator_kit ?? 0).toBe(0);
  cleanup();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(site.placedByPlayerId);
  await useInventoryStore().initializeInventory(site.placedByPlayerId);
  expect(useInventoryStore().items[0]).toMatchObject({ id: 'replicator_kit', quantity: 1 });
});
it('shows the goal instead of offering a duplicate order while waiting for supplies', async () => {
  const p = useProductionStore();
  p.ready = true;
  p.data.units[site.id] = {
    stock: {},
    batches: 0,
    progress: 0,
    goal: {
      recipeId: 'craft_silicon_wafer',
      batches: 1,
      remaining: 1,
      routes: [],
      status: 'Build or power a Refinery',
    },
  };
  const view = render(ProcessorOrders, { props: { site, compact: true } });
  expect(view.getByTestId('quick-order')).toHaveTextContent(/Silicon Wafer.*Build or power/i);
  expect(view.queryByRole('button')).toBeNull();
  delete p.data.units[site.id].goal;
  await nextTick();
  expect(view.getByRole('button', { name: 'Queue 1 batch' })).toBeEnabled();
});
it('takes ready output from a full order panel without opening the belt route editor', async () => {
  const p = useProductionStore();
  p.ready = true;
  p.data.units[site.id] = {
    recipeId: 'craft_replicator_kit',
    stock: { replicator_kit: 1 },
    progress: 0,
    batches: 0,
  };
  const transfer = vi.spyOn(p, 'transfer').mockResolvedValue(false);
  p.message = 'Stock or target changed. Try again.';
  const view = render(ProcessorOrders, { props: { site } });
  await fireEvent.click(view.getByRole('button', { name: 'Take 1 Replicator Kit to pack' }));
  expect(transfer).toHaveBeenCalledWith(site.id, 'replicator_kit', 1, 'withdraw');
  expect(view.emitted().connect).toBeUndefined();
  await waitFor(() =>
    expect(view.getByRole('status')).toHaveTextContent('Stock or target changed')
  );
  expect(p.data.units[site.id].stock.replicator_kit).toBe(1);
});
it('tracks late site labels, commits only once on submit then blur, cancels and supports retry', async () => {
  const colony = useColonyStore();
  const commit = vi.spyOn(colony, 'setSite');
  const view = render(MachineIdentity, { props: { siteId: site.id, fallback: 'Replicator' } });
  const input = view.getByLabelText('Building name');
  const form = input.closest('form');
  if (!form) throw Error('Missing name editor.');
  expect(view.queryByRole('button')).toBeNull();
  colony.data.names[site.id] = 'Terr-B-001';
  await nextTick();
  expect(input).toHaveValue('Terr-B-001');
  await fireEvent.update(input, '  West mine  ');
  await fireEvent.submit(form);
  await fireEvent.blur(input);
  await gameSaves().flush();
  await flushPromises();
  expect(commit).toHaveBeenCalledTimes(1);
  expect(colony.data.names[site.id]).toBe('West mine');
  await fireEvent.update(input, 'Wrong name');
  await fireEvent.keyDown(input, { key: 'Escape' });
  await fireEvent.blur(input);
  await gameSaves().flush();
  await flushPromises();
  expect(input).toHaveValue('West mine');
  expect(commit).toHaveBeenCalledTimes(1);
  commit.mockResolvedValueOnce(false);
  await fireEvent.update(input, 'East mine');
  await fireEvent.blur(input);
  await gameSaves().flush();
  await flushPromises();
  expect(view.getByRole('alert')).toBeVisible();
  expect(input).toHaveValue('East mine');
  expect(colony.data.names[site.id]).toBe('West mine');
  await fireEvent.submit(form);
  await gameSaves().flush();
  await flushPromises();
  expect(colony.data.names[site.id]).toBe('East mine');
  expect(view.queryByRole('alert')).toBeNull();
});
it('quotes exact rounded salvage, losses and collection range including machine expansions', () => {
  const data = useProductionStore().data;
  expect(recoveryPreview(site, data)).toMatchObject({
    recover: 'Recover 1 Regolith within 8 m of this site.',
    lost: 'Lose 2 Regolith.',
  });
  data.units[site.id] = { stock: {}, progress: 0, batches: 0, expanded: true };
  const quote = recoveryPreview(site, data);
  expect(quote?.recover).toContain('3 Iron');
  expect(quote?.lost).toContain('1 Power Core');
});

it('uses the same paid-kit breakdown for the rich preview and actual recovery quote', () => {
  const kitName = productionItem('replicator_kit').name;
  const builtFromKit = { ...site, paidMaterials: { [kitName]: 1 } };
  useBuildingStore().placedBuildings = [builtFromKit];
  const quote = recoveryPreview(builtFromKit, useProductionStore().data);
  expect(useRecoveryStore().quote(builtFromKit.id)).toBe('1 Regolith');
  expect(quote).toMatchObject({
    recover: 'Recover 1 Regolith within 8 m of this site.',
    lost: 'Lose 2 Regolith.',
  });
});

it('queues a second submitted name while the first write is pending, including a revert', async () => {
  const c = useColonyStore();
  await c.setSite('names', site.id, 'A');
  const view = render(MachineIdentity, { props: { siteId: site.id, fallback: 'Mine' } });
  const field = view.getByLabelText('Building name');
  const form = field.closest('form');
  if (!form) throw Error('Missing editor');
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const active = gameSaves().withCommand('inventory', () => blocked);
  try {
    await fireEvent.update(field, 'B');
    await fireEvent.submit(form);
    await fireEvent.update(field, 'A');
    await fireEvent.blur(field);
    expect(c.data.names[site.id]).toBe('A');
  } finally {
    release();
    await active;
  }
  await gameSaves().flush();
  await flushPromises();
  expect(c.data.names[site.id]).toBe('A');
  expect(field).toHaveValue('A');
  expect(view.queryByRole('alert')).toBeNull();
});
