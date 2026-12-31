import { ColonyDraft } from '@/services/ColonySession';
import { initial } from '@/models/ColonyState';
import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import { newOreState, type OreDeposit } from '@/models/terrain/UndergroundOre';
import ExcavatorWorkPanel from '@/views/gui/ExcavatorWorkPanel.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
vi.mock('@/models/terrain/OreCoordinates', async (original) => ({
  ...(await original<typeof import('@/models/terrain/OreCoordinates')>()),
  oreToEngine: (deposit: OreDeposit) => (deposit.frame === 'north' ? null : deposit.center),
}));
beforeEach(() => {
  setActivePinia(createPinia());
  useBuildingStore().placedBuildings = [
    {
      id: 'work-c',
      blueprintId: 'excavator_01',
      position: { x: 10, y: 0, z: 20 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'work-ui',
    },
  ];
  useMachineStore().openMachine('work-c', 'excavator_01');
  const production = useProductionStore();
  production.ready = true;
  production.data.units['work-c'] = {
    stock: { regolith: 2 },
    batches: 0,
    progress: 0,
    condition: 100,
  };
});
it('preserves an unsaved heading across simulation snapshots and submits degree-based work orders', async () => {
  const production = useProductionStore();
  const save = vi.spyOn(production, 'configureExcavation').mockResolvedValue(true);
  const view = render(ExcavatorWorkPanel);
  await fireEvent.click(view.getByRole('combobox', { name: 'Excavation pattern' }));
  await fireEvent.click(view.getByRole('option', { name: /Tunnel/ }));
  await fireEvent.update(view.getByLabelText('Heading (degrees)'), '91');
  await fireEvent.update(view.getByRole('slider'), '37');
  production.data = JSON.parse(JSON.stringify(production.data));
  await nextTick();
  expect((view.getByLabelText('Heading (degrees)') as HTMLInputElement).value).toBe('91');
  expect(view.getByRole('slider').getAttribute('aria-valuetext')).toBe('37 degrees downward');
  await fireEvent.submit(
    view.getByTestId('save-excavator-work-order').closest('form') as HTMLFormElement
  );
  expect(save).toHaveBeenCalledWith('work-c', { mode: 'tunnel', yaw: 91, pitch: 37 });
  expect(view.getByRole('status').textContent).toContain('work order saved');
  expect(production.data.units['work-c'].stock).toEqual({ regolith: 2 });
});
it('restores saved orders and blocks writes while machine stock is loading', async () => {
  const production = useProductionStore();
  production.data.units['work-c'].excavationPlan = { mode: 'tunnel', yaw: 270, pitch: 40 };
  production.ready = false;
  const save = vi.spyOn(production, 'configureExcavation').mockResolvedValue(false);
  const view = render(ExcavatorWorkPanel);
  expect((view.getByLabelText('Heading (degrees)') as HTMLInputElement).value).toBe('270');
  expect((view.getByTestId('save-excavator-work-order') as HTMLButtonElement).disabled).toBe(true);
  await fireEvent.submit(
    view.getByTestId('save-excavator-work-order').closest('form') as HTMLFormElement
  );
  expect(save).not.toHaveBeenCalled();
  production.ready = true;
  await nextTick();
  await fireEvent.submit(
    view.getByTestId('save-excavator-work-order').closest('form') as HTMLFormElement
  );
  expect(view.getByRole('status').textContent).toContain('could not be saved');
});

it('offers explicit bounded angle jumps without applying an unsaved work order', async () => {
  const production = useProductionStore(),
    save = vi.spyOn(production, 'configureExcavation').mockResolvedValue(true);
  const view = render(ExcavatorWorkPanel);
  await fireEvent.click(view.getByRole('combobox', { name: 'Excavation pattern' }));
  await fireEvent.click(view.getByRole('option', { name: /Tunnel/ }));
  await fireEvent.click(view.getByRole('button', { name: 'Increase Heading (degrees) by 90' }));
  expect((view.getByLabelText('Heading (degrees)') as HTMLInputElement).value).toBe('90');
  await fireEvent.update(view.getByLabelText('Heading (degrees)'), '350');
  await fireEvent.click(view.getByRole('button', { name: 'Increase Heading (degrees) by 45' }));
  expect((view.getByLabelText('Heading (degrees)') as HTMLInputElement).value).toBe('359');
  expect(save).not.toHaveBeenCalled();
  expect(production.data.units['work-c'].excavationPlan).toBeUndefined();
  expect(
    view
      .getByRole('combobox', { name: 'Collection target' })
      .querySelector('img')
      ?.getAttribute('data-item-id')
  ).toBe('regolith');
});

it('groups surveyed stock by resource, excludes unusable veins and keeps the confirmed target through a failed switch', async () => {
  const p = useProductionStore();
  p.data.ore = newOreState();
  const deposits = p.data.ore.deposits;
  function put(id: string, x: number, spent: number, extra: Partial<OreDeposit> = {}) {
    deposits[id] = {
      id,
      center: { x, y: -8, z: 20 },
      capacity: 48,
      spent,
      radius: 3.7,
      surfaceY: 0,
      itemId: 'iron_ore',
      ...extra,
    };
  }
  put('old', 17, 48);
  put('first', 18, 46);
  put('second', 22, 39);
  put('deep', 23, 0, { center: { x: 23, y: -28, z: 20 } });
  put('far', 36, 0);
  put('near', 11, 0);
  put('away', 20, 0, { frame: 'north' });
  put('silica', 21, 44, { itemId: 'silica_ore' });
  const u = p.data.units['work-c'];
  u.oreDepositId = 'first';
  u.progress = 2;
  let finish!: (ok: boolean) => void;
  const assign = vi.spyOn(p, 'assignOre').mockReturnValueOnce(
    new Promise<boolean>((resolve) => {
      finish = resolve;
    })
  );

  const view = render(ExcavatorWorkPanel);
  const picker = view.getByRole('combobox', { name: 'Collection target' });
  await fireEvent.click(picker);
  expect(view.getAllByRole('option')).toHaveLength(3);
  expect(view.getByRole('option', { name: /Iron Ore/ }).textContent).toContain(
    '11 left · 2 veins in range'
  );
  expect(view.getByRole('option', { name: /Silica Ore/ }).textContent).toContain('Restarts cycle');
  expect(view.getByRole('option', { name: /Iron Ore/ }).textContent).not.toContain(
    'Restarts cycle'
  );
  await fireEvent.keyDown(picker, { key: 'ArrowDown' });
  await fireEvent.keyDown(picker, { key: 'Escape' });
  expect(picker.getAttribute('aria-expanded')).toBe('false');
  expect(assign).not.toHaveBeenCalled();
  await fireEvent.click(picker);
  await fireEvent.click(view.getByRole('option', { name: /Silica Ore/ }));
  expect(assign).toHaveBeenCalledWith('work-c', 'silica_ore');
  expect(view.getByText('Switching target…').getAttribute('role')).toBe('status');
  expect(document.activeElement).toBe(picker);
  await fireEvent.click(picker);
  expect(picker.getAttribute('aria-expanded')).toBe('false');
  deposits.first.spent = 48;
  u.oreDepositId = 'second';
  await nextTick();
  finish(false);
  await view.findByRole('alert');
  expect(picker.textContent).toContain('Iron Ore');
  expect(view.getByRole('alert').textContent).toContain('Choose again');
  expect(u.stock).toEqual({ regolith: 2 });
  await fireEvent.click(picker);
  expect(view.getByRole('option', { name: /Iron Ore/ }).textContent).toContain(
    '9 left · 1 vein in range'
  );
  await fireEvent.click(view.getByRole('option', { name: /Iron Ore/ }));
  expect(assign).toHaveBeenCalledTimes(1);
  expect(view.getByTestId('excavator-ore-summary').textContent).toContain('12.0 m away');
  deposits.second.spent = 48;
  await nextTick();
  await fireEvent.click(picker);
  expect(view.getByRole('option', { name: /Iron Ore/ }).getAttribute('aria-disabled')).toBe('true');
  expect(picker.textContent).toContain('No veins in reach');
});

it('repairs a stranded order once even when the reachable vein supplies the same ore', async () => {
  const p = useProductionStore();
  const unit = p.data.units['work-c'];
  unit.oreDepositId = 'far';
  p.data.ore = newOreState();
  for (const [id, x] of [
    ['far', 36],
    ['first', 18],
  ] as const) {
    p.data.ore.deposits[id] = {
      id,
      center: { x, y: -8, z: 20 },
      capacity: 48,
      spent: 0,
      radius: 3.7,
      surfaceY: 0,
      itemId: 'iron_ore',
    };
  }
  const write = vi.spyOn(p, 'transact').mockImplementation(async (operation) => {
    operation({
      production: p.data,
      items: [],
      colony: new ColonyDraft(initial()),
      polarSpent: {},
    });
    return true;
  });
  const view = render(ExcavatorWorkPanel);
  const picker = view.getByRole('combobox', { name: 'Collection target' });
  expect(picker.textContent).toContain('Saved vein unavailable');
  expect(view.getByTestId('excavator-target-hint').textContent).toContain('Iron Ore vein in range');
  expect(view.queryByText('Mark vein surface')).toBeNull();
  const chooseIron = async () => {
    await fireEvent.click(picker);
    await fireEvent.click(view.getByRole('option', { name: /Iron Ore/ }));
  };
  await chooseIron();
  await waitFor(() => expect(picker.hasAttribute('aria-busy')).toBe(false));
  expect(unit.oreDepositId).toBe('first');
  expect(unit.stock).toEqual({ regolith: 2 });
  expect(view.getByTestId('excavator-ore-summary').textContent).toContain('8.0 m away');
  unit.progress = 2;
  await chooseIron();
  expect(write).toHaveBeenCalledTimes(1);
  expect(unit.progress).toBe(2);
});

it('explains who owns collection, hides unavailable edits, and restores them after unloading', async () => {
  const p = useProductionStore();
  const u = p.data.units['work-c'];
  p.data.units.bench = {
    stock: {},
    progress: 0,
    batches: 0,
    goal: { recipeId: 'craft_wire', batches: 3, remaining: 3, routes: [] },
  };
  u.goalDrill = { owner: 'bench' };
  useColonyStore().data.names.bench = 'Terr-B-001';
  const view = render(ExcavatorWorkPanel);
  const picker = view.getByRole('combobox', { name: 'Collection target' }) as HTMLButtonElement;
  expect(picker.disabled).toBe(true);
  expect(view.getByTestId('excavator-target-hint').textContent).toContain('Supplying Terr-B-001');
  expect(view.queryByTestId('save-excavator-work-order')).toBeNull();
  delete p.data.units.bench.goal;
  u.drill = { phase: 'return', travel: 1 };
  await nextTick();
  expect(picker.disabled).toBe(true);
  expect(view.getByTestId('excavator-target-hint').textContent).toContain('returns to the station');
  delete u.goalDrill;
  u.drill = { phase: 'return', travel: 1, item: 'iron_ore' };
  await nextTick();
  expect(picker.disabled).toBe(true);
  expect(view.getByTestId('excavator-target-hint').textContent).toContain('after unloading');
  delete u.drill;
  await nextTick();
  expect(picker.disabled).toBe(false);
  expect(view.getByTestId('save-excavator-work-order')).toBeTruthy();
});
