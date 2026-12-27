import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import { defineComponent, ref } from 'vue';
import QuantityControl from '@/views/gui/QuantityControl.vue';
import IconSelect from '@/views/gui/IconSelect.vue';
beforeEach(() => setActivePinia(createPinia()));
function quantity(initial = 1, max = 240) {
  return render(
    defineComponent({
      components: { QuantityControl },
      setup: () => ({ value: ref(initial), max }),
      template:
        '<form @submit.prevent><QuantityControl v-model="value" label="Quantity" :min="1" :max="max" /><output>{{ value }}</output></form>',
    })
  );
}
it('supports single steps and bulk jumps, clamps at capacity, and never submits the form', async () => {
  const view = quantity();
  const submit = vi.fn();
  view.container.querySelector('form')?.addEventListener('submit', submit);
  await fireEvent.click(view.getByRole('button', { name: 'Increase Quantity by 5' }));
  await fireEvent.click(view.getByRole('button', { name: 'Increase Quantity by 10' }));
  await fireEvent.click(view.getByRole('button', { name: 'Increase Quantity by 100' }));
  expect((view.getByRole('spinbutton') as HTMLInputElement).value).toBe('116');
  await fireEvent.click(view.getByRole('button', { name: 'Increase Quantity by 100' }));
  await fireEvent.click(view.getByRole('button', { name: 'Increase Quantity by 100' }));
  expect((view.getByRole('spinbutton') as HTMLInputElement).value).toBe('240');
  expect(
    view.getByRole('button', { name: 'Increase Quantity by 1' }).hasAttribute('disabled')
  ).toBe(true);
  await fireEvent.click(view.getByRole('button', { name: 'Decrease Quantity by 1' }));
  expect((view.getByRole('spinbutton') as HTMLInputElement).value).toBe('239');
  expect(submit).not.toHaveBeenCalled();
});
it('does not offer bulk shortcuts larger than a small physical capacity and keeps empty input invalid', async () => {
  const view = quantity(1, 4);
  expect(view.queryByRole('button', { name: 'Increase Quantity by 5' })).toBeNull();
  await fireEvent.update(view.getByRole('spinbutton'), '');
  expect((view.getByRole('spinbutton') as HTMLInputElement).value).toBe('');
  await fireEvent.click(view.getByRole('button', { name: 'Increase Quantity by 1' }));
  expect((view.getByRole('spinbutton') as HTMLInputElement).value).toBe('2');
});
function picker() {
  return render(
    defineComponent({
      components: { IconSelect },
      setup: () => ({
        value: ref('iron'),
        options: [
          { value: 'iron', label: 'Iron', item: 'iron', description: '12 in storage' },
          {
            value: 'wire',
            label: 'Wire',
            item: 'wire',
            description: 'Needs level 2',
            disabled: true,
          },
          { value: 'route', label: 'Transport', icon: 'route' },
        ],
      }),
      template:
        '<IconSelect v-model="value" label="Cargo" :options="options" /><output>{{ value }}</output>',
    })
  );
}
it('exposes selected resource artwork and descriptions, skips locked options by keyboard, returns focus and blocks game keys', async () => {
  const view = picker();
  const trigger = view.getByRole('combobox', { name: 'Cargo' });
  expect(trigger.querySelector('[data-item-id="iron"]')).toBeTruthy();
  expect(trigger.textContent).toContain('12 in storage');
  const gameKey = vi.fn();
  window.addEventListener('keydown', gameKey);
  trigger.focus();
  await fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  expect(view.getByRole('listbox', { name: 'Cargo' })).toBeTruthy();
  expect(view.getByRole('option', { name: /Wire/ }).getAttribute('aria-disabled')).toBe('true');
  await fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  await fireEvent.keyDown(trigger, { key: 'Enter' });
  expect(trigger.textContent).toContain('Transport');
  expect(view.queryByRole('listbox')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(gameKey).not.toHaveBeenCalled();
  window.removeEventListener('keydown', gameKey);
});
it('dismisses the teleported menu without changing the order and ignores locked choices', async () => {
  const view = picker();
  const trigger = view.getByRole('combobox');
  await fireEvent.click(trigger);
  await fireEvent.click(view.getByRole('option', { name: /Wire/ }));
  expect(view.getByRole('listbox')).toBeTruthy();
  await fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(trigger.textContent).toContain('Iron');
  expect(view.queryByRole('listbox')).toBeNull();
  await fireEvent.click(trigger);
  await fireEvent.pointerDown(document.body);
  expect(view.queryByRole('listbox')).toBeNull();
});
it('searches large catalogs by name and availability without committing until a choice', async () => {
  const options = Array.from({ length: 20 }, (_, i) => ({
    value: String(i),
    label: `Part ${i}`,
    description: i === 19 ? 'Precision actuator' : 'Standard part',
    icon: 'build',
  }));
  const view = render(IconSelect, { props: { modelValue: '0', label: 'Recipe', options } });
  await fireEvent.click(view.getByRole('combobox'));
  const search = view.getByRole('searchbox', { name: 'Search Recipe' });
  expect(document.activeElement).toBe(search);
  await fireEvent.update(search, 'precision');
  expect(view.getAllByRole('option')).toHaveLength(1);
  await fireEvent.keyDown(search, { key: 'Enter' });
  expect(view.emitted()['update:modelValue']).toEqual([['19']]);
});

it('lets the parent dialog handle Escape and Tab after the picker closes', async () => {
  const view = picker(),
    trigger = view.getByRole('combobox');
  const parent = vi.fn();
  window.addEventListener('keydown', parent);
  await fireEvent.keyDown(trigger, { key: 'Tab' });
  await fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(parent).toHaveBeenCalledTimes(2);
  await fireEvent.click(trigger);
  await fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(parent).toHaveBeenCalledTimes(2);
  window.removeEventListener('keydown', parent);
});
