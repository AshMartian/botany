import { expect, it } from 'vitest';
import { cargoNarration } from '@/models/machines/CargoPresentation';

it.each([
  'Road changed or terrain unloaded · waiting to replan',
  'Paused · standby or no power',
  'Turning toward delivery',
  'Braking before turn',
  'Charging at Terr-H',
  'Loading at dock',
  'Cargo held · delivery buffer full',
])('preserves committed feedback instead of inferring driving: %s', (status) => {
  expect(cargoNarration({ status, service: { phase: 'to-pad' } })).toBe(status);
});
it('distinguishes a charging dock from the return trip only when authoritative feedback is absent', () => {
  expect(cargoNarration({ service: { phase: 'charging' } })).toBe(
    'Cargo held · charging at Terr-H'
  );
  expect(cargoNarration({ status: ' ', service: { phase: 'to-pad' } })).toBe(
    'Cargo held · returning to Terr-H'
  );
  expect(cargoNarration({})).toBe('Cargo held · transport order retained');
});

it('keeps the actual cargo subline consistent with committed blocked, turning and docked charging feedback', async () => {
  await import('@/stores/terrainStore');
  const { createPinia, setActivePinia } = await import('pinia');
  const { render } = await import('@testing-library/vue');
  const { nextTick } = await import('vue');
  setActivePinia(createPinia());
  const p = (await import('@/stores/productionStore')).useProductionStore();
  const b = (await import('@/stores/buildingStore')).useBuildingStore();
  const m = (await import('@/stores/machineStore')).useMachineStore();
  b.placedBuildings = [
    {
      id: 'rover',
      blueprintId: 'hauler_01',
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'test',
    },
  ];
  p.ready = true;
  p.data.units.rover = {
    stock: {},
    progress: 0,
    batches: 0,
    cargo: { itemId: 'iron_ore', quantity: 4, remaining: 0 },
    service: { padId: 'pad', phase: 'charging' },
  };
  m.openMachine('rover', 'hauler_01');
  const view = render((await import('@/views/gui/ProductionPanel.vue')).default);
  for (const status of [
    'Cargo held · delivery buffer full',
    'Turning toward delivery',
    'Braking before turn',
    'Charging at Terr-H',
  ]) {
    p.data.units.rover.status = status;
    await nextTick();
    const text = view.getByTestId('rover-cargo-status').textContent;
    expect(text).toContain('4 Iron Ore');
    expect(text).toContain(status);
    expect(text).not.toContain('Driving to delivery dock');
    expect(text).not.toContain('charging trip');
  }
});
