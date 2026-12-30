import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { NullEngine, PickingInfo, Scene, Vector3 } from '@babylonjs/core';
const state = vi.hoisted(() => ({
  capacity: 0,
  accepted: 0,
  gate: null as Promise<void> | null,
  handlers: [] as any[],
  add: vi.fn(),
}));
vi.mock('@/stores/inventoryStore', () => ({
  useInventoryStore: () => ({
    loadout: { hand: undefined },
    createItemFromId: (id: string) => ({ id, quantity: 1 }),
    hasSpaceForItem: () => state.capacity > 0,
    addItem: state.add,
  }),
}));
vi.mock('@/stores/playerStore', () => ({
  usePlayerStore: () => ({ currentPlayerId: 'grant', selfPlayerId: 'grant' }),
}));
vi.mock('@/services/CrosshairService', () => ({
  default: {
    registerInteractionHandler: (handler: any) => state.handlers.push(handler),
  },
}));
import WorldDropService from '@/services/WorldDropService';
let engine: NullEngine;
let scene: Scene;
beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  state.capacity = 0;
  state.accepted = 0;
  state.gate = null;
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
  // The render-free contact adapter resolves before the inventory transaction.
  await Promise.resolve();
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

// Native collection must deform terrain; real mesh/IndexedDB regression coverage
// lives in src/tests/terrain/RegolithCollection.spec.ts. Loose piles stay separate.
