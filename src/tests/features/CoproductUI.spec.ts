import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent, cleanup } from '@testing-library/vue';
import { nextTick } from 'vue';
import ProductionFlow from '@/views/gui/ProductionFlow.vue';
import RecipeRoutes from '@/views/gui/RecipeRoutes.vue';
import FactoryBays from '@/views/gui/FactoryBays.vue';
import WorldStation from '@/views/gui/WorldStation.vue';
import ProductionPanel from '@/views/gui/ProductionPanel.vue';
import AtmosphericPanel from '@/views/gui/AtmosphericPanel.vue';
import { recordEmission } from '@/models/machines/EmissionLedger';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { emptyBays } from '@/models/machines/FactoryBays';
import { unitFor } from '@/models/machines/Production';
function required<T extends Element>(element: T | null): T {
  if (!element) throw Error('Required UI control missing');
  return element;
}
const recipeId = 'electrolyze_iron_oxide';
const site = {
  id: 'coproduct-ui',
  blueprintId: 'industrial_factory_01',
  factoryLayout: 1 as const,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'ui',
};
beforeEach(() => {
  setActivePinia(createPinia());
  useProductionStore().ready = true;
  useBuildingStore().placedBuildings = [site];
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('shows every committed co-product and exact per-batch quantity in the flow and routing rows', async () => {
  const p = useProductionStore(),
    u = unitFor(p.data, site.id);
  u.stock = { iron: 3, oxygen: 4, slag: 5 };
  u.batches = 2;
  u.recipeId = recipeId;
  const flow = render(ProductionFlow, { props: { recipeId, unit: u, running: false } });
  expect(
    [...flow.container.querySelectorAll('[data-output]')].map((el) =>
      el.getAttribute('data-output')
    )
  ).toEqual(['iron', 'oxygen', 'slag']);
  expect(flow.container.querySelector('[data-output="oxygen"]')).toHaveTextContent('× 1');
  expect(flow.container.querySelector('[data-output="oxygen"] strong')).toHaveTextContent('4');
  const routes = render(RecipeRoutes, { props: { recipeId, stock: u.stock } });
  for (const item of ['iron', 'oxygen', 'slag'])
    await fireEvent.click(
      required(routes.container.querySelector(`[data-resource="${item}"] button`))
    );
  expect(routes.emitted().route).toEqual([
    ['iron', false],
    ['oxygen', false],
    ['slag', false],
  ]);
});
it('keeps unrouted co-products collectable when only the primary item has a dedicated bay belt', async () => {
  const p = useProductionStore(),
    u = unitFor(p.data, site.id);
  u.stock = { iron: 3, oxygen: 4, slag: 5 };
  u.bays = emptyBays();
  u.bays[0] = { kind: 'mill', recipeId, batches: 2, progress: 6, status: 'Output belt full' };
  u.bays[1] = { kind: 'press', recipeId: 'craft_wire', batches: 1, progress: 0 };
  u.belts = [{ from: 0, to: 1, item: 'iron' }];
  const transfer = vi.spyOn(p, 'transfer').mockResolvedValue(true);
  const view = render(FactoryBays, { props: { siteId: site.id } });
  expect(view.queryByTestId('factory-send-iron')).toBeNull();
  expect(view.queryByTestId('factory-collect-iron')).toBeNull();
  expect(view.getByTestId('factory-collect-oxygen')).toBeVisible();
  expect(view.getByTestId('factory-collect-slag')).toBeVisible();
  await fireEvent.click(view.getByTestId('factory-send-oxygen'));
  await fireEvent.click(view.getByTestId('factory-send-slag'));
  expect(view.emitted().route).toEqual([
    ['oxygen', false],
    ['slag', false],
  ]);
  await fireEvent.click(view.getByTestId('factory-collect-oxygen'));
  expect(transfer).toHaveBeenCalledWith(site.id, 'oxygen', 4, 'withdraw');
  expect(view.container.querySelector('[data-output="oxygen"]')).not.toHaveTextContent('bay 2');
  expect(view.container.querySelector('[data-output="iron"]')).toHaveTextContent('bay 2');
});
it('includes all three products in multiplied draft order totals without changing live stock', async () => {
  const p = useProductionStore(),
    u = unitFor(p.data, site.id);
  u.bays = emptyBays();
  u.bays[0] = { kind: 'mill', recipeId, batches: 0, progress: 0 };
  u.stock = { oxygen: 7 };
  const view = render(FactoryBays, { props: { siteId: site.id } });
  await fireEvent.update(view.getByTestId('factory-batches'), '2');
  expect(view.getByTestId('factory-process-power')).toHaveTextContent('24 kW while processing · wired factory required');
  const text = view.getByTestId('factory-order-summary').textContent;
  expect(text).toContain('2 Iron');
  expect(text).toContain('2 Oxygen');
  expect(text).toMatch(/2 [Ss]lag/);
  expect(u.stock).toEqual({ oxygen: 7 });
});
it('hides factory-only profiles from both normal Terr-B automatic pickers', async () => {
  const b = { ...site, blueprintId: 'replicator_01', factoryLayout: undefined };
  useBuildingStore().placedBuildings = [b];
  useMachineStore().openMachine(b.id, b.blueprintId);
  const view = render(WorldStation, { props: { site: b } });
  await fireEvent.click(view.getByRole('combobox', { name: 'Automatic recipe' }));
  expect(view.queryByRole('option', { name: /oxide electrolysis/i })).toBeNull();
  cleanup();
  const consoleView = render(ProductionPanel);
  await fireEvent.click(consoleView.getByRole('combobox', { name: 'Automatic recipe' }));
  expect(consoleView.queryByRole('option', { name: /oxide electrolysis/i })).toBeNull();
});
it('shows durable species-specific local/global budgets independently of current stock and dismantled units', async () => {
  const p = useProductionStore(),
    plant = { ...site, blueprintId: 'moxie_01' };
  recordEmission(p.data, plant, { co2Captured: 4, coVented: 4 });
  recordEmission(p.data, { ...plant, id: 'removed-plant' }, { co2Captured: 6, coVented: 2 });
  const u = unitFor(p.data, plant.id);
  u.stock = { oxygen: 90 };
  const view = render(AtmosphericPanel, {
    props: { id: plant.id, blueprintId: plant.blueprintId },
  });
  const budget = view.getByTestId('atmospheric-budget');
  await fireEvent.click(required(budget.querySelector('summary')));
  const rows = () => [...budget.querySelectorAll('dd')].map((el) => el.textContent);
  expect(rows()).toEqual(['4', '4', '10', '6']);
  u.stock.oxygen = 0;
  delete p.data.units['removed-plant'];
  p.data = JSON.parse(JSON.stringify(p.data));
  await nextTick();
  expect(rows()).toEqual(['4', '4', '10', '6']);
  expect(view.getByTestId('temperature-effect')).toHaveTextContent(
    'Temperature effect: not modelled.'
  );
  expect(budget).toHaveTextContent('not tonnes or atmospheric concentration');
});

it('reflects the saved repeating recipe in both Replicator order views without carrying it to another recipe', async () => {
  const b = { ...site, blueprintId: 'replicator_01', factoryLayout: undefined };
  useBuildingStore().placedBuildings = [b];
  const p = useProductionStore(), u = unitFor(p.data, b.id);
  u.recipeId = 'craft_wire';
  u.repeatRecipe = 'craft_wire';
  const machines = useMachineStore();
  machines.openMachine(b.id, b.blueprintId);
  for (const component of [WorldStation, ProductionPanel]) {
    localStorage.clear();
    const view = render(component, component === WorldStation ? { props: { site: b } } : {});
    expect(view.getByRole('checkbox', { name: 'Repeat while supplied' })).toBeChecked();
    await fireEvent.click(view.getByRole('combobox', { name: 'Automatic recipe' }));
    await fireEvent.click(view.getByRole('option', { name: /Mix Concrete/i }));
    expect(view.getByRole('checkbox', { name: 'Repeat while supplied' })).not.toBeChecked();
    view.unmount();
  }
});

it('retains the legacy continuous indicator for an industrial factory', () => {
  const b = { ...site, factoryLayout: undefined };
  useBuildingStore().placedBuildings = [b];
  const u = unitFor(useProductionStore().data, b.id);
  u.recipeId = 'craft_wire';
  u.continuous = true;
  const view = render(WorldStation, { props: { site: b } });
  expect(view.getByRole('checkbox', { name: 'Repeat while supplied' })).toBeChecked();
});
