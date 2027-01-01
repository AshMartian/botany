import '@/stores/terrainStore';
import { nextTick } from 'vue';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { cleanup, render } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import { Tool } from '@/models/inventory/Tool';
import { newOreState } from '@/models/terrain/UndergroundOre';
import { useDroneLayersStore } from '@/stores/droneLayersStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import ConstructionIce from '@/views/gui/ConstructionIce.vue';
import { newSurveyEquipment } from '@/models/terrain/SurveyEquipment';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { engineToOre } from '@/models/terrain/OreCoordinates';
import WaterSurveyOverlay from '@/views/gui/WaterSurveyOverlay.vue';
import { FreeCamera, Vector3, NullEngine, Scene, VertexBuffer } from '@babylonjs/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { surveyLayer, surveySurfaceKey } from '@/services/SurveyOverlay';
import type { SurveyReading } from '@/models/terrain/SurveyReadings';

const water: SurveyReading = {
  id: '0,0',
  x: 0,
  z: 0,
  radius: 6,
  item: 'water',
  left: 12,
  strength: 0.25,
};
const vein: SurveyReading = { ...water, id: 'vein', radius: 3.5, item: 'iron_ore' };
let scene: Scene, engine: NullEngine;
const ground = {
  uniqueId: 1,
  position: { x: 0, y: 0, z: 0 },
  metadata: { terrainNormalRevision: 0 },
};
let ready = true;
const sample = vi.fn(() =>
  ready ? { y: ground.metadata.terrainNormalRevision, chunkId: '0_0' } : null
);
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  ready = true;
  ground.metadata.terrainNormalRevision = 0;
  sample.mockClear();
  vi.stubGlobal('terrainManager', {
    loadedChunks: new Map([['0_0', { getMesh: () => ground, isFullyReady: () => ready }]]),
    sampleHeightAtEngine: sample,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  scene.dispose();
  engine.dispose();
  vi.unstubAllGlobals();
});

it.each([water, vein])(
  'keeps $item draped across camera changes, updates reserves without resampling',
  (reading) => {
    const layer = surveyLayer(scene, reading.item === 'water');
    const mesh = scene.meshes[0];
    const upload = vi.spyOn(mesh, 'setVerticesData');
    const change = vi.spyOn(mesh, 'updateVerticesData');
    const second = { ...reading, x: 12, id: 'next' };
    layer.update([reading, second], false, surveySurfaceKey());
    const count = mesh.getTotalVertices();
    expect(sample).toHaveBeenCalledTimes(count);
    expect(count).toBe(reading.item === 'water' ? 32 : 98);
    upload.mockClear();
    layer.update([{ ...reading }, second], true, surveySurfaceKey());
    expect(change).not.toHaveBeenCalled();
    layer.update([reading, { ...second, left: 0, strength: 0 }], true, surveySurfaceKey());
    expect(change).toHaveBeenCalledTimes(1);
    expect(change.mock.calls[0][0]).toBe(VertexBuffer.UV2Kind);
    const uv = mesh.getVerticesData(VertexBuffer.UV2Kind) ?? [];
    expect([uv[1], uv[count + 1]]).toEqual([0.25, 0]);
    expect(sample).toHaveBeenCalledTimes(count);
    expect(upload).not.toHaveBeenCalled();
    layer.update([reading, { ...second, x: 24 }], true, surveySurfaceKey());
    expect(sample).toHaveBeenCalledTimes(count * 2);
    expect(mesh.isPickable).toBe(false);
    layer.dispose();
    expect(mesh.isDisposed()).toBe(true);
  }
);

it('shows streaming ground, resamples after terrain edits and clears unloaded triangles', () => {
  ready = false;
  const layer = surveyLayer(scene, true);
  const mesh = scene.meshes[0];
  layer.update([water], false, surveySurfaceKey());
  expect(mesh.isVisible).toBe(false);
  ready = true;
  layer.update([water], false, surveySurfaceKey());
  expect(mesh.isVisible).toBe(true);
  expect(mesh.getVerticesData(VertexBuffer.PositionKind)?.[1]).toBeCloseTo(0.14);
  ground.metadata.terrainNormalRevision++;
  layer.update([water], false, surveySurfaceKey());
  expect(mesh.getVerticesData(VertexBuffer.PositionKind)?.[1]).toBeCloseTo(1.14);
  ready = false;
  layer.update([water], false, surveySurfaceKey());
  expect(mesh.isVisible).toBe(false);
  layer.dispose();
});

