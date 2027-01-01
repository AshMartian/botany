import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { productionItem, unitFor } from '@/models/machines/Production';
import { emptyBays } from '@/models/machines/FactoryBays';
import ProductionPanel from '@/views/gui/ProductionPanel.vue';
import WorldStation from '@/views/gui/WorldStation.vue';

const site = {
  id: 'floor',
  blueprintId: 'industrial_factory_01',
  factoryLayout: 1 as const,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'test',
};
beforeEach(() => {
  setActivePinia(createPinia());
  useBuildingStore().placedBuildings.push(site);
  useProductionStore().ready = true;
  useMachineStore().openMachine(site.id, site.blueprintId);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('selects the correct floor slot, prices machines and locks removal behind a confirmation', async () => {
  const p = useProductionStore(),
    inv = useInventoryStore();
  const u = unitFor(p.data, site.id);
  u.bays = emptyBays();
  p.pending = 1;
  const install = vi.spyOn(p, 'installBay').mockImplementation(async (_id, index, kind) => {
    const bays = p.data.units[site.id].bays;
    if (bays) bays[index] = { kind, batches: 0, progress: 0 };
    return true;
  });
  const remove = vi.spyOn(p, 'removeBay').mockResolvedValue(true);
  const view = render(ProductionPanel);
  const button = (id: string) => view.getByTestId('factory-' + id) as HTMLButtonElement;
  expect(view.queryByLabelText('Automatic recipe')).toBeNull();
  expect(view.getByTestId('flight-deck')).toBeTruthy();
  expect(view.getAllByTestId(/^factory-bay-/).map((el) => el.dataset.testid?.slice(-1))).toEqual([
    '0',
    '1',
    '2',
    '3',
    '4',
    '5',
  ]);
  await fireEvent.click(button('bay-5'));
  await fireEvent.click(button('kind-press'));
  expect(button('install').disabled).toBe(true);
  for (const [id, q] of [
    ['iron', 3],
    ['wire', 2],
  ] as const)
    inv.items = planInventoryAddition(inv.items, productionItem(id, q), inv.maxInventorySize).items;
  await nextTick();
  expect(button('install').disabled).toBe(false);
  await fireEvent.click(button('install'));
  expect(install).toHaveBeenCalledWith(site.id, 5, 'press');
  await waitFor(() => expect(button('remove').disabled).toBe(false));
  expect(view.getByTestId('factory-recipe').getAttribute('data-value')).toBe('craft_wire');
  await fireEvent.click(button('remove'));
  expect(remove).not.toHaveBeenCalled();
  await fireEvent.click(button('confirm-remove'));
  expect(remove).toHaveBeenCalledWith(site.id, 5);
});

it('orders, stops, loads and routes both ways in Site Plan without a tick overwriting drafts', async () => {
  const p = useProductionStore(),
    inv = useInventoryStore();
  inv.items = planInventoryAddition([], productionItem('iron_ore', 8), inv.maxInventorySize).items;
  const unit = unitFor(p.data, site.id);
  unit.bays = emptyBays();
  unit.bays[0] = { kind: 'mill', batches: 0, progress: 0 };
  const orders = vi.spyOn(p, 'orderBay').mockResolvedValue(true);
  const transfer = vi.spyOn(p, 'transfer').mockResolvedValue(true);
  const view = render(WorldStation, { props: { site } });
  const control = (id: string) => view.getByTestId('factory-' + id);
  await fireEvent.update(control('batches'), '2');
  p.data = JSON.parse(JSON.stringify(p.data));
  await nextTick();
  expect((control('batches') as HTMLInputElement).value).toBe('2');
  await fireEvent.click(control('load-iron_ore'));
  expect(transfer).toHaveBeenCalledWith(site.id, 'iron_ore', 4, 'deposit');
  await waitFor(() => expect((control('order') as HTMLButtonElement).disabled).toBe(false));
  await fireEvent.click(control('order'));
  expect(orders).toHaveBeenCalledWith(site.id, 0, 'refine_iron_ore', 2);
  const bays = p.data.units[site.id].bays;
  if (!bays) throw Error('Missing slots');
  bays[0] = { kind: 'mill', batches: 2, progress: 7, recipeId: 'refine_iron_ore' };
  await waitFor(() => expect((control('progress') as HTMLProgressElement).value).toBe(7));
  expect(view.queryByTestId('factory-remove')).toBeNull();
  await fireEvent.click(control('feed-iron_ore'));
  await fireEvent.click(control('send-iron'));
  expect(view.emitted().connect).toEqual([
    ['belt', false, 'iron_ore'],
    ['belt', true, 'iron'],
  ]);
  await fireEvent.click(control('stop'));
  expect(orders).toHaveBeenLastCalledWith(site.id, 0, 'refine_iron_ore', 0);
});

it('preserves the legacy factory processor in both views', () => {
  const legacy = { ...site, factoryLayout: undefined };
  useBuildingStore().placedBuildings = [legacy];
  const full = render(ProductionPanel);
  expect(full.queryByTestId('factory-bays')).toBeNull();
  expect(full.getByLabelText(/Automatic recipe/)).toBeTruthy();
  full.unmount();
  const world = render(WorldStation, { props: { site: legacy } });
  expect(world.queryByTestId('factory-bays')).toBeNull();
  expect(world.getByLabelText(/Automatic recipe/)).toBeTruthy();
});

function supplyFactory() {
  const inventory = useInventoryStore();
  for (const id of ['iron', 'wire', 'power_core']) {
    inventory.items = planInventoryAddition(
      inventory.items,
      productionItem(id, 7),
      inventory.maxInventorySize
    ).items;
  }
}
it('rotates and nudges a new machine, prevents invalid placement and moves idle equipment', async () => {
  const p = useProductionStore();
  const unit = unitFor(p.data, site.id);
  unit.bays = emptyBays();
  unit.bays[1] = { kind: 'press', batches: 0, progress: 0 };
  supplyFactory();
  const install = vi.spyOn(p, 'installBay').mockResolvedValue(true);
  const move = vi.spyOn(p, 'moveBay').mockResolvedValue(true);
  const expand = vi.spyOn(p, 'expandFactory').mockImplementation(async () => {
    p.data.units[site.id].expanded = true;
    p.data.units[site.id].bays?.push(null, null);
    return true;
  });
  const view = render(WorldStation, { props: { site } });
  const button = (id: string) => view.getByTestId('factory-' + id) as HTMLButtonElement;
  await fireEvent.click(button('floor-toggle'));
  await fireEvent.click(button('rotate'));
  await fireEvent.keyDown(button('floor'), { key: 'ArrowLeft' });
  p.data = JSON.parse(JSON.stringify(p.data));
  await nextTick();
  await fireEvent.click(button('install'));
  expect(install).toHaveBeenCalledWith(site.id, 0, 'mill', { x: -3.96, z: 2.49, turn: 2 });
  await waitFor(() => expect(button('bay-1').disabled).toBe(false));
  await fireEvent.click(button('bay-1'));
  await fireEvent.click(button('compact'));
  await fireEvent.click(button('move'));
  expect(move).toHaveBeenCalledWith(site.id, 1, { x: -3.863, z: 1.4 - 2.4, turn: 1 });
  await waitFor(() => expect(button('expand').disabled).toBe(false));
  await fireEvent.click(button('expand'));
  expect(expand).toHaveBeenCalledWith(site.id, 0, 0, 0);
  await waitFor(() => expect(button('bay-7').disabled).toBe(false));
  await fireEvent.click(button('bay-7'));
  for (let i = 0; i < 3; i++)
    await fireEvent.keyDown(button('floor'), { key: 'ArrowLeft', shiftKey: true });
  expect(button('install').disabled).toBe(true);
  expect(view.getByText(/central aisle/)).toBeTruthy();
});

it('connects compatible ports, shows deliveries and switches machines and belts independently', async () => {
  const p = useProductionStore();
  const unit = unitFor(p.data, site.id);
  unit.bays = emptyBays();
  unit.bays[0] = { kind: 'mill', batches: 0, progress: 0, recipeId: 'refine_iron' };
  unit.bays[4] = {
    kind: 'press',
    batches: 0,
    progress: 0,
    recipeId: 'craft_wire',
    received: { iron: 1 },
  };
  supplyFactory();
  const connect = vi.spyOn(p, 'connectBelt').mockImplementation(async (_siteId, from, to, item) => {
    p.data.units[site.id].belts = [{ from, to, item, cargo: { quantity: 1, progress: 0.5 } }];
    return true;
  });
  const power = vi.spyOn(p, 'setBayPower').mockResolvedValue(true);
  const beltPower = vi.spyOn(p, 'setBeltPower').mockResolvedValue(true);
  const remove = vi.spyOn(p, 'removeBelt').mockResolvedValue(true);
  const view = render(ProductionPanel);
  const button = (id: string) => view.getByTestId('factory-' + id) as HTMLButtonElement;
  await fireEvent.click(button('floor-toggle'));
  expect(button('energy').textContent).toContain('Off grid');
  await fireEvent.click(button('belt-from'));
  await fireEvent.click(view.getByRole('option', { name: /^1 ·/ }));
  await fireEvent.click(button('belt-to'));
  await fireEvent.click(view.getByRole('option', { name: /^5 ·/ }));
  expect(button('belt-item').getAttribute('data-value')).toBe('iron');
  await fireEvent.click(button('connect'));
  expect(connect).toHaveBeenCalledWith(site.id, 0, 4, 'iron');
  await waitFor(() => expect(button('bay-4').disabled).toBe(false));
  await fireEvent.click(button('bay-4'));
  expect(button('buffer').textContent).toContain('2 / 192');
  expect(button('belts').textContent).toContain('1 received');
  expect(button('remove').disabled).toBe(true);
  expect(view.queryByTestId('factory-feed-iron')).toBeNull();
  expect((view.getByLabelText('Belt delivery') as HTMLProgressElement).value).toBe(0.5);
  await fireEvent.click(button('power'));
  expect(power).toHaveBeenCalledWith(site.id, 4, false);
  await waitFor(() => expect(button('belt-power-0-4-iron').disabled).toBe(false));
  await fireEvent.click(button('belt-power-0-4-iron'));
  expect(beltPower).toHaveBeenCalledWith(site.id, 0, 4, 'iron', false);
  await waitFor(() => expect(button('disconnect-0-4-iron').disabled).toBe(false));
  await fireEvent.click(button('disconnect-0-4-iron'));
  expect(remove).toHaveBeenCalledWith(site.id, 0, 4, 'iron');
});
it('selects either side of a storage transfer from the illustrated stock display', async () => {
  const depot = { ...site, blueprintId: 'storage_depot_01', factoryLayout: undefined };
  useBuildingStore().placedBuildings = [depot];
  useMachineStore().openMachine(site.id, depot.blueprintId);
  unitFor(useProductionStore().data, site.id).stock = { regolith: 6 };
  supplyFactory();
  const view = render(ProductionPanel);
  const select = view.getByRole('combobox', { name: 'Resource' });
  expect(view.getByTestId('stock-here-regolith').textContent).toContain('6');
  await fireEvent.click(view.getByTestId('stock-pack-iron'));
  expect(select.getAttribute('data-value')).toBe('iron');
  await fireEvent.click(view.getByTestId('stock-here-regolith'));
  expect(select.getAttribute('data-value')).toBe('regolith');
});

it('maps tapped and dragged floor points to metres without moving a running machine', async () => {
  const p = useProductionStore();
  const u = unitFor(p.data, site.id);
  u.bays = emptyBays();
  u.bays[0] = { kind: 'mill', batches: 0, progress: 0 };
  u.bays[1] = { kind: 'press', recipeId: 'craft_wire', batches: 2, progress: 3 };
  const move = vi.spyOn(p, 'moveBay').mockResolvedValue(true);
  const view = render(ProductionPanel);
  const control = (id: string) => view.getByTestId('factory-' + id);
  await fireEvent.click(control('floor-toggle'));
  const pad = control('floor');
  vi.spyOn(pad, 'getBoundingClientRect').mockReturnValue({
    width: 256,
    height: 216,
    left: 0,
    top: 0,
  } as DOMRect);
  const pointer = (element: HTMLElement, type: string, x: number, y: number) =>
    fireEvent(element, new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));
  await pointer(pad, 'pointerdown', 208, 168);
  await pointer(pad, 'pointerup', 208, 168);
  expect(view.getByText(/X 4.00 · Z 3.00/)).toBeTruthy();
  await pointer(control('floor-bay-0'), 'pointerdown', 208, 168);
  await pointer(pad, 'pointermove', 198, 148);
  await pointer(pad, 'pointerup', 198, 148);
  await fireEvent.click(control('move'));
  expect(move).toHaveBeenCalledWith(site.id, 0, { x: 3.5, z: 2, turn: 1 });
  await waitFor(() => expect(control('bay-1').hasAttribute('disabled')).toBe(false));
  await fireEvent.click(control('bay-1'));
  await pointer(pad, 'pointerdown', 208, 168);
  expect(view.queryByTestId('factory-move')).toBeNull();
  expect(move).toHaveBeenCalledTimes(1);
});

it('keeps a collected trace product accessible between lithium thresholds', async () => {
  const p = useProductionStore();
  const unit = unitFor(p.data, site.id);
  unit.bays = emptyBays();
  unit.bays[0] = { kind: 'mill', recipeId: 'refine_iron', batches: 0, progress: 0 };
  unit.stock.lithium = 1;
  unit.residue = { iron: 240000, silicon: 509000, aluminium: 246400, lithium: 5 };
  const transfer = vi.spyOn(p, 'transfer').mockResolvedValue(true);
  const view = render(WorldStation, { props: { site } });
  const collect = view.getByTestId('factory-collect-lithium');
  expect(collect.parentElement?.textContent).toContain('Partial · 1 here');
  await fireEvent.click(collect);
  expect(transfer).toHaveBeenCalledWith(site.id, 'lithium', 1, 'withdraw');
});


it('refreshes a loading expansion quote and recovers its displayed Regolith shortage without another confirmation', async () => {
  const production = useProductionStore();
  unitFor(production.data, site.id).bays = emptyBays();
  supplyFactory();
  let loaded = false;
  vi.spyOn(production, 'factoryExpansionQuote').mockImplementation(() => ({
    cost: { Iron: 6, Wire: 3, 'Power Core': 1, Regolith: 2 },
    fill: 2, yieldQty: 0,
    issue: loaded ? undefined : 'Wait for the ground beside the factory to load.',
    loading: !loaded,
  }));
  const expand = vi.spyOn(production, 'expandFactory').mockResolvedValue(true);
  const view = render(WorldStation, { props: { site } });
  await fireEvent.click(view.getByTestId('factory-floor-toggle'));
  const button = view.getByTestId('factory-expand') as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(view.getByText('Wait for the ground beside the factory to load.')).toBeTruthy();
  loaded = true;
  await waitFor(() => expect(view.queryByText('Wait for the ground beside the factory to load.')).toBeNull(), { timeout: 2000 });
  expect(view.getByText('Regolith 0 / 2')).toBeTruthy();
  expect(button.disabled).toBe(true);
  expect(expand).not.toHaveBeenCalled();
  const inventory = useInventoryStore();
  inventory.items = planInventoryAddition(inventory.items, productionItem('regolith', 2), inventory.maxInventorySize).items;
  await waitFor(() => expect(button.disabled).toBe(false));
  expect(view.getByText('Regolith 2 / 2')).toBeTruthy();
  await fireEvent.click(button);
  expect(expand).toHaveBeenCalledExactlyOnceWith(site.id, 0, 2, 0);
});
