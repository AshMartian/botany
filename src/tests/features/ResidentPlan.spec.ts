import { seedSites } from '@/tests/persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { productionItem } from '@/models/machines/Production';
import { FreeCamera, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { openDB } from 'idb';
import { afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { presetPlan } from '@/models/building/FloorPlan';
import ResidentPlan from '@/views/gui/ResidentPlan.vue';
import BuildingSpawnService from '@/services/BuildingSpawnService';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function setup(tower: boolean) {
  setActivePinia(createPinia());
  const buildings = useBuildingStore();
  const site = {
    id: 'resident',
    blueprintId: tower ? 'residential_tower_01' : 'habitat_dome_01',
    floorPlan: tower ? presetPlan() : undefined,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    anchorVersion: 2 as const,
    placedByPlayerId: 'self',
  };
  buildings.placedBuildings = [site];
  const surface = document.createElement('div');
  const view = {
    viewportWidth: 680,
    screenPoint: (v: { x: number; z: number }) => ({ x: 340 + v.x * 32, y: 290 + v.z * 32 }),
  };
  const ui = render(ResidentPlan, {
    props: { site: buildings.placedBuildings[0], revision: 1, surface, view },
  });
  function hit(index: number) {
    const circle = surface.querySelector('[data-spatial-hit="' + index + '"]');
    if (!circle) throw Error('No world target ' + index);
    return fireEvent.click(circle);
  }
  return { ui, hit, site, surface };
}
it('swaps, undoes and resets dome bays from the live points and panel', async () => {
  const { ui, hit, surface } = setup(false);
  const colony = useColonyStore();
  await hit(0);
  await fireEvent.click(ui.getByText('Workstation'));
  await waitFor(() => expect(colony.data.layouts.resident).toBe('1023'));
  expect(surface.querySelector('[data-room="1"]')?.textContent).toContain('Hydroponics');
  await fireEvent.click(await ui.findByText('Undo'));
  await waitFor(() => expect(colony.data.layouts.resident).toBe('0123'));
  await ui.findByText('Swap undone');
  await hit(1);
  await hit(2);
  await waitFor(() => expect(colony.data.layouts.resident).toBe('0213'));
  await ui.findByText('Rooms saved');
  await fireEvent.click(ui.getByText('Reset'));
  await waitFor(() => expect(colony.data.layouts.resident).toBe('0123'));
});
it('persists a refit on just the selected deck and restores it on Undo', async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  vi.stubGlobal('scene', scene);
  scene.activeCamera = new FreeCamera('drone', new Vector3(0, 30, 0), scene);
  const { ui, hit, site } = setup(true);
  const db = await openDB('game-buildings', 2, {
    upgrade(db) {
      db.createObjectStore('placed-structures', { keyPath: 'id' });
    },
  });
  try {
    // The ordinary structure saver canonicalizes fields in a different order
    // to the preset. That alone must not look like a concurrent edit.
    const inventory = useInventoryStore();
    await inventory.initializeInventory('resident-ResidentPlan');
    for (const item of ['iron', 'water', 'regolith', 'wire', 'silicon_wafer'])
      await inventory.addItem('resident-ResidentPlan', productionItem(item, 15));
    await seedSites([site]);
    await BuildingSpawnService.spawnSingleBuilding(scene, useBuildingStore(), site);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(scene.getMeshByName('resident-cutaway')).toBeTruthy();
    await fireEvent.click(ui.getByText('Floor 2'));
    await hit(7);
    await fireEvent.click(ui.getByText('Garden'));
    await waitFor(() => expect(ui.getByRole('status').textContent).toBe('Room saved'));
    const garden = scene.meshes.find(
      (m) => m.name === 'room-tint' && m.position.x === 0 && m.position.z === -4
    );
    expect(garden?.material?.name).toBe('room-G');
    const saved = await db.get('placed-structures', site.id);
    expect(saved.floorPlan.floors[0]).toBe(presetPlan().floors[0]);
    expect(saved.floorPlan.floors[1][7]).toBe('G');
    await fireEvent.click(ui.getByText('Undo'));
    await waitFor(() => expect(ui.getByRole('status').textContent).toBe('Refit undone'));
    expect(garden?.isDisposed()).toBe(true);
    expect((await db.get('placed-structures', site.id)).floorPlan).toEqual(presetPlan());
    await db.put('placed-structures', saved);
    await fireEvent.click(ui.getByText('Lounge'));
    await waitFor(() =>
      expect(ui.getByRole('status').textContent).toMatch(/saved plan has changed/)
    );
    expect((await db.get('placed-structures', site.id)).floorPlan).toEqual(saved.floorPlan);
  } finally {
    ui.unmount();
    BuildingSpawnService.despawnSingleBuilding(scene, site.id);
    scene.dispose();
    engine.dispose();
    db.close();
  }
});
