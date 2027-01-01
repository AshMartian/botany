import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  FreeCamera,
  MeshBuilder,
  NullEngine,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import 'fake-indexeddb/auto';
import { startPioneerWreckView } from '@/services/PioneerWreckView';
import crosshair from '@/services/CrosshairService';
import WorldManager from '@/models/terrain/WorldManager';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useNotificationStore } from '@/stores/notificationStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useStarshipStore } from '@/stores/starshipStore';
import type { PioneerWrecks } from '@/models/starship/WreckInventory';
import { gameSaves, saveClientGeneration, setGameSaveClient } from '@/services/GameSaves';
import { PIONEER_WRECKS_LOADED, PIONEER_WRECK_LOAD_ERROR } from '@/models/starship/WreckEvents';
import { createTestGameClient } from '../persistence/testTransport';

vi.mock('@/models/starship/StarshipModel', () => ({
  createStarship: (scene: Scene) => {
    const root = new TransformNode('wreck-model', scene);
    const hull = MeshBuilder.CreateBox('mock-wreck-hull', { size: 2 }, scene);
    hull.parent = root;
    hull.position.y = 4;
    hull.isPickable = false;
    return {
      root,
      setLanding() {},
      setHatch() {},
      setThrust() {},
      dispose() {
        root.dispose();
      },
    };
  },
}));

let scene: Scene;
const wrecks = {
  version: 1,
  wrecks: [
    {
      id: 'test-wreck',
      owner: 'pilot',
      anchor: { x: 5000, y: 0, z: 5003 },
      speed: 18,
      items: [
        { id: 'iron', stackId: 'iron-1', quantity: 3, position: { type: 'inventory', index: 0 } },
      ],
    },
  ],
} as unknown as PioneerWrecks;

beforeEach(async () => {
  setActivePinia(createPinia());
  usePlayerStore().selfPlayerId = 'pilot';
  WorldManager.setGlobalPlayerPosition(new Vector3(5000, 0, 5000), 'raster');
  scene = new Scene(new NullEngine());
  const camera = new FreeCamera('view', new Vector3(0, 0.35, 0), scene);
  camera.setTarget(new Vector3(0, 0.35, 5));
  vi.stubGlobal('scene', scene);
  vi.stubGlobal('camera', { babylonCamera: camera, zoomFactor: 1 });
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0, chunkId: '0_0' }) });
  await crosshair.init();
  vi.spyOn(useInventoryStore(), 'loadWrecks').mockResolvedValue(structuredClone(wrecks));
});

