import { beforeEach, expect, it, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/vue';
import { newProduction } from '@/models/machines/Production';
const fixture = vi.hoisted(() => ({ production: null as any, placement: null as any }));
vi.mock('@/stores/productionStore', () => ({ useProductionStore: () => fixture.production }));
vi.mock('@/stores/buildingStore', () => ({ useBuildingStore: () => ({ placedBuildings: [] }) }));
vi.mock('@/services/BuildingPlacementService', () => ({
  quoteSiteEarthworks: async () =>
    fixture.placement
      ? { fill: 4, maxFill: 4, additional: 2, issue: '' }
      : {
          fill: 0,
          maxFill: 0,
          additional: 0,
          issue: 'Enter the site mission before replanning earthworks.',
        },
  replanSiteEarthworks: async (id: string, fill: number) => fixture.placement.replanSite(id, fill),
}));
vi.mock('@/stores/sitePlanStore', () => ({ useSitePlanStore: () => ({ lines: [] }) }));
vi.mock('@/stores/inventoryStore', () => ({ useInventoryStore: () => ({ items: [] }) }));
vi.mock('@/stores/materialStore', () => ({
  useMaterialStore: () => ({ canFund: () => false, sources: () => [], count: () => 0 }),
}));
import SupplyTracker from '@/views/gui/SupplyTracker.vue';
import ConstructionQueue from '@/views/gui/ConstructionQueue.vue';
const order = {
  building: { id: 'site_queue', blueprintId: 'replicator_01' },
  fill: 2,
  required: { regolith: 5 },
  delivered: { regolith: 5 },
} as any;
beforeEach(() => {
  fixture.production = {
    data: newProduction(),
    siteMessages: { site_queue: 'Ground changed · replan site' },
    prioritize: vi.fn(),
  };
  fixture.placement = null;
});
function open() {
  return render(ConstructionQueue, {
    props: { orders: [order], name: () => 'Terr-B', active: '' },
  });
}
it('offers recovery for the changed-ground blocker and handles a missing active service without touching the ledger', async () => {
  const view = open(),
    before = JSON.stringify(fixture.production.data);
  await fireEvent.click(view.getByRole('button', { name: 'Requote earthworks for Terr-B' }));
  expect(view.getByRole('alert').textContent).toContain('Enter the site mission');
  expect(JSON.stringify(fixture.production.data)).toBe(before);
});
it('routes explicit recovery to the current placement service by stable worksite id', async () => {
  fixture.placement = { replanSite: vi.fn().mockResolvedValue('') };
  const view = open();
  await fireEvent.click(view.getByRole('button', { name: 'Requote earthworks for Terr-B' }));
  expect(fixture.placement.replanSite).not.toHaveBeenCalled();
  expect(view.getByRole('status').textContent).toContain('Fill reservation: 4 Regolith');
  expect(view.getByRole('status').textContent).toContain('Additional requirement: 2 Regolith');
  await fireEvent.click(view.getByRole('button', { name: 'Request 2 additional Regolith' }));
  expect(fixture.placement.replanSite).toHaveBeenCalledWith('site_queue', 4);
  expect(view.queryByRole('alert')).toBeNull();
});

it('shows requote directly in the selected worksite tracker independently of the collapsed construction queue', async () => {
  const report = {
    rover: false,
    stores: [],
    routes: [],
    steps: [],
    gather: {},
    issues: [],
    planned: [],
    collect: [],
    area: [],
    jobs: [],
  } as any;
  const view = render(SupplyTracker, {
    props: { title: 'Terr-B', work: order, cost: {}, report, siteName: () => 'Terr-B' },
    global: { stubs: { WorksiteMaterials: true } },
  });
  expect(view.getByTestId('worksite-replan')).toBeTruthy();
  expect(view.getByRole('button', { name: 'Requote earthworks for Terr-B' })).toBeTruthy();
});
