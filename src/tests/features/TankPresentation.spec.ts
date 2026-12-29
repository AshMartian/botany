import '@/stores/terrainStore';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene, TransformNode } from '@babylonjs/core';
import { tankPresentation } from '@/models/machines/TankPresentation';
import { createTankDisplay, startTankPresentation } from '@/services/TankPresentationService';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
const site = {
  id: 'tank',
  blueprintId: 'water_tank_01',
  position: { x: 0, y: 40, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  anchorVersion: 2 as const,
  placedByPlayerId: 'tank-test',
};
let engine: NullEngine, scene: Scene;
beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(200);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
});
it('uses shared 96L capacity, fractional available water and reserved refill headroom without double credit', () => {
  const ledger = {
    id: 'tank',
    stored: { tank: 7.5 },
    credits: {
      pending: { id: 'pending', tankId: 'tank', litres: 3, status: 'pending' as const },
      received: { id: 'received', tankId: 'tank', litres: 4, status: 'pending' as const },
      other: { id: 'other', tankId: 'other-tank', litres: 2, status: 'pending' as const },
    },
    receipts: { received: true },
  };
  const before = JSON.stringify(ledger),
    snapshot = tankPresentation(ledger);
  expect(snapshot).toEqual({
    availableLitres: 7.5,
    reservedLitres: 3,
    freeLitres: 85.5,
    capacityLitres: 96,
    overflowLitres: 0,
    fill: 7.5 / 96,
  });
  expect(JSON.stringify(ledger)).toBe(before);
  expect(tankPresentation(JSON.parse(before))).toEqual(snapshot);
});
it('renders empty/half/full levels from the bottom on both faces, preserving overflow amounts', () => {
  const parent = new TransformNode('placed_tank_root', scene);
  const display = createTankDisplay(parent);
  expect(display.root.getChildMeshes()).toHaveLength(4);
  for (const litres of [0, 48, 96, 102]) {
    const snapshot = tankPresentation({ id: 'tank', stored: { tank: litres } });
    display.update(snapshot);
    expect(display.root.metadata).toMatchObject({
      availableLitres: litres,
      capacityLitres: 96,
      unit: 'litres',
      presentationOnly: true,
    });
    for (const bar of display.root.getChildMeshes().filter((m) => m.metadata?.tankGauge)) {
      expect(bar.isEnabled()).toBe(litres > 0);
      expect(bar.isPickable).toBe(false);
      expect(bar.scaling.y).toBeCloseTo(Math.max(0.0001, Math.min(1, litres / 96)));
      if (litres) {
        bar.computeWorldMatrix(true);
        expect(bar.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(0.63);
        expect(bar.getBoundingInfo().boundingBox.maximumWorld.y).toBeLessThanOrEqual(2.131);
      }
    }
  }
  expect(display.root.metadata.overflowLitres).toBe(6);
});
it('updates on saved-water changes and rebase without touching stock, receipts, outbox or credits', () => {
  const buildings = useBuildingStore(),
    colony = useColonyStore(),
    production = useProductionStore();
  buildings.placedBuildings.push(site);
  const parent = new TransformNode('placed_tank_root', scene);
  colony.data.stored.tank = 12;
  colony.data.waterOutbox.held = { tankId: 'tank', litres: 4 };
  production.data.waterCredits = {
    pending: { id: 'pending', tankId: 'tank', litres: 2, status: 'pending' },
  };
  const authoritative = () => JSON.stringify({ colony: colony.data, production: production.data });
  const before = authoritative();
  startTankPresentation(scene);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  const display = scene.getTransformNodeByName('placed_tank_root_tank_display');
  if (!display) throw new Error('Tank gauge was not attached');
  expect(display.metadata).toMatchObject({
    availableLitres: 12,
    reservedLitres: 2,
    freeLitres: 82,
  });
  expect(authoritative()).toBe(before);
  colony.data.stored = JSON.parse('{"tank":7.5}');
  parent.position.set(100, 40, -20);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  display.computeWorldMatrix(true);
  expect(display.metadata.availableLitres).toBe(7.5);
  expect(display.getAbsolutePosition().asArray()).toEqual([100, 40, -20]);
  buildings.placedBuildings = [];
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(display.isDisposed()).toBe(true);
});
it('uses the identical available/reserved ledger in the utility console', async () => {
  const { render } = await import('@testing-library/vue');
  const UtilityPanel = (await import('@/views/gui/UtilityPanel.vue')).default;
  useBuildingStore().placedBuildings.push(site);
  useMachineStore().activeBuildingId = site.id;
  const colony = useColonyStore(),
    production = useProductionStore();
  colony.data.stored.tank = 7.5;
  production.data.waterCredits = {
    pending: { id: 'pending', tankId: 'tank', litres: 3, status: 'pending' },
  };
  const view = render(UtilityPanel);
  expect(view.getByTestId('utility-panel').textContent).toContain('Available · 7.50 / 96 L');
  expect(view.getByTestId('utility-panel').textContent).toContain('85.50 L free for refill');
  expect(view.getByTestId('utility-panel').textContent).toContain('3.00 L reserved');
  const gauge = view.getByRole('progressbar', { name: 'Available tank water' });
  expect(gauge.getAttribute('value')).toBe('7.5');
  expect(gauge.getAttribute('max')).toBe('96');
});
