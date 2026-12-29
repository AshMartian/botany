import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import StructureMarket from '@/views/gui/StructureMarket.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useMaterialStore } from '@/stores/materialStore';
import { productionItem } from '@/models/machines/Production';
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
  expect(ui.queryByTestId('plan-blueprint')).toBeNull();
  expect(placement).not.toHaveBeenCalled();
  expect(JSON.stringify({ pack: useInventoryStore().items, sites: b.placedBuildings })).toBe(
    before
  );
  const plan = ui.getByRole('button', { name: 'Build Storage Zone in 3D' }) as HTMLButtonElement;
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
  expect(
    (ui.getByRole('button', { name: 'Build Storage Zone in 3D' }) as HTMLButtonElement).disabled
  ).toBe(true);
  card.click();
  expect(ui.queryByTestId('blueprint-cost')).toBeNull();
  expect(ui.emitted().choose).toBeUndefined();
});

it('retains the same material guide through a pending craft and stock-dependent budget changes', async () => {
  const b = useBuildingStore(),
    inv = useInventoryStore();
  inv.items = planInventoryAddition(
    planInventoryAddition([], productionItem('iron', 3), inv.maxInventorySize).items,
    productionItem('regolith', 2),
    inv.maxInventorySize
  ).items;
  inv.items = planInventoryAddition(
    inv.items,
    productionItem('wire', 2),
    inv.maxInventorySize
  ).items;
  vi.spyOn(b, 'canCraftRecipe').mockReturnValue({ ok: true });
  let finish!: (value: { success: boolean; message: string }) => void;
  const craft = vi.spyOn(b, 'craftRecipe').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const view = render(StructureMarket, {
    props: { current: 'excavator_01', open: true, locked: false },
  });
  await fireEvent.click(view.getByRole('checkbox', { name: 'In budget' }));
  await fireEvent.focus(view.getByTestId('blueprint-excavator_01'));
  await fireEvent.click(await view.findByRole('button', { name: 'How to make Wire' }));
  expect(view.getAllByRole('dialog')).toHaveLength(1);
  await fireEvent.click(view.getByTestId(/^ingredient-craft-/));
  expect((view.getByRole('checkbox', { name: 'In budget' }) as HTMLInputElement).disabled).toBe(
    true
  );
  inv.items = [];
  expect(await view.findByRole('heading', { name: 'Wire' })).toBeTruthy();
  finish({ success: true, message: 'Saved ingredient.' });
  await waitFor(() =>
    expect((view.getByRole('checkbox', { name: 'In budget' }) as HTMLInputElement).disabled).toBe(
      false
    )
  );
  await fireEvent.click(view.getByRole('button', { name: 'Back to Terr-C Excavator' }));
  expect(view.getByTestId('blueprint-cost').getAttribute('data-blueprint-id')).toBe('excavator_01');
  expect(document.activeElement?.getAttribute('aria-label')).toBe('How to make Wire');
  expect(craft).toHaveBeenCalledTimes(1);
});

it('keeps funded model taps informational and opens placement only through the filled grid action', async () => {
  const b = useBuildingStore(),
    inv = useInventoryStore();
  inv.items = planInventoryAddition(
    planInventoryAddition([], productionItem('iron', 2), inv.maxInventorySize).items,
    productionItem('regolith', 2),
    inv.maxInventorySize
  ).items;
  const before = JSON.stringify({ pack: inv.items, sites: b.placedBuildings });
  const placement = vi.spyOn(b, 'confirmPlacement');
  const view = render(StructureMarket, {
    props: { current: 'storage_depot_01', open: true, locked: false },
  });
  const card = view.getByTestId('blueprint-storage_depot_01');
  await fireEvent.click(card);
  expect(await view.findByRole('dialog', { name: 'Storage Zone' })).toBeTruthy();
  expect(view.emitted().choose).toBeUndefined();
  expect(view.queryByTestId('preview-blueprint')).toBeNull();
  expect(view.queryByTestId('plan-blueprint')).toBeNull();
  const action = view.getByRole('button', { name: 'Build Storage Zone in 3D' });
  expect(action.parentElement).toBe(card.parentElement);
  expect(card.contains(action)).toBe(false);
  await fireEvent.click(action);
  expect(view.emitted().choose).toEqual([['storage_depot_01']]);
  expect(placement).not.toHaveBeenCalled();
  expect(JSON.stringify({ pack: inv.items, sites: b.placedBuildings })).toBe(before);
});
