import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { requestMachineSection } from '@/views/gui/hubNavigation';
import { nextTick } from 'vue';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { COMPOSTER, LAB, MAT, newBiosphere } from '@/models/biology/Biosphere';
import { productionItem, unitFor } from '@/models/machines/Production';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { planInventoryAddition, useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { livingObjectives } from '@/stores/livingObjectives';
import BuildingInspector from '@/views/gui/BuildingInspector.vue';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { pointTo, pointToObjective } from '@/views/gui/guideTarget';

const site = (blueprintId: string, id = blueprintId) => ({
  id,
  blueprintId,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'test',
});
function carry(item: string) {
  const pack = useInventoryStore();
  pack.items = planInventoryAddition(pack.items, productionItem(item), pack.maxInventorySize).items;
}
const task = (id: string) => livingObjectives().find((row) => row.id === id);

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  useProductionStore().ready = true;
});
afterEach(() => {
  pointTo([]);
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('guides a lost culture through reclaiming soil, then returns to the lab', () => {
  const b = useBuildingStore(),
    p = useProductionStore().data;
  b.placedBuildings = [site(LAB), site('solar_array_01')];
  p.biology = { ...newBiosphere(), research: 18 };
  const step = () => task('take-mycelium_culture');
  expect(step()?.blueprintId).toBe(COMPOSTER);
  b.placedBuildings.push(site(COMPOSTER));
  useColonyStore().data.disabled[COMPOSTER] = true;
  expect(step()).toMatchObject({ inspectId: COMPOSTER, cue: 'enable' });
  delete useColonyStore().data.disabled[COMPOSTER];
  carry('regolith');
  expect(step()?.cue).toBe('regolith');
  const stock = unitFor(p, COMPOSTER).stock;
  stock.regolith = 1;
  expect(step()?.detail).toMatch(/waste/);
  stock.soil = 1;
  expect(step()?.cue).toBe('soil');
  carry('soil');
  expect(step()).toMatchObject({ inspectId: LAB, cue: 'mycelium_culture' });
});

it('only suggests bottling a whole litre above the combined enabled drinking reserve', () => {
  const c = useColonyStore().data;
  c.settlers = 1;
  useBuildingStore().placedBuildings = [
    site(MAT),
    site('water_tank_01', 'a'),
    site('water_tank_01', 'b'),
  ];
  c.stored = { a: 2.9, b: 1 };
  c.disabled.b = true;
  expect(task('soil-quality')?.blueprintId).toBe(COMPOSTER);
  delete c.disabled.b;
  expect(task('soil-quality')).toMatchObject({ inspectId: 'a', cue: 'bottle' });
  carry('water');
  expect(task('soil-quality')).toMatchObject({ inspectId: MAT, cue: 'feed-water' });
});

it.each([
  ['processing', 'refinery_01', 'operate', 'Silicon'],
  ['logistics', 'hauler_01', 'operate', 'Set route'],
  ['storage', 'storage_depot_01', 'inventory', 'Regolith'],
  ['food', 'hydroponics_01', 'connections', 'Water inlet'],
  ['biology', 'moss_seeder_01', 'connections', 'Water inlet'],
  ['enable', LAB, 'manage', 'Resume building'],
] as const)('points %s at a live inspector control', (id, blueprint, tab, label) => {
  vi.useFakeTimers();
  const building = site(blueprint);
  useBuildingStore().placedBuildings = [building];
  if (id === 'enable') useColonyStore().data.disabled[building.id] = true;
  carry('regolith');
  useBuildingInspectorStore().session(building.id).tab = tab;
  const view = render(BuildingInspector, { props: { site: building } });
  const button = view.getByRole(
    ['Automatic recipe', 'Water inlet'].includes(label) ? 'combobox' : 'button',
    { name: label === 'Silicon' ? label : new RegExp(label) }
  );
  // jsdom has no layout engine. The real requested button is visible in this tab.
  vi.spyOn(button, 'getClientRects').mockReturnValue({ length: 1 } as DOMRectList);
  pointToObjective({
    id,
    blueprintId: blueprint,
    orderRecipe: id === 'processing' ? 'refine_silica_ore' : undefined,
    title: id,
    detail: '',
    inspectId: building.id,
    complete: false,
  });
  vi.advanceTimersByTime(121);
  expect(document.querySelector('.quest-focus')).toBe(button);
});

it('opens Orders on a quest link without replacing a player draft or changing a running order', async () => {
  const building = site('replicator_01');
  useBuildingStore().placedBuildings = [building];
  const live = unitFor(useProductionStore().data, building.id);
  Object.assign(live, { recipeId: 'craft_wire', batches: 8, progress: 6 });
  const state = useBuildingInspectorStore().session(building.id);
  state.operation = 'craft';
  Object.assign(state.order, { initialized: true, recipe: 'craft_silicon_wafer', batches: 4 });
  requestMachineSection(building.id, 'production-panel', 'craft_maintenance_kit');
  const view = render(BuildingInspector, { props: { site: building } });
  await nextTick();
  expect(state.operation).toBe('orders');
  expect(state.order).toMatchObject({ recipe: 'craft_silicon_wafer', batches: 4 });
  await fireEvent.click(
    view.getByRole('button', { name: 'Draft 1 × Manufacture Maintenance Kit' })
  );
  expect(state.order).toMatchObject({ recipe: 'craft_maintenance_kit', batches: 1 });
  expect(live).toMatchObject({ recipeId: 'craft_wire', batches: 8, progress: 6 });
});

function guideWaferOrder(operation: 'craft' | 'orders') {
  vi.useFakeTimers();
  const building = site('replicator_01');
  useBuildingStore().placedBuildings = [building];
  const state = useBuildingInspectorStore().session(building.id);
  state.operation = operation;
  Object.assign(state.order, { initialized: true, recipe: 'craft_wire', batches: 1 });
  const data = useProductionStore().data;
  unitFor(data, building.id).stock.silicon = 2;
  const unit = data.units[building.id];
  const view = render(BuildingInspector, { props: { site: building } });
  // Model the actual v-show panels in jsdom, which has no layout engine.
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (
    this: HTMLElement
  ) {
    return { length: this.closest('[style*="display: none"]') ? 0 : 1 } as DOMRectList;
  });
  pointToObjective({
    id: 'wafer',
    title: 'Wafer',
    detail: '',
    complete: false,
    inspectId: building.id,
    orderRecipe: 'craft_silicon_wafer',
  });
  function hint() {
    vi.advanceTimersByTime(121);
    return document.querySelector('.quest-focus');
  }
  return { view, state, unit, hint };
}

it('follows the task and recipe pickers through cancellation and points only at the batch action', async () => {
  const { view, hint, unit } = guideWaferOrder('craft');
  const task = view.getByRole('combobox', { name: 'Building task' });
  expect(hint()).toBe(task);
  await fireEvent.click(task);
  expect(hint()).toBe(view.getByRole('option', { name: 'Orders' }));
  await fireEvent.keyDown(task, { key: 'Escape' });
  expect(hint()).toBe(task);
  await fireEvent.click(task);
  await fireEvent.click(view.getByRole('option', { name: 'Orders' }));
  const recipe = view.getByRole('combobox', { name: 'Automatic recipe' });
  expect(hint()).toBe(recipe);
  await fireEvent.click(recipe);
  const wafer = view.getByRole('option', { name: /Craft Silicon Wafer/ });
  expect(hint()).toBe(wafer);
  await fireEvent.click(wafer);
  expect(hint()).toBe(view.getByRole('button', { name: 'Queue 1 batch' }));
  const taskPicker = view.getByRole('combobox', { name: 'Building task' });
  await fireEvent.click(taskPicker);
  expect(hint()).toBe(view.getByRole('option', { name: 'Orders' }));
  await fireEvent.keyDown(taskPicker, { key: 'Escape' });
  expect(hint()).toBe(view.getByTestId('queue-order'));
  expect(unit.goal).toBeUndefined();
  expect(unit.batches).toBe(0);
});

it('points to Other orders during a goal and leaves a running batch and matching draft alone', async () => {
  const { view, unit, hint, state } = guideWaferOrder('orders');
  state.order.recipe = 'craft_silicon_wafer';
  unit.goal = { recipeId: 'craft_wire', remaining: 1, batches: 1, routes: [] };
  Object.assign(unit, { recipeId: 'craft_wire', batches: 1, progress: 5 });
  await nextTick();
  const other = view.getByRole('button', { name: 'Other orders' });
  expect(hint()).toBe(other);
  await fireEvent.click(other);
  expect(view.getByRole('button', { name: 'Add to queue' })).toBeTruthy();
  expect(hint()).toBeNull();
  expect(unit.goal.remaining).toBe(1);
  expect(unit.progress).toBe(5);
});
