import '@/stores/terrainStore';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import WorldStation from '@/views/gui/WorldStation.vue';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { defaultPose } from '@/models/building/FactoryLayout';
import { emptyBays } from '@/models/machines/FactoryBays';

const site = {
  id: 'factory-a',
  blueprintId: 'industrial_factory_01',
  factoryLayout: 1 as const,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'draft-player',
};
beforeEach(() => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('draft-player');
  useBuildingStore().placedBuildings = [site, { ...site, id: 'factory-b' }];
  const p = useProductionStore();
  p.ready = true;
  for (const id of ['factory-a', 'factory-b']) {
    const bays = emptyBays();
    bays[0] = { kind: 'mill', batches: 0, progress: 0 };
    bays[3] = { kind: 'mill', batches: 0, progress: 0 };
    p.data.units[id] = { stock: { iron_ore: 4 }, bays, batches: 0, progress: 0 };
  }
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const mount = (id = site.id, embedded = true) =>
  render(WorldStation, { props: { site: { ...site, id }, embedded, initialBay: 0 } });
async function draftOrder(view: ReturnType<typeof mount>) {
  await fireEvent.click(view.getByTestId('factory-bay-3'));
  await fireEvent.click(view.getByTestId('factory-recipe'));
  const option = document.querySelector('[role="option"][data-value="refine_iron"]');
  if (!option) throw Error('Missing wet recovery option');
  await fireEvent.click(option);
  await fireEvent.update(view.getByTestId('factory-batches'), '7');
}
it('retains embedded bay, recipe, batch and floor pose drafts over host remount and ticks without committing work', async () => {
  const p = useProductionStore();
  const order = vi.spyOn(p, 'orderBay'),
    move = vi.spyOn(p, 'moveBay'),
    install = vi.spyOn(p, 'installBay');
  const before = JSON.stringify(p.data);
  let view = mount();
  await draftOrder(view);
  await fireEvent.click(view.getByTestId('factory-floor-toggle'));
  await fireEvent.click(view.getByTestId('factory-rotate'));
  await nextTick();
  const inspector = useBuildingInspectorStore();
  expect(inspector.session(site.id).factory).toMatchObject({
    index: 3,
    recipe: 'refine_iron',
    batches: 7,
    editing: true,
    pose: { turn: (defaultPose(3).turn + 1) % 4 },
  });
  const pose = { ...inspector.session(site.id).factory?.pose };
  view.unmount();
  p.data = JSON.parse(JSON.stringify(p.data));
  view = mount();
  expect(view.getByTestId('factory-bay-3').getAttribute('aria-pressed')).toBe('true');
  expect(view.getByTestId('factory-recipe').getAttribute('data-value')).toBe('refine_iron');
  expect((view.getByTestId('factory-batches') as HTMLInputElement).value).toBe('7');
  expect(view.getByTestId('factory-floor-toggle').getAttribute('aria-pressed')).toBe('true');
  expect(inspector.session(site.id).factory?.pose).toEqual(pose);
  expect(JSON.stringify(p.data)).toBe(before);
  expect(order).not.toHaveBeenCalled();
  expect(move).not.toHaveBeenCalled();
  expect(install).not.toHaveBeenCalled();
});
it('isolates drafts by factory and player', async () => {
  let view = mount();
  await draftOrder(view);
  view.unmount();
  view = mount('factory-b');
  expect((view.getByTestId('factory-batches') as HTMLInputElement).value).toBe('1');
  expect(view.getByTestId('factory-bay-0').getAttribute('aria-pressed')).toBe('true');
  view.unmount();
  view = mount();
  expect((view.getByTestId('factory-batches') as HTMLInputElement).value).toBe('7');
  view.unmount();
  usePlayerStore().setPlayerId('other-player');
  view = mount();
  expect((view.getByTestId('factory-batches') as HTMLInputElement).value).toBe('1');
});
it('does not persist standalone legacy console drafts or destructive confirmations', async () => {
  let view = mount(site.id, false);
  await draftOrder(view);
  view.unmount();
  expect(useBuildingInspectorStore().session(site.id).factory).toBeUndefined();
  view = mount(site.id, false);
  expect((view.getByTestId('factory-batches') as HTMLInputElement).value).toBe('1');
  view.unmount();
  view = mount();
  await fireEvent.click(view.getByTestId('factory-remove'));
  expect(view.getByTestId('factory-confirm-remove')).toBeTruthy();
  view.unmount();
  view = mount();
  expect(view.queryByTestId('factory-confirm-remove')).toBeNull();
});
it('reconciles a genuinely replaced live order instead of restoring an incompatible saved pose and recipe', async () => {
  let view = mount();
  await draftOrder(view);
  await fireEvent.click(view.getByTestId('factory-floor-toggle'));
  await fireEvent.click(view.getByTestId('factory-rotate'));
  view.unmount();
  const bay = useProductionStore().data.units[site.id].bays?.[3];
  if (!bay) throw Error('Missing bay');
  bay.recipeId = 'refine_silicon';
  view = mount();
  expect(view.getByTestId('factory-recipe').getAttribute('data-value')).toBe('refine_silicon');
  expect((view.getByTestId('factory-batches') as HTMLInputElement).value).toBe('1');
  expect(useBuildingInspectorStore().session(site.id).factory?.pose).toBeUndefined();
});
