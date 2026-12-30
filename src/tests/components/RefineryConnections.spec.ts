import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { render } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import BuildingConnectionsPanel from '@/views/gui/BuildingConnectionsPanel.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { unitFor } from '@/models/machines/Production';
import type { SiteLine } from '@/models/building/SitePlan';
const site = (id: string, blueprintId: string, x: number) => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'test',
});
const tank = site('tank', 'water_tank_01', 0),
  refinery = site('refinery', 'refinery_01', 6);
const feed: SiteLine = {
  id: 'feed',
  kind: 'pipe',
  item: 'water',
  from: 'tank',
  to: 'refinery',
  bends: [],
  reserve: 0,
  paused: false,
  fast: false,
  sections: 1,
  progress: 0,
};
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  useBuildingStore().placedBuildings = [tank, refinery];
});
it('explains how to connect and automatically supply an empty refinery', () => {
  const view = render(BuildingConnectionsPanel, { props: { site: refinery } });
  expect(view.getByTestId('refinery-water-supply').textContent).toContain(
    'Connect a Water Extractor, Water Tank or water junction'
  );
  expect(view.getByTestId('refinery-water-supply').textContent).toContain('draw 1 L automatically');
});
it('reports the connected pipe and buffered water, including a paused inlet', async () => {
  const production = useProductionStore();
  production.data.lines = [{ ...feed, status: 'Fed 1 L' }];
  unitFor(production.data, refinery.id).stock.water = 1;
  const view = render(BuildingConnectionsPanel, { props: { site: refinery } });
  expect(view.getByTestId('refinery-water-supply').textContent).toContain('1 L buffered');
  production.data.lines[0].paused = true;
  await view.rerender({ site: refinery });
  expect(view.getByTestId('refinery-water-supply').textContent).toContain(
    'From Water Tank · Paused'
  );
  expect(view.getByTestId('refinery-water-supply').textContent).toContain(
    'Aim at this pipe in the world to resume it.'
  );
});
it('describes a tank as passive storage when no grid power is present', () => {
  useProductionStore().data.lines = [{ ...feed }];
  useColonyStore().data.stored.tank = 12;
  const view = render(BuildingConnectionsPanel, { props: { site: tank } });
  expect(view.getByTestId('irrigation').textContent).toContain('12.00 L stored · 1 pipe connected');
  expect(view.getByTestId('irrigation').textContent).not.toContain('No power');
});
it('labels an unpowered pipe junction as passive rather than broken', () => {
  const junction = site('junction', 'pipe_joint_01', 3);
  useBuildingStore().placedBuildings = [tank, junction, refinery];
  useProductionStore().data.lines = [{ ...feed, from: junction.id }];
  const view = render(BuildingConnectionsPanel, { props: { site: junction } });
  expect(view.getByTestId('irrigation').textContent).toContain(
    'Passive junction · 1 pipe connected'
  );
  expect(view.getByTestId('irrigation').textContent).not.toContain('No power');
});
