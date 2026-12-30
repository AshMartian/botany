import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/vue';
import { defineComponent, ref } from 'vue';
import IconSelect from '@/views/gui/IconSelect.vue';
import { beltCargoOptions } from '@/views/gui/BeltCargo';
import { autoRequested } from '@/models/machines/MachineAutomation';
import { AutomationCapability, AutomationRegistry } from '@/models/machines/AutomationSDK';
import type { ProductionSite, ProductionUnit } from '@/models/machines/Production';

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
  it('prioritizes currently requested outputs and explains when demand is satisfied', () => {
    const requested = beltCargoOptions('refinery_01', 'replicator_01', undefined, (item) =>
      item === 'silicon' ? 2 : 0
    );
    expect(requested[1]).toMatchObject({
      value: 'silicon',
      description: 'Source output · requested',
    });
    expect(requested[0].label).toBe('Auto · compatible cargo');
    const waiting = beltCargoOptions('refinery_01', 'replicator_01', undefined, () => 0);
    expect(waiting[0].label).toBe('Auto · waiting for demand');
    expect(waiting.find((option) => option.value === 'silicon')).toMatchObject({
      disabled: false,
      description: 'Source output · waiting for demand',
    });
    expect(waiting.find((option) => option.value === 'silica_ore')?.disabled).toBe(false);
    const blocked = beltCargoOptions(
      'refinery_01',
      'replicator_01',
      undefined,
      (item) => (item === 'silicon' ? 2 : 0),
      'Source unavailable'
    );
    expect(blocked[0].label).toBe('Auto · waiting');
    expect(blocked.find((option) => option.value === 'silicon')?.description).toBe(
      'Source output · waiting'
    );
  });
  it('reflects a real wafer order, stock received, and an idle destination', () => {
    const site: ProductionSite = {
      id: 'replicator',
      blueprintId: 'replicator_01',
      position: { x: 0, y: 0, z: 0 },
    };
    const unit: ProductionUnit = { stock: {}, batches: 0, progress: 0 };
    const options = () =>
      beltCargoOptions('refinery_01', site.blueprintId, undefined, (item) =>
        autoRequested(site, unit, item)
      );
    expect(options()[0].label).toBe('Auto · waiting for demand');
    unit.recipeId = 'craft_silicon_wafer';
    unit.batches = 1;
    expect(options()[1]).toMatchObject({
      value: 'silicon',
      description: 'Source output · requested',
    });
    unit.stock.silicon = 2;
    expect(options()[0].label).toBe('Auto · waiting for demand');
  });
  it('uses registered capability classes for unfamiliar structures', () => {
    class TestMachine extends AutomationCapability {
      outputs() {
        return ['iron', 'silicon'];
      }
      accepts(item: string) {
        return item === 'silicon';
      }
      requested(_site: ProductionSite, _unit: ProductionUnit | undefined, item: string) {
        return item === 'silicon' ? 1 : 0;
      }
      exportable() {
        return 0;
      }
    }
    const sourceId = 'test_cargo_source';
    const targetId = 'test_cargo_target';
    AutomationRegistry.register(sourceId, new TestMachine());
    AutomationRegistry.register(targetId, new TestMachine());
    try {
      const target: ProductionSite = {
        id: 'target',
        blueprintId: targetId,
        position: { x: 0, y: 0, z: 0 },
      };
      const options = beltCargoOptions(sourceId, targetId, undefined, (item) =>
        autoRequested(target, undefined, item)
      );
      expect(options[1]).toMatchObject({
        value: 'silicon',
        description: 'Source output · requested',
      });
      expect(options.find((option) => option.value === 'iron')?.description).toContain(
        'Manual only'
      );
    } finally {
      AutomationRegistry.unregister(sourceId);
      AutomationRegistry.unregister(targetId);
    }
  });
});
