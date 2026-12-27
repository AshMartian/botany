import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene, TransformNode } from '@babylonjs/core';
import {
  newProduction,
  restoreProduction,
  type ProductionState,
} from '@/models/machines/Production';
import { newTrade } from '@/models/machines/Trade';
import { storagePresentation } from '@/models/machines/StoragePresentation';
import {
  createStorageDisplay,
  startStoragePresentation,
} from '@/services/StoragePresentationService';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
const site = { id: 'zone', blueprintId: 'storage_depot_01' };
function mixedStock(): ProductionState {
  const state = newProduction();
  state.units.zone = {
    stock: { regolith: 90, iron: 15, water_ice: 20, wire: 10, maintenance_kit: 1 },
    batches: 0,
    progress: 0,
  };
  return state;
}
it('uses individual items and shared capacity, including mixed stacks and empty/full states', () => {
  const state = mixedStock();
  const before = JSON.stringify(state);
  const s = storagePresentation(site, state);
  expect(s.used).toBe(136);
  expect(s.capacity).toBe(240);
  expect(s.free).toBe(104);
  expect(s.fill).toBeCloseTo(136 / 240);
  expect(s.groups.map((group) => group.quantity)).toEqual([105, 20, 11]);
  expect(s.groups.reduce((n, group) => n + group.quantity, 0)).toBe(s.used);
  expect(JSON.stringify(state)).toBe(before);
  state.units.zone.stock = {};
  expect(storagePresentation(site, state)).toMatchObject({ used: 0, free: 240, fill: 0 });
  state.units.zone.stock = { iron: 240 };
  expect(storagePresentation(site, state)).toMatchObject({ used: 240, free: 0, fill: 1 });
});
it('shows custody separately: exports and rover cargo are already removed, imports are not yet available', () => {
  const state = mixedStock();
  state.units.rover = {
    stock: {},
    batches: 0,
    progress: 0,
    sourceId: 'zone',
    destinationId: 'other',
    cargo: { itemId: 'regolith', quantity: 4, remaining: 3 },
  };
  state.units.inbound = {
    stock: {},
    batches: 0,
    progress: 0,
    sourceId: 'other',
    destinationId: 'zone',
    cargo: { itemId: 'wire', quantity: 2, remaining: 1 },
  };
  state.trades = {
    export: {
      ...newTrade('silicon', 'zone', 'other', true),
      phase: 'flying',
      escrow: { kind: 'export', stock: { iron: 3 } },
    },
    import: {
      ...newTrade('water', 'other', 'zone', true),
      phase: 'landed',
      elapsed: 60,
      escrow: { kind: 'import', stock: { water: 1 } },
    },
    unrelated: {
      ...newTrade('silicon', 'other', 'elsewhere', true),
      phase: 'flying',
      escrow: { kind: 'export', stock: { iron: 3 } },
    },
  };
  const before = JSON.stringify(state);
  const s = storagePresentation(site, state);
  expect(s.used).toBe(136);
  expect(s.free).toBe(104);
  expect(s.movements.map((m) => [m.direction, m.custody, m.items[0].quantity])).toEqual([
    ['outbound', 'rover', 4],
    ['incoming', 'rover', 2],
    ['outbound', 'export', 3],
    ['incoming', 'import', 1],
  ]);
  expect(JSON.stringify(state)).toBe(before);
  expect(storagePresentation(site, restoreProduction(JSON.parse(before)))).toEqual(s);
});
it('clamps visible gauges without hiding overflow from the menu or changing stored amounts', () => {
  const state = mixedStock();
  state.units.zone.stock.regolith = 250;
  const s = storagePresentation(site, state);
  expect(s.used).toBe(296);
  expect(s.overflow).toBe(56);
  expect(s.fill).toBe(1);
  expect(s.free).toBe(0);
  expect(s.items.find((item) => item.id === 'regolith')?.quantity).toBe(250);
});
let scene: Scene, engine: NullEngine;
beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(200);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
});
it('renders both crate faces from the same ledger, with empty/full/mixed gauges bounded to their screens', () => {
  const root = new TransformNode('placed_zone_root', scene);
  root.position.set(5, 40, -8);
  const display = createStorageDisplay(root);
  const state = mixedStock();
  for (const stock of [{}, state.units.zone.stock, { iron: 240 }]) {
    state.units.zone.stock = stock;
    const snapshot = storagePresentation(site, state);
    display.update(snapshot);
    expect(display.root.metadata).toMatchObject({
      used: snapshot.used,
      free: snapshot.free,
      fill: snapshot.fill,
      presentationOnly: true,
    });
    const bars = display.root.getChildMeshes().filter((m) => m.metadata?.storageGauge);
    expect(display.root.getChildMeshes().length).toBeLessThanOrEqual(10);
    expect(bars).toHaveLength(8);
    for (const bar of bars) {
      const fraction =
        bar.metadata.storageGauge === 'capacity'
          ? snapshot.fill
          : snapshot.groups.find((group) => group.id === bar.metadata.storageGauge)?.fill;
      if (fraction === undefined) throw new Error('Unknown storage group gauge');
      expect(bar.isEnabled()).toBe(fraction > 0);
      expect(bar.scaling.x).toBeCloseTo(Math.max(0.0001, fraction));
      expect(bar.isPickable).toBe(false);
      const center = bar.metadata.storageGauge === 'capacity' ? -0.85 : 0.85;
      expect((bar.position.x - center) * bar.metadata.side).toBeCloseTo(
        (0.59 * (1 - fraction)) / 2
      );
      bar.computeWorldMatrix(true);
      const bounds = bar.getBoundingInfo().boundingBox;
      expect(bounds.minimumWorld.x - root.position.x).toBeGreaterThanOrEqual(-1.146);
      expect(bounds.maximumWorld.x - root.position.x).toBeLessThanOrEqual(1.146);
    }
  }
  const materialCount = scene.materials.length;
  display.root.dispose();
  expect(scene.materials.length).toBeLessThan(materialCount);
});
it('updates on committed stock/reload, follows the placed transform, and leaves all production state untouched', () => {
  const buildings = useBuildingStore(),
    production = useProductionStore();
  buildings.placedBuildings.push({
    ...site,
    position: { x: 0, y: 10, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'storage-test',
    anchorVersion: 2,
  });
  const parent = new TransformNode('placed_zone_root', scene);
  production.data = mixedStock();
  production.ready = true;
  startStoragePresentation(scene);
  const before = JSON.stringify(production.data);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  const display = scene.getTransformNodeByName('placed_zone_root_storage_display');
  if (!display) throw new Error('Storage display was not attached');
  expect(display.metadata.used).toBe(136);
  expect(JSON.stringify(production.data)).toBe(before);
  parent.position.x = 100;
  display.computeWorldMatrix(true);
  expect(display.getAbsolutePosition().x).toBe(100);
  production.data = restoreProduction(JSON.parse(before));
  production.data.units.zone.stock = { water_ice: 10 };
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(display.metadata.used).toBe(10);
  expect(production.data.units.zone.stock).toEqual({ water_ice: 10 });
  buildings.placedBuildings = [];
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(display.isDisposed()).toBe(true);
});

it('keeps storage transfer targets usable during background commits, locks its own command, and retains feedback', async () => {
  const { render, fireEvent } = await import('@testing-library/vue');
  const { nextTick } = await import('vue');
  const ProductionPanel = (await import('@/views/gui/ProductionPanel.vue')).default;
  const { useMachineStore } = await import('@/stores/machineStore');
  const { useInventoryStore, planInventoryAddition } = await import('@/stores/inventoryStore');
  const { productionItem } = await import('@/models/machines/Production');
  const buildings = useBuildingStore(),
    production = useProductionStore(),
    machines = useMachineStore(),
    inventory = useInventoryStore();
  buildings.placedBuildings.push({
    ...site,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'storage-ui',
    anchorVersion: 2,
  });
  machines.activeBuildingId = site.id;
  machines.activeBlueprintId = site.blueprintId;
  production.ready = true;
  production.data = mixedStock();
  inventory.items = planInventoryAddition(
    [],
    productionItem('regolith', 3),
    inventory.maxInventorySize
  ).items;
  // A background tick is in flight. The durable transaction queue serializes stock writes.
  production.pending = 1;
  let finish: (() => void) | undefined;
  const completion = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const command = vi.spyOn(production, 'transfer').mockImplementation(async () => {
    await completion;
    production.message = 'Items loaded.';
    return true;
  });
  const view = render(ProductionPanel);
  const load = view.getByRole('button', { name: /^Load from inventory$/ });
  expect((load as HTMLButtonElement).disabled).toBe(false);
  await fireEvent.click(load);
  expect(command).toHaveBeenCalledWith('zone', 'regolith', 3, 'deposit');
  expect((load as HTMLButtonElement).disabled).toBe(true);
  expect(view.getByTestId('storage-transfer-status').textContent).toContain('Saving transfer');
  if (!finish) throw new Error('Transfer completion was not created');
  finish();
  await completion;
  await nextTick();
  await nextTick();
  expect((load as HTMLButtonElement).disabled).toBe(false);
  expect(view.getByTestId('storage-transfer-status').textContent).toContain('Items loaded.');
  production.message = '';
  await nextTick();
  expect(view.getByTestId('storage-transfer-status').textContent).toContain('Items loaded.');
});
