import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, expect, it } from 'vitest';
import { productionItem } from '@/models/machines/Production';
import { planInventoryAddition, useInventoryStore } from '@/stores/inventoryStore';
import { useStockTransferLimits } from '@/views/gui/stockTransfer';

beforeEach(() => {
  setActivePinia(createPinia());
});

it('sizes each drop from the indicated source and never reverses an emptied source', () => {
  const pack = useInventoryStore();
  pack.items = planInventoryAddition([], productionItem('iron', 6), 2).items;
  const stock = { iron: 3 };
  let free = 10;
  const { planDrop } = useStockTransferLimits(
    () => stock,
    () => free
  );
  expect(planDrop('iron', 'pack', 8)).toEqual({ direction: 'deposit', quantity: 6, reason: '' });
  free = 1;
  expect(planDrop('iron', 'pack', 8).quantity).toBe(1);
  expect(planDrop('iron', 'here', 8)).toEqual({ direction: 'withdraw', quantity: 3, reason: '' });
  stock.iron = 0;
  expect(planDrop('iron', 'here', 8)).toEqual({
    direction: 'withdraw',
    quantity: 0,
    reason: 'No items left here.',
  });
  free = -1;
  expect(planDrop('iron', 'pack', 1).quantity).toBe(0);
});

it('only withdraws what can fit in the last stack and refuses invalid input', () => {
  const pack = useInventoryStore();
  pack.maxInventorySize = 1;
  const stack = productionItem('iron').maxStackSize;
  pack.items = planInventoryAddition([], productionItem('iron', stack - 1), 1).items;
  const { planDrop } = useStockTransferLimits(
    () => ({ iron: 4, regolith: 8 }),
    () => 4
  );
  expect(planDrop('iron', 'here', 4).quantity).toBe(1);
  expect(planDrop('regolith', 'here', 1).reason).toMatch(/No pack space/);
  for (const requested of [0, -1, NaN, 1.5, Infinity]) {
    const result = planDrop('iron', 'pack', requested);
    expect(result.quantity).toBe(0);
    expect(result.reason).toMatch(/quantity/);
  }
});
