import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { mount } from '@vue/test-utils';
import QuarryManage from '@/views/gui/QuarryManage.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
const site = {
  id: 'mine',
  blueprintId: 'excavator_01',
  placedByPlayerId: 'player',
  position: { x: 0, y: 0, z: 0 },
  globalPosition: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
};
beforeEach(() => {
  setActivePinia(createPinia());
  useProductionStore().ready = true;
  useBuildingStore().placedBuildings = [site];
});
it('opens the terrain editor from an existing spatial inspector and retains its return context', async () => {
  const b = useBuildingStore();
  b.worldBuild = { focusId: 'mine' };
  const view = mount(QuarryManage, { props: { site }, global: { stubs: { MineManage: true } } });
  expect(view.get('[data-testid=quarry-boundary]').attributes('disabled')).toBeUndefined();
  await view.get('[data-testid=quarry-boundary]').trigger('click');
  expect(b.worldBuild?.quarryId).toBe('mine');
  expect(b.worldBuild?.quarryReturn).toBe(true);
  view.unmount();
});
it('does not interrupt pending placement or a moving structure', async () => {
  const b = useBuildingStore();
  b.isPlacementPending = true;
  b.worldBuild = { focusId: 'mine' };
  const view = mount(QuarryManage, { props: { site }, global: { stubs: { MineManage: true } } });
  expect(view.get('[data-testid=quarry-boundary]').attributes('disabled')).toBeDefined();
  await view.get('[data-testid=quarry-boundary]').trigger('click');
  expect(b.worldBuild.quarryId).toBeUndefined();
  view.unmount();
});
