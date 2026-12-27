import { useInventoryStore } from '@/stores/inventoryStore';
import { createCraftedItem } from '@/models/building/CraftingRecipe';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Color3, Mesh, MeshBuilder, NullEngine, Scene } from '@babylonjs/core';
import Move from '@/models/common/Move';
import Jump from '@/models/common/Jump';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';

const id = 'movement-lifecycle';
let engine: NullEngine;
let scene: Scene;
let foot: Mesh;
let head: Mesh;
let owned: { dispose(): void }[];
beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
  globalThis.average = 1;
  foot = MeshBuilder.CreateBox(`playerFoot_${id}`, { size: 1 }, scene);
  foot.position.y = 2;
  foot.computeWorldMatrix(true);
  head = MeshBuilder.CreateBox(`playerHead_${id}`, { size: 0.2 }, scene);
  const players = usePlayerStore();
  players.setPlayerId(id);
  players.addPlayer(id, Color3.White());
  useAppStore().isWorldLoading = false;
  useAppStore().isPlayerSpawned = true;
  owned = [];
});
afterEach(() => {
  owned.forEach((helper) => helper.dispose());
  scene.dispose();
  engine.dispose();
});

// Removing the movement observer from the wrong Babylon observable leaves this position changing.
test('disposed movement no longer advances the player on animation frames', () => {
  const move = new Move(id);
  owned.push(move);
  const players = usePlayerStore();
  players.setForward(id, {
    front: true,
    back: false,
    left: false,
    right: false,
    sprint: false,
    isMoving: true,
  });
  scene.onBeforeAnimationsObservable.notifyObservers(scene);
  expect(foot.position.z).toBeGreaterThan(0);
  move.dispose();
  const position = foot.position.clone();
  scene.onBeforeAnimationsObservable.notifyObservers(scene);
  expect(foot.position.equalsWithEpsilon(position)).toBe(true);
});

// The owned Rotation subscription must leave with Move, otherwise both old and new helpers rotate.
test('reinitializing movement applies rotation once and stops applying it after disposal', () => {
  const previous = new Move(id);
  previous.dispose();
  const current = new Move(id);
  owned.push(current);
  usePlayerStore().setRotate(id, 0.1, 0.2);
  expect(head.rotation.x).toBeCloseTo(0.1);
  expect(foot.rotation.y).toBeCloseTo(0.2);
  current.dispose();
  usePlayerStore().setRotate(id, 0.1, 0.2);
  expect(head.rotation.x).toBeCloseTo(0.1);
  expect(foot.rotation.y).toBeCloseTo(0.2);
});

// A released Move must not react to a later jump and put shared movement state back in jump mode.
test('disposed movement no longer responds to player jump commands', () => {
  const move = new Move(id);
  owned.push(move);
  move.dispose();
  usePlayerStore().setIsFlying(id, false);
  usePlayerStore().setJump(id, true);
  expect(usePlayerStore().selfPlayer?.move.jumpRunning).toBe(false);
});

// Removing from onBeforeRender instead of onAfterRender leaves the active jump advancing.
test('disposing an active jump stops render-frame motion and clears jump state', () => {
  const jump = new Jump(id);
  owned.push(jump);
  usePlayerStore().setIsFlying(id, false);
  jump.jumpEnable(2);
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(foot.position.y).toBeGreaterThan(2);
  jump.dispose();
  const position = foot.position.clone();
  scene.onAfterRenderObservable.notifyObservers(scene);
  expect(foot.position.equalsWithEpsilon(position)).toBe(true);
  expect(usePlayerStore().selfPlayer?.move.jumpRunning).toBe(false);
});

// Unsubscribing one owner twice must not remove the next owner's callback.
test('player subscription release is idempotent and preserves other subscribers', () => {
  const values: number[] = [];
  const players = usePlayerStore();
  const release = players.subscribe(id, () => values.push(1));
  players.subscribe(id, () => values.push(2));
  players.setRotate(id, 0, 0.1);
  expect(values).toEqual([1, 2]);
  expect(release).toBeTypeOf('function');
  release();
  release();
  players.setRotate(id, 0, 0.2);
  expect(values).toEqual([1, 2, 2]);
});

test.each([0.25, 1, 2, 3])(
  'a jump ends its rise at %sx frame ratio without hanging below the apex',
  (ratio) => {
    const jump = new Jump(id);
    owned.push(jump);
    const player = usePlayerStore();
    player.setIsFlying(id, false);
    globalThis.average = ratio;
    jump.jumpEnable(5.3);
    for (let i = 0; i < Math.ceil(34 / ratio) + 3; i++)
      scene.onAfterRenderObservable.notifyObservers(scene);
    expect(player.selfPlayer?.move.jumpRunning).toBe(false);
    expect(foot.position.y).toBeCloseTo(7.3, 2);
  }
);

test.each([
  ['jetpack', 1.15],
  ['jetpack_mk2', 1.3],
] as const)('only spends fuel on a powered %s takeoff', (pack, boost) => {
  const inv = useInventoryStore();
  inv.setItems([
    {
      ...createCraftedItem(pack),
      stackId: 'flight',
      equipped: true,
      position: { type: 'inventory', index: 0 },
    },
  ]);
  const jump = new Jump(id);
  owned.push(jump);
  const players = usePlayerStore();
  players.setIsFlying(id, false);
  players.setJump(id, true);
  expect(jump.height).toBeCloseTo(5.3 * boost);
  expect(inv.fuel).toBeCloseTo(0.9);
  players.setIsFlying(id, true);
  players.setJump(id, false);
  players.setIsFlying(id, false);
  jump.lastJumpTime = 0;
  inv.fuel = 0.05;
  players.setJump(id, true);
  expect(jump.height).toBeCloseTo(5.3);
  expect(inv.fuel).toBe(0.05);
});