it('bounds dense build survey work during idle ticks, pumping, camera movement and terrain edits', () => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  useBuildingStore().worldBuild = { focusId: '' };
  const equipment = newSurveyEquipment();
  for (let x = -20; x <= 20; x++)
    for (let z = -20; z <= 20; z++) {
      const key = x + ',' + z;
      const p = engineToOre({ x: x * 12, y: 0, z: z * 12 });
      equipment.waterSignals['raster/' + key] = { x: p.x, z: p.z, key, frame: 'raster', left: 12 };
    }
  useProductionStore().data.surveyEquipment = equipment;
  vi.stubGlobal('scene', scene);
  const camera = new FreeCamera('drone', new Vector3(0, 30, 0), scene);
  camera.getViewMatrix(true);
  const ui = render(WaterSurveyOverlay);
  const mesh = scene.getMeshByName('Surveyed water cells');
  if (!mesh) throw Error('Missing water overlay');
  // The camera sees 709 cells at 12 m spacing within the 180 m cut-off.
  const count = 709 * 16;
  expect(mesh.getTotalVertices()).toBe(count);
  expect(sample).toHaveBeenCalledTimes(count);
  const upload = vi.spyOn(mesh, 'setVerticesData');
  const indices = vi.spyOn(mesh, 'setIndices');
  const change = vi.spyOn(mesh, 'updateVerticesData');
  sample.mockClear();
  vi.advanceTimersByTime(10000);
  expect(change).not.toHaveBeenCalled();
  useColonyStore().data.spent['0,0'] = 6;
  vi.advanceTimersByTime(1000);
  expect(upload).not.toHaveBeenCalled();
  expect(indices).not.toHaveBeenCalled();
  expect(change).toHaveBeenCalledTimes(1);
  expect(change.mock.calls[0][0]).toBe(VertexBuffer.UV2Kind);
  // The origin is the middle cell in this symmetric grid, with 16 pairs of UVs per cell.
  const centerOffset = ((709 - 1) / 2) * 16 * 2;
  expect(mesh.getVerticesData(VertexBuffer.UV2Kind)?.[centerOffset + 1]).toBe(6 / 48);
  expect(sample).not.toHaveBeenCalled();
  // Adjacent grid positions have equal counts, but different visible memberships.
  const first = () => mesh.getVerticesData(VertexBuffer.PositionKind)?.[0] ?? NaN;
  const x = first();
  camera.position.x += 12;
  camera.getViewMatrix(true);
  vi.advanceTimersByTime(1000);
  expect(sample).toHaveBeenCalledTimes(count);
  expect(first()).toBe(x + 12);
  ground.metadata.terrainNormalRevision++;
  vi.advanceTimersByTime(1000);
  expect(mesh.getVerticesData(VertexBuffer.PositionKind)?.[1]).toBeCloseTo(1.14);
  sample.mockClear();
  vi.advanceTimersByTime(1000);
  expect(sample).not.toHaveBeenCalled();
  ui.unmount();
  expect(mesh.isDisposed()).toBe(true);
});

it('never lets a remembered tank inspector keep a walking survey alive after leaving build', async () => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  const buildings = useBuildingStore();
  buildings.placedBuildings.push({
    id: 'tank',
    blueprintId: 'water_tank_01',
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'player',
  });
  buildings.worldBuild = { focusId: 'tank' };
  useBuildingInspectorStore().activate('tank');
  const equipment = newSurveyEquipment();
  const { x, z } = engineToOre({ x: 0, y: 0, z: 0 });
  equipment.waterSignals['raster/0,0'] = { x, z, key: '0,0', frame: 'raster', left: 12 };
  useProductionStore().data.surveyEquipment = equipment;
  vi.stubGlobal('scene', scene);
  new FreeCamera('drone', new Vector3(0, 30, 0), scene).getViewMatrix(true);
  const ui = render(WaterSurveyOverlay);
  expect(scene.getMeshByName('Surveyed water cells')).toBeTruthy();
  expect(ui.getByTestId('water-survey-legend').textContent).toContain('12.0 L');
  useDroneLayersStore().water = false;
  await nextTick();
  expect(ui.queryByTestId('water-survey-legend')).toBeNull();
  expect(scene.getMeshByName('Surveyed water cells')).toBeNull();
  useDroneLayersStore().water = true;
  await nextTick();
  expect(ui.getByTestId('water-survey-legend').textContent).toContain('12.0 L');
  buildings.worldBuild = null;
  await nextTick();
  expect(ui.queryByTestId('water-survey-legend')).toBeNull();
  expect(scene.getMeshByName('Surveyed water cells')).toBeNull();
  vi.advanceTimersByTime(2000);
  expect(scene.getMeshByName('Surveyed water cells')).toBeNull();
});

