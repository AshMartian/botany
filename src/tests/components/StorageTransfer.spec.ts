import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { productionItem, unitFor } from '@/models/machines/Production';
import { restoreResidents } from '@/services/Residents';
import { useColonyStore } from '@/stores/colonyStore';
import StorageTransfer from '@/views/gui/StorageTransfer.vue';

const site = { id: 'zone', blueprintId: 'storage_depot_01' };
beforeEach(() => {
  setActivePinia(createPinia());
  useProductionStore().ready = true;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function carry(id: string, quantity: number) {
  const inventory = useInventoryStore();
  const plan = planInventoryAddition(
    inventory.items,
    productionItem(id, quantity),
    inventory.maxInventorySize
  );
  expect(plan.added).toBe(quantity);
  inventory.items = plan.items;
}
function open(stock: Record<string, number>, compact = false) {
  const production = useProductionStore();
  const zone = unitFor(production.data, site.id);
  zone.stock = stock;
  const command = vi.spyOn(production, 'transfer').mockResolvedValue(true);
  const view = render(StorageTransfer, { props: { site, compact } });
  const quantity = view.queryByRole('spinbutton', { name: 'Quantity' }) as HTMLInputElement;
  const button = (name: string) => view.getByRole('button', { name }) as HTMLButtonElement;
  return { ...view, button, quantity, command, zone: production.data.units[site.id] };
}

it.each([false])(
  'starts with a single carried item in either view (compact %s)',
  async (compact) => {
    carry('iron', 1);
    const view = open({ regolith: 6 }, compact);
    expect(view.quantity.value).toBe('1');
    expect(view.getByTestId('stock-pack-iron').getAttribute('aria-pressed')).toBe('true');
    await fireEvent.click(view.button(compact ? 'Load from pack' : 'Load from inventory'));
    expect(view.command).toHaveBeenCalledWith('zone', 'iron', 1, 'deposit');
  }
);
it('previews the amount that fits in each direction, without moving stock on selection', async () => {
  carry('iron', 10);
  const view = open({ iron: 8, regolith: 228 });
  await fireEvent.click(view.button('Set maximum to load · 4'));
  expect(view.quantity.value).toBe('4');
  await fireEvent.click(view.getByTestId('stock-here-iron'));
  expect(view.getByTestId('stock-pack-iron').getAttribute('aria-pressed')).toBe('false');
  expect(view.getByTestId('stock-here-iron').getAttribute('aria-pressed')).toBe('true');
  await fireEvent.click(view.button('Set maximum to collect · 8'));
  expect(view.quantity.value).toBe('8');
  expect(view.button('Load from inventory').disabled).toBe(true);
  expect(view.command).not.toHaveBeenCalled();
  await fireEvent.click(view.button('Collect to inventory'));
  expect(view.command).toHaveBeenCalledWith('zone', 'iron', 8, 'withdraw');
});
it('moves the selected stack and modifier amounts without bulk controls', async () => {
  carry('iron', 5);
  const stack = useInventoryStore().items[0];
  const view = open({ iron: 8 }, true);
  expect(view.queryByRole('spinbutton', { name: 'Quantity' })).toBeNull();
  const iron = view.getByTestId('stock-pack-iron');
  await fireEvent.click(iron, { shiftKey: true });
  expect(view.command).toHaveBeenLastCalledWith('zone', 'iron', 2, 'deposit', undefined, stack.stackId);
  await fireEvent.click(iron, { ctrlKey: true });
  expect(view.command).toHaveBeenLastCalledWith('zone', 'iron', 1, 'deposit', undefined, stack.stackId);
  await fireEvent.click(iron);
  await fireEvent.click(view.getByRole('button', { name: /^(Store|Take) / }));
  expect(view.command).toHaveBeenLastCalledWith('zone', 'iron', 5, 'deposit', undefined, stack.stackId);
  await fireEvent.click(view.getByTestId('stock-here-iron'), { shiftKey: true });
  expect(view.command).toHaveBeenLastCalledWith('zone', 'iron', 4, 'withdraw');
});
it('moves the stack highlighted by the most recent modifier gesture', async () => {
  carry('iron', 10);
  const [, second] = useInventoryStore().items;
  const view = open({ iron: 8 }, true);
  await fireEvent.click(view.getByTestId('stock-pack-iron'));
  await fireEvent.click(view.getByTestId('stock-pack-' + second.stackId), { shiftKey: true });
  expect(view.getByTestId('stock-pack-' + second.stackId).getAttribute('aria-pressed')).toBe('true');
  await fireEvent.click(view.getByRole('button', { name: /^(Store|Take) / }));
  expect(view.command).toHaveBeenLastCalledWith('zone', 'iron', 5, 'deposit', undefined, second.stackId);
});
it('limits withdrawals to available pack space', async () => {
  const inventory = useInventoryStore();
  inventory.maxInventorySize = 1;
  carry('iron', productionItem('iron').maxStackSize - 1);
  const view = open({ iron: 8 }, true);
  await fireEvent.click(view.getByTestId('stock-here-iron'), { shiftKey: true });
  expect(view.command).toHaveBeenCalledWith('zone', 'iron', 1, 'withdraw');
  await fireEvent.click(view.getByTestId('stock-here-iron'));
  inventory.items[0].quantity++;
  await nextTick();
  expect(view.getByRole<HTMLButtonElement>('button', { name: /^(Store|Take) / }).disabled).toBe(true);
});
it('protects inherited spores and guides the player to a valid withdrawal instead', async () => {
  carry('dome_spore', 1);
  useInventoryStore().items[0].lineage = { generation: 1, hue: 1, lobes: 2, vigor: 1 };
  const view = open({ iron: 3 });
  expect(view.getByTestId('stock-here-iron').getAttribute('aria-pressed')).toBe('true');
  await fireEvent.click(view.getByTestId('stock-pack-dome_spore'));
  expect(view.button('Load from inventory').disabled).toBe(true);
  expect(view.getByTestId('storage-transfer-hint').textContent).toContain('Plant inherited spores');
});

it('transposes the three backpack rows, preserving holes, duplicate stacks, bays and hotbar slots', async () => {
  const inv = useInventoryStore();
  inv.items = [1, 9, 0, 26, 27].map((index, i) => ({
    ...productionItem('iron', i + 1),
    stackId: 'iron-' + i,
    position: { type: 'inventory' as const, index },
  }));
  inv.items.push({
    ...productionItem('wire', 1),
    stackId: 'bar',
    position: { type: 'hotbar', index: 3 },
  });
  const view = open({});
  const pack = view.container.querySelector('[data-shelf="pack"]')!;
  const [bar, first, second] = pack.querySelectorAll('ul');
  expect(bar.children[3].textContent).toBe('1');
  expect(first.children).toHaveLength(27);
  expect([0, 1, 2, 3, 26].map((i) => first.children[i].textContent)).toEqual([
    '3',
    '2',
    '',
    '1',
    '4',
  ]);
  expect(second.children[0].textContent).toBe('5');
  const button = first.children[1].querySelector('button')!;
  expect(button.getAttribute('title')).toBeNull();
  await fireEvent.pointerEnter(button);
  expect(view.getByRole('tooltip').textContent).toContain('Stack 2/5');
  await fireEvent.pointerLeave(button);
  expect(view.queryByRole('tooltip')).toBeNull();
  await fireEvent.click(button);
  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(view.command).not.toHaveBeenCalled();
});

it('explains a reserved meal in an empty pack on selection and direct transfer', async () => {
  const meal = { site: 'zone', started: 0, takeaway: false, served: false, seat: 0 };
  useColonyStore().data.residents = restoreResidents([{ id: 1, home: 'home', bed: 0, meal }], 1);
  const production = useProductionStore();
  unitFor(production.data, site.id).stock.food = 1;
  const command = vi.spyOn(production, 'transfer');
  const view = render(StorageTransfer, {
    props: { compact: true, site: { ...site, blueprintId: 'restaurant_01' } },
  });
  const food = view.getByTestId('stock-here-food');
  await fireEvent.click(food);
  expect(view.getByTestId('storage-transfer-hint').textContent).toContain('Reserved for residents');
  await fireEvent.click(food, { ctrlKey: true });
  expect(view.getByTestId('storage-transfer-status').textContent).toBe('Reserved for residents');
  expect(command).not.toHaveBeenCalled();
});

it('shows the oldest food stage in place and keeps waste available for a separate transfer', async () => {
  const { FOOD_LIFE } = await import('@/models/machines/Freshness');
  const view = open({ food: 3, spoiled_food: 2 }, true);
  view.zone.foodAges = { 0: 2, [FOOD_LIFE - 1]: 1 };
  await fireEvent.click(view.getByTestId('stock-here-food'));
  expect(view.getByTestId('storage-transfer-hint').textContent).toContain('Oldest · Use soon');
  expect(view.command).not.toHaveBeenCalled();
  await fireEvent.click(view.getByTestId('stock-here-spoiled_food'), { ctrlKey: true });
  expect(view.command).toHaveBeenCalledWith('zone', 'spoiled_food', 1, 'withdraw');
});
