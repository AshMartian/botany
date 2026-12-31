import { freshStorage, observeWrites, savedInventory } from '@/tests/persistence/gameStorage';
import { it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent } from '@testing-library/vue';
import Hotbar from '@/views/gui/Hotbar.vue';
import { Pickaxe, Regolith } from '@/models/inventory/items';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';

it('equips the tapped hotbar tool through the shared inventory selection', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  usePlayerStore().setPlayerId('touch');
  const inventory = useInventoryStore();
  inventory.items = [
    {
      ...new Pickaxe().serialize(),
      stackId: 'mining-tool',
      position: { type: 'hotbar', index: 2 },
    },
  ];
  const view = render(Hotbar, { global: { plugins: [pinia] } });
  await fireEvent.click(
    view.container.querySelector('[data-inventory-type=hotbar][data-inventory-index="2"] img')!
  );
  expect(inventory.activeHotbarItem?.id).toBe('pickaxe');
  expect(view.queryByTitle('Remove Pickaxe from slot')).toBeNull();
  expect(inventory.items[0].position).toEqual({ type: 'hotbar', index: 2 });
  await fireEvent.mouseEnter(view.container.querySelector('.inventory-item')!);
  expect(view.getByText(/A sturdy pickaxe/)).toBeTruthy();
  await fireEvent.click(view.getByRole('button', { name: 'Empty hands (0)' }));
  expect(inventory.loadout.hand).toBeUndefined();
  expect(inventory.activeHotbarSlot).toBe(-1);
});

freshStorage();

it.each(['shiftKey', 'ctrlKey', 'failure'])(
  'splits a raced pickup atomically via hotbar %s',
  async (action) => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const player = 'hotbar';
    usePlayerStore().setPlayerId(player);
    const inventory = useInventoryStore();
    inventory.items = [
      { ...new Regolith(4).serialize(), stackId: 'source', position: { type: 'hotbar', index: 2 } },
    ];
    await inventory.initializeInventory(player);
    const view = render(Hotbar, { props: { inInventory: true }, global: { plugins: [pinia] } });
    const split = vi.spyOn(inventory, 'splitStack');
    const pickup = inventory.addItem(player, new Regolith(1).serialize());
    let writes = 0;
    observeWrites((_db, store) => {
      if (store === 'player-inventories' && ++writes === 2 && action === 'failure')
        throw new DOMException('Quota reached', 'QuotaExceededError');
    });
    const target = view.container.querySelector('[data-inventory-index="2"]');
    if (!target) throw Error('Missing hotbar slot');
    await fireEvent.click(target, action === 'ctrlKey' ? { ctrlKey: true } : { shiftKey: true });
    await pickup;
    expect(split).toHaveBeenCalledOnce();
    expect(await split.mock.results[0].value).toBe(action !== 'failure');
    const expected = action === 'failure' ? [5] : action === 'shiftKey' ? [3, 2] : [4, 1];
    expect(writes).toBe(2);
    expect(inventory.items.map((item) => item.quantity)).toEqual(expected);
    expect((await savedInventory(player))?.map((item) => item.quantity)).toEqual(expected);
    view.unmount();
  }
);
