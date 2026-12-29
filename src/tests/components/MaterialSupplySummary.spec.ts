import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent } from '@testing-library/vue';
import { nextTick } from 'vue';
import MaterialSupplySummary from '@/views/gui/MaterialSupplySummary.vue';
import { useMaterialStore } from '@/stores/materialStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { productionItem } from '@/models/machines/Production';
beforeEach(() => {
  setActivePinia(createPinia());
});
it('shows pack, eligible storage and missing quantities without crediting other buffers or cargo', async () => {
  const m = useMaterialStore(),
    b = useBuildingStore(),
    p = useProductionStore(),
    pack = useInventoryStore();
  const site = {
    id: 'included',
    blueprintId: 'storage_depot_01',
    position: { x: 20, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'ui',
  };
  b.placedBuildings = [site];
  vi.spyOn(m, 'sources').mockImplementation(() => (m.useStorage ? [site] : []));
  p.data.units.included = { stock: { iron: 4 }, batches: 0, progress: 0 };
  p.data.units.remote = { stock: { iron: 999 }, batches: 0, progress: 0 };
  p.data.units.truck = {
    stock: {},
    batches: 0,
    progress: 0,
    destinationId: 'included',
    cargo: { itemId: 'iron', quantity: 4, remaining: 0 },
  };
  pack.items = [
    { ...productionItem('iron', 1), stackId: 'pack', position: { type: 'inventory', index: 0 } },
  ];
  const before = JSON.stringify(p.data);
  const view = render(MaterialSupplySummary, { props: { cost: { Iron: 7 } } });
  expect(view.getByRole('table', { name: 'Construction supply · 300 m' })).toBeTruthy();
  const cells = view.getByRole('rowheader', { name: 'Iron' }).parentElement?.textContent;
  expect(cells?.replace(/\s/g, '')).toBe('Iron1472');
  expect(view.getByText('Eligible Storage Zones (1)')).toBeTruthy();
  await fireEvent.click(view.getByRole('button', { name: 'Supply information' }));
  expect(view.getByRole('tooltip').textContent).toContain('Cargo in transit is unavailable');
  await fireEvent.keyDown(window, { key: 'Escape' });
  expect(JSON.stringify(p.data)).toBe(before);
  m.useStorage = false;
  await nextTick();
  expect(
    view.getByRole('rowheader', { name: 'Iron' }).parentElement?.textContent?.replace(/\s/g, '')
  ).toBe('Iron1076');
  expect(view.getByText(/Pack only/)).toBeTruthy();
  expect(JSON.stringify(p.data)).toBe(before);
  await view.rerender({ cost: { Iron: 7 }, compact: true });
  expect(view.queryByRole('table')).toBeNull();
  expect(
    view
      .getByRole('progressbar', { name: 'Iron construction funding' })
      .getAttribute('aria-valuenow')
  ).toBe('1');
  expect(view.getByText('Missing 6 Iron')).toBeTruthy();
  expect(view.queryByText(/allocated/)).toBeNull();
  expect(view.queryByText(/Uses storage/)).toBeNull();
  const toggle = view.getByRole('button', {
    name: /^Materials/,
  });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  await fireEvent.click(toggle);
  expect(view.getByRole('table', { name: 'Available stock' })).toBeTruthy();
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(view.getByText('Pack · 1 allocated')).toBeTruthy();
  expect(view.getByText('Storage · 0 allocated')).toBeTruthy();
  await fireEvent.click(toggle);
  m.useStorage = true;
  await nextTick();
  expect(view.getByText(/Uses storage/)).toBeTruthy();
  expect(view.getByText('Missing 2 Iron')).toBeTruthy();
  expect(view.queryByText(/allocated/)).toBeNull();
  expect(JSON.stringify(p.data)).toBe(before);
});

it('leaves kit previews clear until there is a real fill or component cost', async () => {
  const view = render(MaterialSupplySummary, { props: { compact: true, cost: {} } });
  expect(view.queryByTestId('material-supply-summary')).toBeNull();
  await view.rerender({ compact: true, cost: { Regolith: 3 } });
  expect(view.getByText('Missing 3 Regolith')).toBeTruthy();
  expect(view.queryByText(/0 zones/)).toBeNull();
  await view.rerender({ compact: true, cost: {} });
  expect(view.queryByTestId('material-supply-summary')).toBeNull();
});
