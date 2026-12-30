import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/vue';
import { defineComponent, ref } from 'vue';
import IconSelect from '@/views/gui/IconSelect.vue';
import { beltCargoOptions } from '@/views/gui/BeltCargo';

describe('conveyor cargo suggestions', () => {
  it('offers refinery silicon to a replicator in Auto and manual mode', async () => {
    const Fixture = defineComponent({
      components: { IconSelect },
      setup() {
        const destination = ref('replicator_01');
        const cargo = ref('__auto__');
        return { destination, cargo, beltCargoOptions };
      },
      template: `<div><button @click="destination = 'refinery_01'">Change destination</button>
        <IconSelect v-model="cargo" label="Cargo" :options="beltCargoOptions('refinery_01', destination, cargo === '__auto__' ? undefined : cargo)" />
      </div>`,
    });
    const view = render(Fixture);
    const control = view.getByLabelText('Cargo');
    expect(control.textContent).toContain('Auto');
    await fireEvent.click(control);
    const silicon = screen.getByRole('option', { name: /^Silicon (Source output|Not accepted)/i });
    expect(silicon.getAttribute('aria-disabled')).toBeNull();
    expect(screen.getByRole('option', { name: /Silica Ore/i }).textContent).toContain(
      'Other stock · manual only'
    );
    await fireEvent.click(silicon);
    expect(control.textContent).toContain('Silicon');
    await fireEvent.click(view.getByText('Change destination'));
    expect(control.textContent).toContain('Silicon');
    await fireEvent.click(control);
    const incompatible = screen.getByRole('option', {
      name: /^Silicon (Source output|Not accepted)/i,
    });
    expect(incompatible.getAttribute('aria-disabled')).toBe('true');
    expect(incompatible.textContent).toContain('Not accepted by destination');
    await fireEvent.click(screen.getByRole('option', { name: /Auto/i }));
    expect(control.textContent).toContain('Auto');
    view.unmount();
  });

  it('offers storage stock compatible with a dedicated destination and retains an old selection', () => {
    const options = beltCargoOptions('storage_depot_01', 'refinery_01', 'silicon');
    expect(options.find((item) => item.value === 'silica_ore')?.disabled).toBe(false);
    expect(options.find((item) => item.value === 'silicon')).toMatchObject({
      disabled: true,
      description: 'Not accepted by destination',
    });
    expect(
      beltCargoOptions('excavator_01', 'replicator_01', 'silicon').find(
        (item) => item.value === 'silicon'
      )
    ).toMatchObject({
      disabled: false,
      description: 'Other stock · manual only',
    });
    expect(
      beltCargoOptions('refinery_01', 'refinery_01').find((item) => item.value === 'silica_ore')
    ).toMatchObject({
      disabled: false,
      description: 'Other stock · manual only',
    });
  });
});
