import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { render } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import { newProduction, unitFor } from '@/models/machines/Production';
import type { Worksite } from '@/models/machines/Worksite';
import { worksiteDelivery } from '@/models/machines/WorksiteDelivery';
import WorksiteMaterials from '@/views/gui/WorksiteMaterials.vue';

it('shows only outstanding resources and distinguishes the pack from optional depot supply', async () => {
  setActivePinia(createPinia());
  const state = newProduction();
  const position = { x: 0, y: 0, z: 0 };
  const site: Worksite = {
    building: {
      id: 'site_solar',
      blueprintId: 'solar_array_01',
      placedByPlayerId: 'player',
      position,
      globalPosition: position,
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    },
    fill: 0,
    required: { solar_cell: 2, wire: 2, iron: 1 },
    delivered: { solar_cell: 1 },
  };
  const pack = [
    { id: 'iron', quantity: 3 },
    { id: 'wire', quantity: 1 },
  ];
  const depot = { id: 'depot', blueprintId: 'storage_depot_01', position };
  unitFor(state, 'depot').stock.wire = 4;
  const rows = worksiteDelivery(site, state, pack);
  expect(rows).toEqual([
    { item: 'solar_cell', need: 1, pack: 0, depot: 0, send: 0 },
    { item: 'wire', need: 2, pack: 1, depot: 0, send: 1 },
    { item: 'iron', need: 1, pack: 3, depot: 0, send: 1 },
  ]);
  const view = render(WorksiteMaterials, { props: { rows } });
  expect(view.queryByText('Depot')).toBeNull();
  expect(view.container.querySelectorAll('img')).toHaveLength(3);
  const wire = view.container.querySelector('[data-material="wire"] .send');
  expect(wire?.textContent).toBe('1');
  site.delivered.iron = 1;
  await view.rerender({ rows: worksiteDelivery(site, state, pack, [depot]) });
  expect(view.getByText('Depot')).toBeTruthy();
  expect(view.container.querySelector('[data-material="iron"]')).toBeNull();
  expect(wire?.textContent).toBe('2');
  Object.assign(unitFor(state, 'truck'), {
    destinationId: site.building.id,
    cargo: { itemId: 'wire', quantity: 2 },
  });
  await view.rerender({ rows: worksiteDelivery(site, state, pack, [depot]) });
  expect(view.container.querySelector('[data-material="wire"]')).toBeNull();
  expect(view.container.querySelectorAll('img')).toHaveLength(1);
  site.delivered.solar_cell = 2;
  await view.rerender({ rows: worksiteDelivery(site, state, pack) });
  expect(view.queryByRole('table')).toBeNull();
});
