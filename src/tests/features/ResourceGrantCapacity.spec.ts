import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { MeshBuilder, NullEngine, PickingInfo, Scene, Vector3 } from '@babylonjs/core';
const state = vi.hoisted(() => ({
  capacity: 0,
  accepted: 0,
  gate: null as Promise<void> | null,
  handlers: [] as any[],
  add: vi.fn(),
  modify: vi.fn(),
  earn: vi.fn(),
}));
vi.mock('@/stores/inventoryStore', () => ({
  useInventoryStore: () => ({
    hasSpaceForItem: () => state.capacity > 0,
    addItem: state.add,
  }),
}));
vi.mock('@/stores/playerStore', () => ({
  usePlayerStore: () => ({ currentPlayerId: 'grant', selfPlayerId: 'grant' }),
}));
vi.mock('@/stores/colonyStore', () => ({ useColonyStore: () => ({ earn: state.earn }) }));
vi.mock('@/services/CrosshairService', () => ({
  default: {
    registerInteractionHandler: (handler: any) => state.handlers.push(handler),
  },
}));
vi.mock('@/models/terrain/TerrainModificationManager', () => ({
  default: {
    getInstance: () => ({ setScene: vi.fn(), modifyTerrainAtPoint: state.modify }),
  },
}));
import WorldDropService from '@/services/WorldDropService';
import collector from '@/services/RegolithCollector';
let engine: NullEngine;
let scene: Scene;
beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  state.capacity = 0;
  state.accepted = 0;
  state.gate = null;
  state.modify.mockClear();
  state.earn.mockClear();
  state.add.mockReset();
  state.add.mockImplementation(async () => {
    await state.gate;
    if (state.capacity <= 0) return 0;
    state.capacity--;
    state.accepted++;
    return 1;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  scene.dispose();
  engine.dispose();
});
function hit(mesh: any) {
  const info = new PickingInfo();
  info.pickedMesh = mesh;
  info.pickedPoint = Vector3.Zero();
  return info;
}
function pile(quantity: number) {
  const mesh = WorldDropService.spawnRegolithDrop(scene, Vector3.Zero(), quantity);
  if (!mesh) throw new Error('Expected regolith pile');
  return { mesh, handler: state.handlers[0], hit: hit(mesh) };
}
test('grant counts only accepted units and drops capacity overflow', async () => {
  state.capacity = 1;
  const spawn = vi.spyOn(WorldDropService, 'spawnRegolithDrop').mockReturnValue(null);
  const result = await WorldDropService.grantOrDropRegolith({
    scene,
    playerId: 'grant',
    quantity: 3,
    aroundPosition: Vector3.Zero(),
  });
  expect(result).toEqual({ addedToInventory: 1, droppedOnGround: 2 });
  expect(state.accepted).toBe(1);
  expect(spawn).toHaveBeenCalledWith(scene, expect.any(Vector3), 2, 3.7);
});
test('deferred double pickup keeps an unaccepted pile remainder', async () => {
  state.capacity = 1;
  let release!: () => void;
  state.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const drop = pile(2);
  const first = drop.handler.onInteract(drop.hit);
  const second = drop.handler.onInteract(drop.hit);
  expect(state.add).toHaveBeenCalledTimes(1);
  release();
  await Promise.all([first, second]);
  expect(state.accepted).toBe(1);
  expect(drop.mesh.isDisposed()).toBe(false);
  expect(drop.mesh.metadata.quantity).toBe(1);
});
test('failed pickup leaves the whole pile available', async () => {
  state.capacity = 3;
  state.add.mockResolvedValue(0);
  const drop = pile(2);
  await drop.handler.onInteract(drop.hit);
  expect(drop.mesh.isDisposed()).toBe(false);
  expect(drop.mesh.metadata.quantity).toBe(2);
});
test('harvest with a rejected grant leaves terrain and earnings unchanged', async () => {
  state.capacity = 1;
  state.add.mockResolvedValue(0);
  const terrain = MeshBuilder.CreateGround('terrain_chunk_0_0', {}, scene);
  terrain.metadata = { isTerrainChunk: true };
  await collector.onInteract(hit(terrain));
  expect(state.add).toHaveBeenCalledOnce();
  expect(state.modify).not.toHaveBeenCalled();
  expect(state.earn).not.toHaveBeenCalled();
});

test('pickup rejection preserves its pile and permits a later retry', async () => {
  state.capacity = 1;
  state.add.mockRejectedValueOnce(new Error('storage closed'));
  const drop = pile(1);
  await expect(drop.handler.onInteract(drop.hit)).resolves.toBeUndefined();
  expect(drop.mesh.metadata.quantity).toBe(1);
  expect(drop.mesh.isDisposed()).toBe(false);
  await drop.handler.onInteract(drop.hit);
  expect(state.accepted).toBe(1);
  expect(drop.mesh.isDisposed()).toBe(true);
});

test('loose collection earns once after a successful grant without reshaping terrain', async () => {
  state.capacity = 2;
  let release!: () => void;
  state.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const terrain = MeshBuilder.CreateGround('terrain_chunk_0_0', {}, scene);
  terrain.metadata = { isTerrainChunk: true };
  const first = collector.onInteract(hit(terrain));
  const second = collector.onInteract(hit(terrain));
  expect(state.add).toHaveBeenCalledOnce();
  expect(state.modify).not.toHaveBeenCalled();
  release();
  await Promise.all([first, second]);
  expect(state.accepted).toBe(1);
  expect(state.modify).not.toHaveBeenCalled();
  expect(state.earn).toHaveBeenCalledExactlyOnceWith(1);
});