afterEach(() => {
  crosshair.dispose();
  const engine = scene.getEngine();
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('exposes the common action, keeps full-pack belongings available, and removes the action after collection', async () => {
  const inventory = useInventoryStore();
  const recover = vi
    .spyOn(inventory, 'recoverWreck')
    .mockResolvedValueOnce({
      success: true,
      recovered: 0,
      message: 'Need an empty slot.',
      wrecks: structuredClone(wrecks),
    })
    .mockResolvedValueOnce({
      success: true,
      recovered: 1,
      message: 'Wreck inventory recovered.',
      wrecks: { version: 1, wrecks: [{ ...wrecks.wrecks[0], items: [] }] },
    });
  const view = startPioneerWreckView(scene);
  await view.refresh();
  scene.render();
  scene.render();
  expect(usePlayerStore().interactions.find((action) => action.key === 'F')?.text).toBe(
    'Recover belongings'
  );
  expect(crosshair.interact('F')).toBe(true);
  await vi.waitFor(() =>
    expect(useNotificationStore().queue.at(-1)?.detail).toBe('Need an empty slot.')
  );
  expect(useNotificationStore().queue.at(-1)?.title).toBe('Recovery incomplete');
  await new Promise((resolve) => setTimeout(resolve, 550));
  scene.render();
  expect(crosshair.interact('F')).toBe(true);
  await vi.waitFor(() => expect(recover).toHaveBeenCalledTimes(2));
  await vi.waitFor(() =>
    expect(useNotificationStore().queue.at(-1)?.title).toBe('Belongings recovered')
  );
  await new Promise((resolve) => setTimeout(resolve, 550));
  scene.render();
  scene.render();
  expect(usePlayerStore().interactions.some((action) => action.text === 'Recover belongings')).toBe(
    false
  );
  expect(scene.getTransformNodeByName('pioneer-wreck-test-wreck')).not.toBeNull();
});

it('does not offer a recovery action through a nearer opaque wall', async () => {
  const view = startPioneerWreckView(scene);
  await view.refresh();
  const wall = MeshBuilder.CreateBox('wall', { size: 1 }, scene);
  wall.position.set(0, 0.35, 2);
  wall.computeWorldMatrix(true);
  scene.render();
  scene.render();
  expect(usePlayerStore().interactions.some((action) => action.text === 'Recover belongings')).toBe(
    false
  );
});

it('recovers by aiming at the visible wreck hull even when the crate is hidden', async () => {
  const recover = vi.spyOn(useInventoryStore(), 'recoverWreck').mockResolvedValue({
    success: true,
    recovered: 1,
    message: 'Recovered.',
    wrecks: { version: 1, wrecks: [{ ...wrecks.wrecks[0], items: [] }] },
  });
  const view = startPioneerWreckView(scene);
  await view.refresh();
  scene.render();
  const hull = scene.getMeshByName('mock-wreck-hull');
  const box = scene.getMeshByName('pioneer-wreck-belongings');
  expect(hull?.metadata?.pioneerWreckId).toBe('test-wreck');
  expect(hull?.metadata?.personalStarship).toBe(false);
  box?.setEnabled(false);
  scene.render();
  expect(crosshair.interact('F')).toBe(true);
  await vi.waitFor(() => expect(recover).toHaveBeenCalledWith('pilot', 'test-wreck'));
});

it('bounds nearby wreck meshes and replaces a stale owner view in the same scene', async () => {
  const many = Array.from({ length: 40 }, (_, index) => ({
    ...wrecks.wrecks[0],
    id: `wreck-${index.toString().padStart(2, '0')}`,
    anchor: { x: 5000 + index, y: 0, z: 5003 },
  }));
  vi.mocked(useInventoryStore().loadWrecks).mockResolvedValue({ version: 1, wrecks: many });
  const view = startPioneerWreckView(scene);
  await view.refresh();
  expect(view.landingAnchors()).toHaveLength(many.length);
  const transforms = vi.spyOn(WorldManager, 'toEngine');
  scene.render();
  expect(
    scene.transformNodes.filter((node) => node.name.startsWith('pioneer-wreck-wreck-'))
  ).toHaveLength(3);
  expect(scene.meshes.filter((mesh) => mesh.name === 'pioneer-wreck-belongings')).toHaveLength(8);
  const afterInitial = transforms.mock.calls.length;
  await new Promise((resolve) => setTimeout(resolve, 300));
  scene.render();
  // Idle refresh visits only the bounded nearby set; it does not re-rank
  // every saved wreck until the player moves or the record set changes.
  expect(transforms.mock.calls.length - afterInitial).toBeLessThanOrEqual(11);
  usePlayerStore().selfPlayerId = 'other-pilot';
  const replacement = startPioneerWreckView(scene);
  expect(replacement).not.toBe(view);
  expect(view.landingAnchors()).toBeNull();
  expect(replacement.landingAnchors()).toBeNull();
  expect(scene.meshes.filter((mesh) => mesh.name === 'pioneer-wreck-belongings')).toHaveLength(0);
});

it('hides old wrecks immediately when the save client changes', async () => {
  const view = startPioneerWreckView(scene);
  await view.refresh();
  scene.render();
  const box = scene.meshes.find((mesh) => mesh.name === 'pioneer-wreck-belongings');
  expect(box?.isEnabled()).toBe(true);
  setGameSaveClient(createTestGameClient());
  expect(box?.isEnabled()).toBe(false);
  expect(view.current()).toBe(false);
});

it('discards a late landing index after an in-place save change and on disposal', async () => {
  let release!: (records: PioneerWrecks) => void;
  const late = new Promise<PioneerWrecks>((resolve) => {
    release = resolve;
  });
  vi.mocked(useInventoryStore().loadWrecks)
    .mockResolvedValueOnce(structuredClone(wrecks))
    .mockReturnValueOnce(late)
    .mockResolvedValueOnce({ version: 1, wrecks: [] });
  const view = startPioneerWreckView(scene);
  await view.refresh();
  expect(view.landingAnchors()).toEqual([wrecks.wrecks[0].anchor]);
  const pending = view.refresh();
  setGameSaveClient(createTestGameClient());
  expect(view.landingAnchors()).toBeNull();
  await vi.waitFor(() => expect(view.landingAnchors()).toEqual([]));
  release(structuredClone(wrecks));
  await pending;
  expect(view.landingAnchors()).toEqual([]);
  view.dispose();
  expect(view.landingAnchors()).toBeNull();
});

it('restores a failed view load from the atlas without another read and rejects stale generations', async () => {
  const load = vi.mocked(useInventoryStore().loadWrecks);
  load.mockRejectedValueOnce(new Error('offline'));
  const view = startPioneerWreckView(scene);
  await expect(view.refresh()).rejects.toThrow('offline');
  useStarshipStore().error = PIONEER_WRECK_LOAD_ERROR;
  const client = gameSaves(),
    generation = saveClientGeneration();
  window.dispatchEvent(
    new CustomEvent(PIONEER_WRECKS_LOADED, {
      detail: {
        owner: 'pilot',
        client,
        generation: generation - 1,
        records: structuredClone(wrecks),
      },
    })
  );
  scene.render();
  expect(scene.meshes.some((mesh) => mesh.name === 'pioneer-wreck-belongings')).toBe(false);
  expect(useStarshipStore().error).toBe(PIONEER_WRECK_LOAD_ERROR);
  window.dispatchEvent(
    new CustomEvent(PIONEER_WRECKS_LOADED, {
      detail: { owner: 'pilot', client, generation, records: structuredClone(wrecks) },
    })
  );
  scene.render();
  expect(scene.meshes.some((mesh) => mesh.name === 'pioneer-wreck-belongings')).toBe(true);
  expect(useStarshipStore().error).toBe('');
  expect(load).toHaveBeenCalledTimes(1);
  load.mockRejectedValueOnce(new Error('offline'));
  await expect(view.refresh()).rejects.toThrow('offline');
  useStarshipStore().error = 'Another flight problem';
  window.dispatchEvent(
    new CustomEvent(PIONEER_WRECKS_LOADED, {
      detail: { owner: 'pilot', client, generation, records: structuredClone(wrecks) },
    })
  );
  expect(useStarshipStore().error).toBe('Another flight problem');
});

it('rebinds after an in-place save switch and ignores a late recovery from the previous session', async () => {
  const inventory = useInventoryStore();
  const next = structuredClone(wrecks);
  next.wrecks[0].id = 'new-wreck';
  vi.mocked(inventory.loadWrecks)
    .mockResolvedValueOnce(structuredClone(wrecks))
    .mockResolvedValueOnce(next);
  let finishOld!: (value: Awaited<ReturnType<typeof inventory.recoverWreck>>) => void;
  const pendingOld = new Promise<Awaited<ReturnType<typeof inventory.recoverWreck>>>((resolve) => {
    finishOld = resolve;
  });
  const recover = vi
    .spyOn(inventory, 'recoverWreck')
    .mockReturnValueOnce(pendingOld)
    .mockResolvedValueOnce({
      success: true,
      message: 'Recovered.',
      recovered: 1,
      wrecks: { version: 1, wrecks: [{ ...next.wrecks[0], items: [] }] },
    });
  const view = startPioneerWreckView(scene);
  await view.refresh();
  scene.render();
  scene.render();
  expect(crosshair.interact('F')).toBe(true);
  setGameSaveClient(createTestGameClient());
  await vi.waitFor(() => expect(inventory.loadWrecks).toHaveBeenCalledTimes(2));
  await vi.waitFor(() => expect(view.current()).toBe(true));
  finishOld({
    success: true,
    message: 'Old recovery.',
    recovered: 1,
    wrecks: { version: 1, wrecks: [] },
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(useNotificationStore().queue.some((notice) => notice.detail === 'Old recovery.')).toBe(
    false
  );
  await new Promise((resolve) => setTimeout(resolve, 550));
  scene.render();
  scene.render();
  expect(crosshair.interact('F')).toBe(true);
  await vi.waitFor(() => expect(recover).toHaveBeenCalledWith('pilot', 'new-wreck'));
});

it('states clearly when only some belongings fit in the pack', async () => {
  const records = structuredClone(wrecks);
  records.wrecks[0].items.push({ ...records.wrecks[0].items[0], stackId: 'iron-2' });
  vi.mocked(useInventoryStore().loadWrecks).mockResolvedValue(records);
  vi.spyOn(useInventoryStore(), 'recoverWreck').mockResolvedValue({
    success: true,
    message: 'Some items remain at the wreck.',
    recovered: 1,
    wrecks: {
      version: 1,
      wrecks: [{ ...records.wrecks[0], items: records.wrecks[0].items.slice(1) }],
    },
  });
  const view = startPioneerWreckView(scene);
  await view.refresh();
  scene.render();
  scene.render();
  expect(crosshair.interact('F')).toBe(true);
  await vi.waitFor(() =>
    expect(useNotificationStore().queue.at(-1)?.title).toBe('Some belongings recovered')
  );
  expect(useNotificationStore().queue.at(-1)?.detail).toBe('Some items remain at the wreck.');
});
