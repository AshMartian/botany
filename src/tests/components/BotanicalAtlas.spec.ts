import '@/stores/terrainStore';
import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, screen } from '@testing-library/vue';
import { newBiosphere } from '@/models/biology/Biosphere';
import { book, discover } from '@/models/biology/Botany';
import { crossFlower, wildPlant } from '@/models/biology/FlowerGenes';
import { useProductionStore } from '@/stores/productionStore';
import BotanicalAtlas from '@/views/gui/BotanicalAtlas.vue';
import BioProgress from '@/views/gui/BioProgress.vue';
import PigmentEditor from '@/views/gui/PigmentEditor.vue';

function setup() {
  setActivePinia(createPinia());
  const store = useProductionStore();
  const b = newBiosphere();
  b.research = 96;
  const a = wildPlant('iris', 1, 'tree'),
    c = wildPlant('iris', 2, 'flower');
  discover(b, a, 'wild');
  discover(b, c, 'wild');
  for (let i = 0; i < 6; i++) discover(b, wildPlant('iris', i, 'mushroom'), 'wild');
  const g = crossFlower(a, c);
  discover(b, g, 'lab', [a.key, c.key]);
  store.data.biology = b;
  return { store, g, a, c };
}

it('filters and pages a collection, follows lineage across pages and limits renaming to lab entries', async () => {
  const { store, g, a } = setup();
  const rename = vi.spyOn(store, 'renameSpecies').mockResolvedValue(true);
  const view = render(BotanicalAtlas, { props: { id: 'lab' } });
  expect(screen.getByRole('heading', { name: g.name })).toBeTruthy();
  await fireEvent.update(screen.getByLabelText('Rename species'), 'Lumen');
  await fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
  expect(rename).toHaveBeenCalledWith('lab', g.key, 'Lumen');
  await fireEvent.click(screen.getByRole('button', { name: /^A / }));
  expect(screen.getByRole('heading', { name: a.name })).toBeTruthy();
  expect(screen.queryByLabelText('Rename species')).toBeNull();
  await fireEvent.click(screen.getByRole('button', { name: /Fungi/i }));
  expect(screen.getByRole('button', { name: 'Next page' }).hasAttribute('disabled')).toBe(true);
  await fireEvent.update(screen.getByLabelText('Find a species'), g.name);
  expect(screen.getByText(/No matching species/)).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: /^All/i }));
  expect(screen.getByRole('heading', { name: g.name })).toBeTruthy();
  await fireEvent.click(screen.getByRole('button', { name: 'Close encyclopedia' }));
  expect(view.emitted('close')).toHaveLength(1);
});
it('celebrates a level and displays its next unlock', async () => {
  const { store } = setup();
  const view = render(BioProgress, { props: { id: 'lab' } });
  expect(view.getByText('Bio level 1')).toBeTruthy();
  const b = store.data.biology;
  if (!b) throw Error('Missing save');
  book(b).xp = 25;
  expect(await screen.findByText(/Level 2 · Size unlocked/)).toBeTruthy();
  expect(view.getByText(/Next · Foliage/)).toBeTruthy();
});
it('keeps glow colour locked until level nine and transmits only the edited gradient', async () => {
  const { g } = setup();
  const view = render(PigmentEditor, { props: { genes: g, level: 5, disabled: false } });
  expect(view.getByRole('button', { name: /Leaf/ }).hasAttribute('disabled')).toBe(true);
  await fireEvent.update(view.getByLabelText('Bloom start colour'), '#d1e5ea');
  expect(view.emitted('change')?.[0]).toEqual([
    { flower: expect.objectContaining({ start: '#d1e5ea' }) },
  ]);
  await view.rerender({ level: 8 });
  await fireEvent.click(view.getByRole('button', { name: 'Glow' }));
  await fireEvent.click(view.getByRole('button', { name: 'dots' }));
  expect(view.emitted('change')?.[1]).toEqual([{ glow: { target: 'all', pattern: 'dots' } }]);
  const lit = { ...g, art: { glow: { target: 'all' as const, pattern: 'dots' as const } } };
  await view.rerender({ genes: lit });
  expect(view.getByLabelText('Glow colour').hasAttribute('disabled')).toBe(true);
  await view.rerender({ level: 9 });
  expect(view.getByLabelText('Glow colour').hasAttribute('disabled')).toBe(false);
});
