import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { productionItem, unitFor } from '@/models/machines/Production';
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
  const quantity = view.getByRole('spinbutton', { name: 'Quantity' }) as HTMLInputElement;
  const button = (name: string) => view.getByRole('button', { name }) as HTMLButtonElement;
  return { ...view, button, quantity, command, zone: production.data.units[site.id] };
}

it.each([true, false])(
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
it('allows a partial stack in the last occupied pack slot, and preserves a draft across arrivals', async () => {
  const inventory = useInventoryStore();
  inventory.maxInventorySize = 1;
  carry('iron', productionItem('iron').maxStackSize - 1);
  const view = open({ iron: 8 }, true);
  await fireEvent.click(view.getByTestId('stock-here-iron'));
  expect(view.button('Set maximum to take · 1').disabled).toBe(false);
  view.zone.stock.regolith = 232;
  inventory.items[0].quantity++;
  await nextTick();
  expect(view.button('Take to pack').disabled).toBe(true);
  expect(view.button('Load from pack').disabled).toBe(true);
  expect(view.getByTestId('stock-here-iron').getAttribute('aria-pressed')).toBe('true');
  expect(view.quantity.value).toBe('1');
  expect(view.getByTestId('storage-summary').textContent).toContain('Storage full');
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
