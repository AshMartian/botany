import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import BuildingConnectionsPanel from '@/views/gui/BuildingConnectionsPanel.vue';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import { useInventoryStore } from '@/stores/inventoryStore';
const site: PlacedBuildingData = {
  id: 'connections-test',
  blueprintId: 'replicator_01',
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'test',
};
beforeEach(() => {
  setActivePinia(createPinia());
  useBuildingStore().placedBuildings = [site];
});
afterEach(cleanup);
it('groups gas commands without changing stock or lines by browsing', async () => {
  const plan = useSitePlanStore(),
    inventory = useInventoryStore();
  const before = JSON.stringify({ lines: plan.lines, items: inventory.items });
  const view = render(BuildingConnectionsPanel, { props: { site } });
  for (const name of ['Power in', 'Conveyor in', 'Conveyor out'])
    expect(view.getByRole('button', { name })).toBeVisible();
  const summary = view.getByText('Gas pipes'),
    details = summary.closest('details')!;
  expect(details.open).toBe(false);
  expect(view.getByRole('button', { name: 'Oxygen pipe out' }).closest('details')).toBe(details);
  await fireEvent.click(summary);
  expect(details.open).toBe(true);
  expect(view.emitted().connect).toBeUndefined();
  await fireEvent.click(view.getByRole('button', { name: 'Oxygen pipe out' }));
  expect(view.emitted().connect).toEqual([['pipe', true, 'oxygen']]);
  await fireEvent.click(summary);
  await fireEvent.click(summary);
  expect(view.emitted().connect).toHaveLength(1);
  expect(JSON.stringify({ lines: plan.lines, items: inventory.items })).toBe(before);
});
it('keeps a specialist machine’s two gas inputs direct', () => {
  const view = render(BuildingConnectionsPanel, {
    props: { site: { ...site, blueprintId: 'methane_generator_01' } },
  });
  expect(view.queryByText('Gas pipes')).toBeNull();
  expect(view.getByRole('button', { name: 'Methane pipe in' })).toBeVisible();
  expect(view.getByRole('button', { name: 'Oxygen pipe in' })).toBeVisible();
});
