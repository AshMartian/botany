import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import WorldStation from '@/views/gui/WorldStation.vue';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { productionItem } from '@/models/machines/Production';
function formOf(button: HTMLElement): HTMLFormElement {
  const form = button.closest('form');
  if (!form) throw Error('Order form missing');
  return form;
}
const site = {
  id: 'ui-processor',
  blueprintId: 'replicator_01',
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'ui',
};
beforeEach(() => {
  setActivePinia(createPinia());
  const p = useProductionStore();
  p.ready = true;
  p.pending = 1;
  p.data.units[site.id] = {
    stock: { iron_ore: 3 },
    batches: 1,
    progress: 2,
    recipeId: 'refine_iron_ore',
    status: 'Waiting for input',
  };
});
it('accepts an order during a background tick but blocks duplicate local submissions until completion', async () => {
  const p = useProductionStore();
  let complete!: (value: boolean) => void;
  const save = vi.spyOn(p, 'configureProcessor').mockImplementation(
    () =>
      new Promise<boolean>((resolve) => {
        complete = resolve;
      })
  );
  const view = render(WorldStation, { props: { site } });
  const button = view.getByRole('button', { name: 'Save order' }) as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  await fireEvent.submit(formOf(button));
  expect(
    view.getByRole('button', { name: 'Saving order…' }).getAttribute('disabled')
  ).not.toBeNull();
  await fireEvent.submit(formOf(button));
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(site.id, 'refine_iron_ore', 1);
  complete(true);
  await nextTick();
  await nextTick();
  expect(view.getByRole('status').textContent).toContain('Order saved.');
  expect((view.getByRole('button', { name: 'Save order' }) as HTMLButtonElement).disabled).toBe(
    false
  );
});
it('accepts a buffer transfer during background work and retains its result without duplicate dispatch', async () => {
  const p = useProductionStore(),
    pack = useInventoryStore();
  pack.items = [{ ...productionItem('iron_ore', 2), stackId: 'carried', position: { type: 'inventory', index: 0 } }];
  let complete!: (value: boolean) => void;
  const transfer = vi.spyOn(p, 'transfer').mockImplementation(
    () =>
      new Promise<boolean>((resolve) => {
        complete = resolve;
      })
  );
  const view = render(WorldStation, { props: { site } });
  await fireEvent.click(view.getByRole('button', { name: 'Move items' }));
  await fireEvent.update(view.getByRole('spinbutton', { name: 'Quantity' }), '1');
  const load = view.getByRole('button', { name: 'Load from pack' }) as HTMLButtonElement;
  expect(load.disabled).toBe(false);
  await fireEvent.click(load);
  await fireEvent.click(load);
  expect(transfer).toHaveBeenCalledTimes(1);
  expect(transfer).toHaveBeenCalledWith(site.id, 'iron_ore', 1, 'deposit');
  p.message = 'Items loaded.';
  complete(true);
  await nextTick();
  await nextTick();
  expect(view.getByRole('status').textContent).toBe('Items loaded.');
  p.data = JSON.parse(JSON.stringify(p.data));
  await nextTick();
  expect(view.getByRole('status').textContent).toBe('Items loaded.');
});
it('rejects invalid batch numbers and loading-state submissions without writing', async () => {
  const p = useProductionStore();
  const save = vi.spyOn(p, 'configureProcessor').mockResolvedValue(false);
  const view = render(WorldStation, { props: { site } });
  await fireEvent.update(view.getByLabelText('Batches'), '-1');
  const button = view.getByRole('button', { name: 'Save order' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  await fireEvent.submit(formOf(button));
  expect(save).not.toHaveBeenCalled();
  await fireEvent.update(view.getByLabelText('Batches'), '1');
  p.ready = false;
  await nextTick();
  expect(button.disabled).toBe(true);
  await fireEvent.submit(formOf(button));
  expect(save).not.toHaveBeenCalled();
});
