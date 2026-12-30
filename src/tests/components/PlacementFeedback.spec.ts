import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { render, fireEvent } from '@testing-library/vue';
import { nextTick } from 'vue';
import Crosshair from '@/views/gui/Crosshair.vue';
import GameplayActionDock from '@/views/gui/GameplayActionDock.vue';
import type BuildingPlacementService from '@/services/BuildingPlacementService';
import { EXCAVATION_EARTHWORKS_MESSAGE as reason } from '@/services/PlacementMessages';
import { BuildingPlacementInteractionHandler } from '@/services/interactionHandlers/BuildingPlacementInteractionHandler';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { productionItem } from '@/models/machines/Production';
function renderHud() {
  return render({
    components: { Crosshair, GameplayActionDock },
    template: '<Crosshair /><GameplayActionDock />',
  });
}
function refresh() {
  const handler = new BuildingPlacementInteractionHandler({
    routeConflict: '',
  } as BuildingPlacementService);
  usePlayerStore().publishInteractions(
    handler.getActions().map((action) => ({ ...action, priority: handler.priority }))
  );
}
it('shows the complete walking fitting price and the missing extra pipe material', async () => {
  const b = useBuildingStore(),
    inv = useInventoryStore();
  const position = (x: number) => ({ x, y: 0, z: 0 });
  b.selectedBlueprintId = 'pipe_joint_01';
  b.placementError = null;
  b.canPlan = true;
  b.placedBuildings = [-8, 10].map((x, i) => ({
    id: String(i),
    blueprintId: 'pipe_joint_01',
    position: position(x),
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'test',
  }));
  useColonyStore().aim = { x: 0, z: 0 };
  useProductionStore().data.lines = [
    {
      id: 'run',
      kind: 'pipe',
      from: '0',
      to: '1',
      item: 'water',
      bends: [],
      reserve: 0,
      fast: false,
      paused: false,
      progress: 0,
      sections: 2,
    },
  ];
  inv.items = [
    { ...productionItem('iron', 1), stackId: 'iron', position: { type: 'hotbar', index: 0 } },
  ];
  const handler = new BuildingPlacementInteractionHandler({
    routeConflict: '',
  } as BuildingPlacementService);
  expect(handler.getActions()[0].text).toContain('Need 1 more Iron');
  refresh();
  const view = renderHud();
  expect(view.getByRole('button', { name: 'Need 1 more Iron' })).toBeTruthy();
  inv.items[0].quantity = 2;
  b.canPlace = true;
  expect(handler.getActions()[0].detail).toContain('2 Iron · Connect 1 pipe');
  refresh();
  await nextTick();
  expect(view.getByText('2 Iron · Connect 1 pipe')).toBeTruthy();
  b.placingFromInventoryStackId = 'kit';
  expect(handler.getActions()[0].detail).toContain('1 kit + 1 Iron · Connect 1 pipe');
});
beforeEach(() => {
  setActivePinia(createPinia());
  const b = useBuildingStore();
  b.isPlacing = true;
  b.selectedBlueprintId = 'replicator_01';
  useColonyStore().aim = { x: 5, z: 2 };
  b.placementError = reason;
  b.canPlace = false;
  refresh();
});

it('explains the safety check inside the disabled action without covering the reticle', () => {
  const b = useBuildingStore(),
    view = renderHud();
  const controls = view.getByRole('status', { name: 'Placement controls' });
  const blocked = view.getByRole('button', { name: 'Excavation nearby' }) as HTMLButtonElement;
  expect(blocked.disabled).toBe(true);
  expect(controls.contains(blocked)).toBe(true);
  expect(blocked.textContent).toContain('Move until Build is available');
  expect(view.container.querySelector('.crosshair-container')?.textContent).toBe('+');
  expect(view.queryByText(/foundation modules|Terr-C/)).toBeNull();
  expect(b.placementError).toBe(reason);
  expect(useInventoryStore().items).toEqual([]);
});
it('keeps placement controls on a valid target and restores working prompts immediately after cancellation', async () => {
  const b = useBuildingStore(),
    pack = useInventoryStore();
  pack.items = [
    { ...productionItem('pickaxe', 1), stackId: 'tool', position: { type: 'hotbar', index: 0 } },
  ];
  const view = renderHud();
  b.canPlace = true;
  refresh();
  await nextTick();
  expect(
    view.getByRole('status', { name: 'Placement controls' }).classList.contains('working')
  ).toBe(false);
  expect(view.queryByTestId('placement-reason')).toBeNull();
  expect(b.placementError).toBeNull();
  b.canPlace = false;
  b.placementError = reason;
  refresh();
  await nextTick();
  b.cancelPlacement();
  usePlayerStore().publishInteractions([{ key: 'F', text: 'Mine', priority: 1 }]);
  await nextTick();
  expect(b.placementError).toBeNull();
  expect(view.queryByRole('status', { name: 'Placement controls' })).toBeNull();
  expect(view.container.querySelector('.crosshair-tooltip.working')?.textContent).toContain('Mine');
  expect(pack.items[0].quantity).toBe(1);
});
it('retires the site warning on a ray miss and never replays it on the walking HUD', async () => {
  const b = useBuildingStore(),
    view = renderHud();
  useColonyStore().aim = null;
  refresh();
  await nextTick();
  expect(view.getByRole('button', { name: 'Aim at the ground' })).toBeTruthy();
  expect(b.placementError).toBeNull();
  b.isPlacing = false;
  usePlayerStore().clearInteractions();
  b.placementError = reason;
  await nextTick();
  expect(view.queryByRole('alert')).toBeNull();
  expect(view.queryByTestId('placement-reason')).toBeNull();
});
it('keeps real payment failures accessible without giving unrelated excavation advice', async () => {
  const b = useBuildingStore();
  b.selectedBlueprintId = 'storage_depot_01';
  b.placementError = 'Could not save material payment.';
  refresh();
  const view = renderHud();
  expect(view.queryByText(/Terr-C|excavation/)).toBeNull();
  b.cancelPlacement();
  await nextTick();
  expect(view.getByRole('alert').textContent).toContain('Could not save material payment.');
  await fireEvent.click(view.getByRole('button', { name: 'Dismiss message' }));
  expect(view.queryByRole('alert')).toBeNull();
});

it('keeps a pending refund visible even if the preview target changes', async () => {
  const b = useBuildingStore();
  b.pendingPlacementRefund = [];
  const view = renderHud();
  expect(view.getByRole('alert').textContent).toContain('Material recovery');
  expect(view.queryByRole('button', { name: 'Dismiss message' })).toBeNull();
  b.cancelPlacement();
  await nextTick();
  expect(view.getByRole('alert').textContent).toContain('Material recovery');
  b.pendingPlacementRefund = null;
  await nextTick();
  expect(view.queryByRole('alert')).toBeNull();
});
