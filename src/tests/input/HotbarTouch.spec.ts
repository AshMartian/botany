import { it, expect } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent } from '@testing-library/vue';
import Hotbar from '@/views/gui/Hotbar.vue';
import { Pickaxe } from '@/models/inventory/items';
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
