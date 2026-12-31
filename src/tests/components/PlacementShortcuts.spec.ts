import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import Controller from '@/models/playerSelf/Controller';
import { productionItem } from '@/models/machines/Production';
import { crosshairService } from '@/services/CrosshairService';
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { useSurveyToolStore } from '@/stores/surveyToolStore';
import FieldSurvey from '@/views/gui/FieldSurvey.vue';
import TouchDock from '@/views/gui/topbar/TouchDock.vue';

beforeEach(() => {
  setActivePinia(createPinia());
  vi.stubGlobal('scene', undefined);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    }
  );
  const b = useBuildingStore();
  b.isPlacing = true;
  b.selectedBlueprintId = 'replicator_01';
  useColonyStore().aim = { x: 2, z: 5 };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('routes R to the preview even when carrying a scanner and advertises the actual drone handoff', async () => {
  const inv = useInventoryStore(),
    survey = useSurveyToolStore();
  inv.items = [
    { ...productionItem('scanner', 1), stackId: 'scanner', position: { type: 'hotbar', index: 0 } },
  ];
  const cycle = vi.spyOn(survey, 'cycle');
  const equip = vi.spyOn(survey, 'equipScanner').mockResolvedValue(undefined);
  const press = vi.spyOn(crosshairService, 'pressKey').mockImplementation(() => undefined);
  const controls = new Controller();
  try {
    const view = render(FieldSurvey);
    expect(inv.loadout.hand?.id).toBe('scanner');
    const readout = view.getByTestId('field-survey');
    expect(readout.textContent).not.toMatch(/Operations|Scan mode|Build|Manage/);
    expect(readout.textContent).toContain('B Drone view');
    await fireEvent.keyDown(document.body, { code: 'KeyR' });
    await fireEvent.keyDown(document.body, { code: 'KeyV' });
    expect(press).toHaveBeenCalledWith('R');
    expect(cycle).not.toHaveBeenCalled();
    expect(equip).not.toHaveBeenCalled();
    await fireEvent.keyDown(document.body, { code: 'KeyB' });
    expect(useBuildingStore().worldBuild?.blueprintId).toBe('replicator_01');
    expect(useBuildingStore().worldAim).toEqual({ x: 2, z: 5 });
  } finally {
    controls.cleanup();
  }
});

it('labels the touch handoff and disables it during payment', async () => {
  useAppStore().isMobile = true;
  const b = useBuildingStore(),
    view = render(TouchDock);
  const drone = view.getByRole('button', { name: 'Switch to drone view' });
  expect(drone.textContent).toContain('Drone');
  await fireEvent.click(view.getByRole('button', { name: 'Open navigation' }));
  expect(view.queryByRole('button', { name: 'Equip scanner' })).toBeNull();
  expect(view.queryByRole('button', { name: 'Open Terr-A workshop' })).toBeNull();
  b.isPlacementPending = true;
  await nextTick();
  expect(drone.hasAttribute('disabled')).toBe(true);
  b.isPlacementPending = false;
  await nextTick();
  await fireEvent.click(drone);
  expect(b.worldBuild?.blueprintId).toBe('replicator_01');
  expect(b.worldAim).toEqual({ x: 2, z: 5 });
  expect(useAppStore().touchNavigationOpen).toBe(false);
  b.exitWorldBuild();
  await nextTick();
  await fireEvent.click(view.getByRole('button', { name: 'Open navigation' }));
  expect(view.getByRole('button', { name: 'Open construction' })).toBeTruthy();
  expect(view.getByRole('button', { name: 'Equip scanner' })).toBeTruthy();
  expect(view.getByRole('button', { name: 'Open Terr-A workshop' })).toBeTruthy();
});


it('shows a quarry alert on ordinary ground and opens the affected rig', async () => {
  const buildings = useBuildingStore();
  buildings.isPlacing = false;
  buildings.placedBuildings = [{ id: 'rig', blueprintId: 'excavator_01', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, placedByPlayerId: 'test' }];
  useProductionStore().data.quarries = { orders: [{ sourceId: 'rig', hold: true }] } as any;
  const view = render(FieldSurvey);
  const alert = view.getByTestId('quarry-alert');
  expect(alert.textContent).toContain('Check replacement plan');
  await fireEvent.click(alert);
  expect(useMachineStore().activeBuildingId).toBe('rig');
});
