import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, within } from '@testing-library/vue';
import { nextTick } from 'vue';
import SeedWorkbench from '@/views/gui/SeedWorkbench.vue';
import SeedPicker from '@/views/gui/SeedPicker.vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { newBiosphere } from '@/models/biology/Biosphere';
import { crossFlower, wildFlower, wildPlant, pioneerSeed } from '@/models/biology/FlowerGenes';

beforeEach(() => {
  setActivePinia(createPinia());
});
function seed(index: number) {
  const flower = wildFlower('iris', index);
  return {
    id: 'flower_seed',
    stackId: 'seed-' + index,
    name: flower.name,
    flower,
    iconPath: '',
    stackable: false,
    maxStackSize: 1,
    quantity: 1,
    position: { type: 'inventory' as const, index },
  };
}
function setup(research = 96, packets = [seed(0), seed(1)]) {
  const lab = useProductionStore(),
    pack = useInventoryStore();
  const spliceSeeds = vi.spyOn(lab, 'spliceSeeds').mockResolvedValue(true),
    studyFlowers = vi.spyOn(lab, 'studyFlowers').mockResolvedValue(true);
  lab.data.biology = { ...newBiosphere(), research, flowerStudy: 0 };
  lab.data.units.lab = { progress: 0, batches: 0, stock: {} };
  pack.setItems(packets);
  const view = render(SeedWorkbench, { props: { id: 'lab' } });
  const button = (name: string | RegExp) => view.getByRole('button', { name });
  const slider = (name: string) => view.getByRole('slider', { name });
  return { bio: lab.data.biology, lab, pack, view, button, slider, spliceSeeds, studyFlowers };
}
it('requires research and distinct viable parents, including after a pack change', async () => {
  const { bio, view, pack, button, spliceSeeds } = setup(95);
  expect(view.queryByRole('combobox')).toBeNull();
  bio.research = 96;
  await nextTick();
  const a = view.getByLabelText('Parent A'),
    b = view.getByLabelText('Parent B');
  await fireEvent.update(a, 'seed-1');
  expect((b as HTMLSelectElement).value).toBe('seed-0');
  await fireEvent.click(button('Splice seeds'));
  expect(spliceSeeds).toHaveBeenCalledWith('lab', 'seed-1', 'seed-0', {});
  pack.setItems([seed(0), { ...seed(2), flower: undefined }]);
  await nextTick();
  expect(view.getByText('Find one more plant seed')).toBeTruthy();
  expect(view.queryByText('Splice seeds')).toBeNull();
});
it('locks research behind lab soil and only sends the traits the player adjusted', async () => {
  const { lab, bio, button, slider, spliceSeeds, studyFlowers, view } = setup();
  expect(button(/Study size/).hasAttribute('disabled')).toBe(true);
  expect(slider('Size').hasAttribute('disabled')).toBe(true);
  lab.data.units.lab.stock.soil = 1;
  await nextTick();
  await fireEvent.click(button(/Study size/));
  expect(studyFlowers).toHaveBeenCalledWith('lab');
  bio.flowerStudy = 1;
  await nextTick();
  expect(slider('Petals').hasAttribute('disabled')).toBe(true);
  await fireEvent.update(slider('Size'), '1.31');
  bio.flowerStudy = 3;
  await nextTick();
  await fireEvent.update(slider('Petals'), '12');
  await fireEvent.update(slider('Curl'), '0.88');
  const dials = { size: 1.31, petals: 12, curl: 0.88 };
  expect(
    await view.findByText(crossFlower(seed(0).flower, seed(1).flower, dials).name)
  ).toBeTruthy();
  await fireEvent.click(button('Splice seeds'));
  expect(spliceSeeds).toHaveBeenCalledWith('lab', 'seed-0', 'seed-1', dials);
  await fireEvent.click(button('Reset traits'));
  expect(button('Reset traits').hasAttribute('disabled')).toBe(true);
  useMachineStore().disabledBuildingIds.lab = true;
  await nextTick();
  expect(button('Splice seeds').hasAttribute('disabled')).toBe(true);
});
it('scrubs preview stages independently of the pack and unloads on collapse', async () => {
  const { view, button, pack } = setup();
  const range = await view.findByRole('slider', { name: 'Growth stage' });
  await fireEvent.click(button('Bud'));
  expect(range.getAttribute('aria-valuetext')).toContain('Bud');
  await fireEvent.update(range, '100');
  expect(button('Seeds').getAttribute('aria-pressed')).toBe('true');
  await fireEvent.click(button(/Seed workbench/));
  expect(view.queryByLabelText('Growth stage')).toBeNull();
  expect(pack.items.map((x) => x.stackId)).toEqual(['seed-0', 'seed-1']);
});

