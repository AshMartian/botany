import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import StructureMarket from '@/views/gui/StructureMarket.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useMaterialStore } from '@/stores/materialStore';
vi.mock('@/views/gui/BlueprintTurntable.vue', () => ({ default: { template: '<span />' } }));
vi.mock('idb', () => ({
  openDB: vi
    .fn()
    .mockResolvedValue({ get: vi.fn(), getAll: vi.fn().mockResolvedValue([]), put: vi.fn() }),
}));
beforeEach(() => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('unfunded-market');
  useInventoryStore().items = [];
  useMaterialStore().useStorage = false;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('keeps unfunded cards enabled for focus/click inspection while guarding preview and construction', async () => {
  const b = useBuildingStore();
  const placement = vi.spyOn(b, 'confirmPlacement');
  const before = JSON.stringify({ pack: useInventoryStore().items, sites: b.placedBuildings });
  const ui = render(StructureMarket, {
    props: { current: 'replicator_01', open: true, locked: false },
  });
  const card = ui.getByTestId('blueprint-storage_depot_01') as HTMLButtonElement;
  expect(card.getAttribute('aria-disabled')).toBe('false');
  expect(card.disabled).toBe(false);
  await fireEvent.focus(card);
  expect(ui.getByTestId('blueprint-cost').getAttribute('data-blueprint-id')).toBe(
    'storage_depot_01'
  );
  await fireEvent.click(card);
  expect(ui.emitted().choose).toBeUndefined();
  expect(ui.getByTestId('blueprint-cost').textContent).toMatch(/Iron|Regolith/);
  expect(ui.queryByTestId('preview-blueprint')).toBeNull();
  expect(placement).not.toHaveBeenCalled();
  expect(JSON.stringify({ pack: useInventoryStore().items, sites: b.placedBuildings })).toBe(
    before
  );
  const plan = ui.getByRole('button', { name: 'Plan in 3D' }) as HTMLButtonElement;
  expect(plan.disabled).toBe(false);
  await fireEvent.click(plan);
  expect(ui.emitted().choose).toEqual([['storage_depot_01']]);
  expect(placement).not.toHaveBeenCalled();
  expect(JSON.stringify({ pack: useInventoryStore().items, sites: b.placedBuildings })).toBe(
    before
  );
});
it('still disables cards and planning while the catalog is locked', async () => {
  const ui = render(StructureMarket, {
    props: { current: 'storage_depot_01', open: true, locked: true },
  });
  const card = ui.getByTestId('blueprint-storage_depot_01') as HTMLButtonElement;
  expect(card.disabled).toBe(true);
  expect(card.getAttribute('aria-disabled')).toBe('true');
  expect(ui.queryByTestId('blueprint-cost')).toBeNull();
  expect(ui.queryByRole('button', { name: 'Plan in 3D' })).toBeNull();
  card.click();
  expect(ui.queryByTestId('blueprint-cost')).toBeNull();
  expect(ui.emitted().choose).toBeUndefined();
});
