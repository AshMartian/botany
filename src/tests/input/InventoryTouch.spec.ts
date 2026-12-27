import { it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent } from '@testing-library/vue';
import Inventory from '@/views/gui/Inventory.vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useAppStore } from '@/stores/appStore';

it('returns from touch inventory without capturing a desktop pointer', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  useAppStore().isMobile = true;
  useInventoryStore().isInventoryOpen = true;
  vi.spyOn(useInventoryStore(), 'initializeInventory').mockResolvedValue();
  const canvas = document.createElement('canvas');
  canvas.id = 'canvas';
  document.body.append(canvas);
  let lockRequested = false;
  canvas.requestPointerLock = () => {
    lockRequested = true;
    return Promise.resolve();
  };
  try {
    const view = render(Inventory, { global: { plugins: [pinia] } });
    await fireEvent.click(view.getByRole('button', { name: 'Close inventory' }));
    expect(useInventoryStore().isOpen).toBe(false);
    expect(lockRequested).toBe(false);
  } finally {
    canvas.remove();
  }
});
