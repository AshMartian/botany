import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import StructureMarket from '@/views/gui/StructureMarket.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import { freshStorage } from '@/tests/persistence/gameStorage';

// The card's WebGL portrait is independent of its real supply and budget calculation.
vi.mock('@/views/gui/BlueprintTurntable.vue', () => ({ default: { template: '<span />' } }));
freshStorage();
beforeEach(() => {
  setActivePinia(createPinia());
  useInventoryStore().items = [];
  const materials = useMaterialStore();
  vi.spyOn(materials, 'center').mockReturnValue({ x: 0, y: 0, z: 0 });
  vi.spyOn(materials, 'spatialOrigin').mockReturnValue({ x: 0, z: 0 });
  useBuildingStore().placedBuildings = [{
    id: 'supply', blueprintId: 'storage_depot_01', placedByPlayerId: 'catalog-test',
    position: { x: 10, y: 0, z: 10 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
  }];
  useProductionStore().data.units.supply = {
    stock: { iron: 2, regolith: 2 }, batches: 0, progress: 0,
  };
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('shares supply discovery across all catalog cards while keeping changed storage budgets live', async () => {
  const materials = useMaterialStore();
  // Call-through observes actual spatial discovery; it does not replace the supply result.
  const discovery = vi.spyOn(materials, 'sources');
  const view = render(StructureMarket, {
    props: { current: 'storage_depot_01', open: true, locked: false },
  });
  await nextTick();
  const card = view.getByTestId('blueprint-storage_depot_01');
  expect(card.classList.contains('unfunded')).toBe(false);
  expect(view.getAllByTestId(/^blueprint-/).length).toBeGreaterThan(10);
  expect(discovery.mock.calls.length).toBeLessThanOrEqual(5);

  discovery.mockClear();
  useProductionStore().data.units.supply.stock.iron = 1;
  await nextTick();
  expect(card.classList.contains('unfunded')).toBe(true);
  expect(discovery.mock.calls.length).toBeLessThanOrEqual(5);

  useProductionStore().data.units.supply.stock.iron = 2;
  await nextTick();
  expect(card.classList.contains('unfunded')).toBe(false);
  useColonyStore().data.disabled.supply = true;
  await nextTick();
  expect(card.classList.contains('unfunded')).toBe(true);
});

it('combines different names for one material rather than funding each alias independently', async () => {
  const buildings = useBuildingStore();
  buildings.availableBlueprints.push({
    ...buildings.availableBlueprints[0], id: 'catalog-alias-test', name: 'Alias budget',
    resourceCost: { Iron: 1, iron: 1 },
  });
  useProductionStore().data.units.supply.stock.iron = 1;
  const view = render(StructureMarket, {
    props: { current: 'catalog-alias-test', open: true, locked: false },
  });
  await nextTick();
  const card = view.getByTestId('blueprint-catalog-alias-test');
  expect(card.classList.contains('unfunded')).toBe(true);
  useProductionStore().data.units.supply.stock.iron = 2;
  await nextTick();
  expect(card.classList.contains('unfunded')).toBe(false);
});


it('uses fresh spatial stock when the catalog recomputes after an untracked operator move', async () => {
  const materials = useMaterialStore();
  let x = 0;
  vi.mocked(materials.center).mockImplementation(() => ({ x, y: 0, z: 0 }));
  const buildings = useBuildingStore();
  const view = render(StructureMarket, {
    props: { current: 'storage_depot_01', open: true, locked: false },
  });
  await nextTick();
  const card = view.getByTestId('blueprint-storage_depot_01');
  expect(card.classList.contains('unfunded')).toBe(false);
  // Babylon's foot position is not reactive. A later placement-state update
  // must not reuse the old spatial snapshot when cards are evaluated again.
  x = 1000;
  buildings.placingFromInventoryStackId = 'changed-placement-context';
  await nextTick();
  expect(card.classList.contains('unfunded')).toBe(true);
});


it('refreshes spatial funding on reopen and while the visible operator position changes', async () => {
  const materials = useMaterialStore();
  let x = 0;
  vi.mocked(materials.center).mockImplementation(() => ({ x, y: 0, z: 0 }));
  const discovery = vi.spyOn(materials, 'sources');
  const view = render(StructureMarket, {
    props: { current: 'storage_depot_01', open: true, locked: false, supplyPosition: { x, z: 0 } },
  });
  await nextTick();
  const card = view.getByTestId('blueprint-storage_depot_01');
  expect(card.classList.contains('unfunded')).toBe(false);
  await view.rerender({ open: false });
  x = 1000;
  discovery.mockClear();
  await view.rerender({ open: true });
  expect(card.classList.contains('unfunded')).toBe(true);
  expect(discovery.mock.calls.length).toBeLessThanOrEqual(5);
  x = 0;
  discovery.mockClear();
  await view.rerender({ supplyPosition: { x, z: 1 } });
  expect(card.classList.contains('unfunded')).toBe(false);
  expect(discovery.mock.calls.length).toBeLessThanOrEqual(5);
});