it('filters known water and deposits independently, then restores the handheld scanner', async () => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  const layers = useDroneLayersStore();
  const buildings = useBuildingStore();
  buildings.worldBuild = { focusId: '' };
  const inventory = useInventoryStore();
  inventory.items.push({
    ...new Tool('scanner').serialize(),
    stackId: 'scanner',
    position: { type: 'hotbar', index: 0 },
  });
  inventory.activeHotbarSlot = 0;
  vi.stubGlobal('scene', scene);
  new FreeCamera('drone', new Vector3(0, 30, 0), scene).getViewMatrix(true);
  const ui = render(WaterSurveyOverlay);
  const cells = () => scene.getMeshByName('Surveyed water cells');
  const veins = () => scene.getMeshByName('Surveyed ore veins');
  expect(cells()).toBeNull();
  expect(veins()).toBeNull();

  const production = useProductionStore();
  const equipment = newSurveyEquipment();
  const { x, y, z } = engineToOre({ x: 0, y: 2, z: 0 });
  equipment.waterSignals['raster/0,0'] = { x, z, key: '0,0', frame: 'raster', left: 12 };
  production.data.surveyEquipment = equipment;
  const ore = newOreState();
  ore.deposits.known = {
    id: 'known',
    itemId: 'iron_ore',
    center: { x, y, z },
    surfaceY: 10,
    frame: 'raster',
    radius: 3.5,
    capacity: 48,
    spent: 0,
  };
  production.data.ore = ore;
  vi.advanceTimersByTime(1000);
  const existing = cells();
  expect(existing?.getTotalVertices()).toBe(16);
  expect(veins()?.getTotalVertices()).toBe(49);
  sample.mockClear();
  layers.deposits = false;
  await nextTick();
  expect(veins()).toBeNull();
  expect(cells()).toBe(existing);
  expect(sample).not.toHaveBeenCalled();
  layers.deposits = true;
  layers.water = false;
  await nextTick();
  expect(cells()).toBeNull();
  expect(veins()?.getTotalVertices()).toBe(49);
  layers.deposits = false;
  await nextTick();
  vi.advanceTimersByTime(2000);
  expect(cells()).toBeNull();
  expect(veins()).toBeNull();

  buildings.worldBuild = null;
  await nextTick();
  expect(cells()?.getTotalVertices()).toBe(16);
  expect(veins()?.getTotalVertices()).toBe(49);
  expect(ui.getByTestId('water-survey-legend').textContent).toContain('Iron Ore');
  inventory.activeHotbarSlot = 1;
  await nextTick();
  expect(ui.queryByTestId('water-survey-legend')).toBeNull();
  expect(cells()).toBeNull();
  expect(veins()).toBeNull();
});

it('shares the water layer with the extractor shortcut and limits nearby ice labels', async () => {
  setActivePinia(createPinia());
  vi.stubGlobal('scene', scene);
  const layers = useDroneLayersStore();
  const save = vi.spyOn(layers, 'setLayer').mockResolvedValue(undefined);
  const ui = render(ConstructionIce, {
    props: {
      home: { x: 0, z: 0 },
      reach: 24,
      project: ({ x, z }: { x: number; z: number }) => ({ x: 400 + x * 12, y: 360 + z * 12 }),
    },
  });
  const shortcut = ui.getByTestId('ice-map');
  const labels = () => ui.container.querySelectorAll('.ice-reading');
  expect(shortcut.getAttribute('aria-pressed')).toBe('true');
  expect(labels()).toHaveLength(3);
  expect(scene.getMeshByName('construction-ice')).toBeTruthy();
  shortcut.click();
  expect(save).toHaveBeenCalledWith('water', false);
  layers.water = false;
  await nextTick();
  expect(shortcut.getAttribute('aria-pressed')).toBe('false');
  expect(labels()).toHaveLength(0);
  expect(scene.getMeshByName('construction-ice')).toBeNull();
  shortcut.click();
  expect(save).toHaveBeenCalledWith('water', true);
  layers.water = true;
  await nextTick();
  expect(labels()).toHaveLength(3);
  expect(scene.getMeshByName('construction-ice')).toBeTruthy();
});