it('prefers another variety to twin packets, but permits choosing the twins', async () => {
  const { view, button, spliceSeeds } = setup(96, [
    seed(0),
    { ...seed(0), stackId: 'twin' },
    seed(1),
  ]);
  const b = view.getByLabelText('Parent B');
  expect((b as HTMLSelectElement).value).toBe('seed-1');
  await fireEvent.update(b, 'twin');
  await fireEvent.click(button('Splice seeds'));
  expect(spliceSeeds).toHaveBeenCalledWith('lab', 'seed-0', 'twin', {});
});
it('protects game movement keys, allows Escape and blocks duplicate orders during a save', async () => {
  const { view, button, lab, spliceSeeds } = setup();
  let finish: ((ok: boolean) => void) | undefined;
  spliceSeeds.mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      })
  );
  const order = button('Splice seeds');
  const bubbled = vi.fn();
  view.container.addEventListener('keydown', bubbled);
  await fireEvent.keyDown(order, { key: 'ArrowLeft' });
  expect(bubbled).not.toHaveBeenCalled();
  await fireEvent.keyDown(order, { key: 'Escape' });
  expect(bubbled).toHaveBeenCalledOnce();
  await fireEvent.click(order);
  expect(order.hasAttribute('disabled')).toBe(true);
  await fireEvent.click(order);
  expect(spliceSeeds).toHaveBeenCalledOnce();
  lab.message = 'The research center needs full power and an available researcher.';
  finish?.(false);
  expect(await view.findByText(lab.message)).toBeTruthy();
  expect(order.hasAttribute('disabled')).toBe(false);
});

it('shows the required socket as the player changes the size dial', async () => {
  const tree = { ...seed(0), flower: { ...wildPlant('iris', 0, 'tree'), size: 1 } };
  const vine = { ...seed(1), flower: { ...wildPlant('iris', 1, 'vine'), size: 1 } };
  const { view, slider, bio } = setup(96, [tree, vine]);
  bio.flowerStudy = 1;
  await nextTick();
  expect(view.getByText(/Large socket/)).toBeTruthy();
  await fireEvent.update(slider('Size'), '0.65');
  expect(view.getByText(/Medium socket/)).toBeTruthy();
});

it('rejects a stale selection when changing sockets and accepts every size on the grove floor', async () => {
  const tree = { ...seed(0), flower: { ...wildPlant('iris', 0, 'tree'), size: 1 } };
  const cap = { ...seed(1), flower: wildPlant('iris', 1, 'mushroom') };
  useInventoryStore().setItems([tree, cap]);
  const view = render(SeedPicker, { props: { modelValue: tree.stackId, socket: 'Large' } });
  const grid = within(view.getByRole('list', { name: 'Seeds in your backpack' }));
  const choices = () =>
    grid.getAllByRole('button').map((button) => button.hasAttribute('disabled'));
  expect(choices()).toEqual([false, false]);
  await view.rerender({ socket: 'Small' });
  expect(choices()).toEqual([true, false]);
  expect(view.getByText(/Needs a large planter/)).toBeTruthy();
  expect(view.emitted('update:modelValue')).toContainEqual(['']);
  await view.rerender({ socket: undefined, modelValue: '' });
  expect(choices()).toEqual([false, false]);
});

it('previews pioneer tolerances early and recomputes them for a larger habit after Lantern moths', async () => {
  const moss = { ...seed(0), flower: pioneerSeed('moss') };
  const mat = { ...seed(1), flower: pioneerSeed('mycelium') };
  const tree = { ...seed(2), flower: wildPlant('mars', 2, 'tree') };
  const { view, bio } = setup(18, [moss, mat, tree]);
  const left = view.getByLabelText('Parent A') as HTMLSelectElement;
  expect(left.options).toHaveLength(2);
  expect(await view.findByText('Mycelium required')).toBeTruthy();
  expect(view.getByText('Minimum moisture')).toBeTruthy();
  expect(view.getByText(/Tolerates −70/)).toBeTruthy();
  expect(view.getByText(/Moss Seeder · Bio 1/)).toBeTruthy();
  bio.research = 96;
  await nextTick();
  await fireEvent.update(left, tree.stackId);
  expect(view.getByText(/Too fragile/)).toBeTruthy();
  expect(view.getByText(/Moss Seeder · Bio 7/)).toBeTruthy();
  expect(view.getByText(/2 food per pick/)).toBeTruthy();
});
