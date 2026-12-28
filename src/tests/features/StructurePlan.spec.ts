import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { unitFor } from '@/models/machines/Production';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { structureFeatures, supportsStructurePlan, pipeMedia } from '@/views/gui/structureFeatures';
import StructurePlan from '@/views/gui/StructurePlan.vue';
import type { ConstructionView } from '@/services/ConstructionView';

const siteFor = (blueprintId: string) => ({
  id: 'station',
  blueprintId,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'test',
});
beforeEach(() => {
  setActivePinia(createPinia());
  useProductionStore().ready = true;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
async function mount(blueprintId: string) {
  const site = siteFor(blueprintId);
  useBuildingStore().placedBuildings.push(site);
  const surface = document.createElement('div');
  const view = {
    viewportWidth: 700,
    screenPoint: ({ x, z }: { x: number; z: number }) => ({ x: 350 + 10 * x, y: 300 + 10 * z }),
  } as unknown as ConstructionView;
  const ui = render(StructurePlan, { props: { site, surface, view, revision: 1 } });
  await nextTick();
  return {
    ui,
    select: (id: string) => {
      const marker = surface.querySelector('[data-spatial-point="' + id + '"]');
      if (!marker) throw new Error(blueprintId + ' missing 3D control for ' + id);
      return fireEvent.click(marker);
    },
  };
}
it('covers catalog stations with distinct local handles, leaving dedicated floor editors in charge', () => {
  const catalog = BuildRegistry.getAllBlueprints();
  expect(catalog.length).toBeGreaterThanOrEqual(25);
  for (const bp of catalog) {
    const site = siteFor(bp.id);
    const points = structureFeatures(site);
    expect(points.length > 0, bp.id).toBe(!['terrain_pad_01', 'habitat_dome_01'].includes(bp.id));
    expect(new Set(points.map((p) => p.id)).size).toBe(points.length);
    expect(new Set(points.map((p) => p.x + ',' + p.z)).size).toBe(points.length);
  }
  expect(supportsStructurePlan({ ...siteFor('industrial_factory_01'), factoryLayout: 1 })).toBe(
    false
  );
  expect(pipeMedia('storage_depot_01')).toEqual(['oxygen', 'hydrogen', 'methane']);
  expect(pipeMedia('hydroponics_01')).toEqual(['water']);
  expect(pipeMedia('wind_turbine_01')).toEqual([]);
});
it('browses a replicator without issuing an order and takes stock only on request', async () => {
  const p = useProductionStore();
  const orders = vi.spyOn(p, 'configureProcessor').mockResolvedValue(true);
  const move = vi.spyOn(p, 'transfer').mockResolvedValue(true);
  unitFor(p.data, 'station').stock.iron = 3;
  const { ui, select } = await mount('replicator_01');
  expect(ui.getByLabelText('Automatic recipe')).toBeTruthy();
  await fireEvent.update(ui.getByRole('spinbutton', { name: 'Batches' }), '4');
  await select('cargo');
  expect(ui.getByTestId('structure-plan').dataset.feature).toBe('cargo');
  expect(ui.getAllByTestId('building-inspector')).toHaveLength(1);
  expect(ui.getByRole('tab', { name: 'Inventory' }).getAttribute('aria-selected')).toBe('true');
  expect((ui.getByRole('spinbutton', { name: 'Quantity' }) as HTMLInputElement).value).toBe('1');
  await fireEvent.click(ui.getByTestId('stock-here-iron'));
  expect(orders).not.toHaveBeenCalled();
  expect(move).not.toHaveBeenCalled();
  await fireEvent.click(ui.getByRole('button', { name: 'Take to pack' }));
  expect(move).toHaveBeenCalledWith('station', 'iron', 1, 'withdraw');
  await select('recipe');
  expect((ui.getByRole('spinbutton', { name: 'Batches' }) as HTMLInputElement).value).toBe('4');
});
it('uses the drone target for maintenance without switching the open machine', async () => {
  const p = useProductionStore();
  useMachineStore().openMachine('elsewhere', 'replicator_01');
  const repair = vi.spyOn(p, 'repair').mockResolvedValue(true);
  unitFor(p.data, 'station').condition = 80;
  const { ui, select } = await mount('excavator_01');
  expect(ui.getByTestId('save-excavator-resource-target')).toBeTruthy();
  await select('service');
  expect(repair).not.toHaveBeenCalled();
  await fireEvent.click(ui.getByText(/Repair \+25/));
  expect(repair).toHaveBeenCalledWith('station');
  expect(useMachineStore().activeBuildingId).toBe('elsewhere');
});
it('offers a gas-only storage outlet and routes the chosen medium', async () => {
  const { ui, select } = await mount('storage_depot_01');
  await select('pipe');
  await fireEvent.click(ui.getByText('Add outlet'));
  expect(ui.emitted().connect).toEqual([['pipe', true, 'oxygen']]);
});

it.each(
  BuildRegistry.getAllBlueprints()
    .filter((bp) => supportsStructurePlan(siteFor(bp.id)))
    .map((bp) => bp.id)
)('opens every projected %s setting without changing stock or orders', async (blueprintId) => {
  const production = useProductionStore();
  const before = JSON.stringify(production.data);
  const { ui, select } = await mount(blueprintId);
  for (const point of structureFeatures(siteFor(blueprintId))) {
    await select(point.id);
    const section = ui.getByTestId('structure-plan');
    expect(section.dataset.feature).toBe(point.id);
    expect(section.querySelector('button'), point.id).toBeTruthy();
  }
  expect(JSON.stringify(production.data)).toBe(before);
  expect(useMachineStore().activeBuildingId).toBeFalsy();
});

it('keeps a single-fluid junction on its connected medium and offers the actual line to edit', async () => {
  const line = {
    id: 'feed',
    kind: 'pipe' as const,
    from: 'source',
    to: 'station',
    bends: [],
    item: 'methane',
    reserve: 0,
    fast: false,
    sections: 1,
    progress: 0,
    paused: false,
  };
  useProductionStore().data.lines = [line];
  useBuildingStore().placedBuildings.push({
    ...siteFor('storage_depot_01'),
    id: 'source',
    position: { x: -6, y: 0, z: 0 },
  });
  const { ui } = await mount('pipe_joint_01');
  expect(ui.queryByLabelText('Pipe fluid')).toBeNull();
  await fireEvent.click(ui.getByText('Add outlet'));
  expect(ui.emitted().connect).toEqual([['pipe', true, 'methane']]);
  await fireEvent.click(ui.getByText(/Methane · From Storage/));
  expect(ui.emitted().edit).toEqual([[line]]);
});
