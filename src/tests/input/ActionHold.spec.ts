import * as motion from '@/models/common/character/ToolMotion';
import { Mesh, PickingInfo } from '@babylonjs/core';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene, Color3 } from '@babylonjs/core';
import { crosshairService } from '@/services/CrosshairService';
import { actionFeedback, cooldownLabel } from '@/services/ActionFeedback';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import type BuildingPlacementService from '@/services/BuildingPlacementService';
import { BuildingPlacementInteractionHandler } from '@/services/interactionHandlers/BuildingPlacementInteractionHandler';
import Controller from '@/models/playerSelf/Controller';

let controller: Controller;
let target: string;
const run = vi.fn(),
  endStroke = vi.fn();
const publish = (disabled = false) =>
  usePlayerStore().publishInteractions([
    { key: 'F', text: 'Collect sample', priority: 99, targetId: target, disabled },
  ]);
beforeEach(async () => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  const player = usePlayerStore();
  player.setPlayerId('hold');
  player.addPlayer('hold', Color3.White());
  useAppStore().isMobile = true;
  globalThis.scene = new Scene(new NullEngine());
  controller = new Controller();
  target = 'sample-a';
  run.mockReset();
  endStroke.mockReset();
  await crosshairService.init();
  crosshairService.registerInteractionHandler({
    canInteract: () => true,
    getActions: () => [{ text: 'Collect sample', targetId: target, icon: 'collect' }],
    onInteract: run,
    endStroke,
  });
  publish();
});
afterEach(() => {
  controller.cleanup();
  crosshairService.dispose();
  globalThis.scene.getEngine().dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('repeats a hardware key at the shared cooldown, not OS repeat, and releases through a text field', () => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF' }));
  expect(run).toHaveBeenCalledTimes(1);
  expect(actionFeedback.remainingMs).toBe(500);
  vi.advanceTimersByTime(100);
  expect(cooldownLabel()).toBe('0.4s');
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', repeat: true }));
  vi.advanceTimersByTime(399);
  expect(run).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(run).toHaveBeenCalledTimes(2);
  const field = document.createElement('input');
  document.body.append(field);
  field.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyF', bubbles: true }));
  expect(endStroke).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1000);
  expect(run).toHaveBeenCalledTimes(2);
  expect(actionFeedback.remainingMs).toBe(0);
  field.remove();
});

it('queues a still-held action pressed during cooldown, but never queues a released tap', () => {
  crosshairService.interact('F');
  crosshairService.beginHold('tap', 'F');
  crosshairService.endHold('tap');
  vi.advanceTimersByTime(500);
  expect(run).toHaveBeenCalledTimes(1);
  crosshairService.interact('F');
  crosshairService.beginHold('held', 'F');
  vi.advanceTimersByTime(500);
  expect(run).toHaveBeenCalledTimes(3);
  crosshairService.endHold('held');
});

it.each(['target', 'disabled', 'tool', 'mode', 'menu', 'blur'])(
  'cancels a held action on %s changes',
  (change) => {
    crosshairService.beginHold('finger', 'F');
    if (change === 'target') {
      target = 'sample-b';
      publish();
    }
    if (change === 'disabled') publish(true);
    if (change === 'tool')
      useInventoryStore().items.push({
        id: 'shovel',
        stackId: 'new-tool',
        name: 'Shovel',
        iconPath: '',
        quantity: 1,
        maxStackSize: 1,
        stackable: false,
        position: { type: 'hotbar', index: 0 },
      });
    if (change === 'mode') useInventoryStore().shovelMode = 'Raise';
    if (change === 'menu') useAppStore().menuOpen = true;
    if (change === 'blur') window.dispatchEvent(new Event('blur'));
    vi.advanceTimersByTime(500);
    expect(run).toHaveBeenCalledTimes(1);
    expect(endStroke).toHaveBeenCalledTimes(1);
    useAppStore().menuOpen = false;
    publish();
    vi.advanceTimersByTime(1500);
    expect(run).toHaveBeenCalledTimes(1);
  }
);

it('preserves the 675ms tool cadence and the continuous stroke until release', () => {
  useInventoryStore().items.push({
    id: 'shovel',
    stackId: 'shovel',
    name: 'Shovel',
    iconPath: '',
    quantity: 1,
    maxStackSize: 1,
    stackable: false,
    position: { type: 'hotbar', index: 0 },
  });
  crosshairService.beginHold('finger', 'F');
  vi.advanceTimersByTime(674);
  expect(run).toHaveBeenCalledTimes(1);
  expect(endStroke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(run).toHaveBeenCalledTimes(2);
  crosshairService.endHold('finger');
  expect(endStroke).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(675);
  expect(run).toHaveBeenCalledTimes(2);
});

it('cleans up a hold and feedback when its handler is removed or the scene disposes', () => {
  const handler = {
    canInteract: () => true,
    getActions: () => [{ text: 'Only action', icon: 'info' as const }],
    onInteract: run,
    endStroke,
  };
  crosshairService.registerInteractionHandler(handler);
  usePlayerStore().setInteraction('Only action', 'F', 100);
  crosshairService.beginHold('finger', 'F');
  crosshairService.unregisterInteractionHandler(handler);
  vi.advanceTimersByTime(500);
  expect(run).toHaveBeenCalledTimes(1);
  crosshairService.dispose();
  expect(actionFeedback.remainingMs).toBe(0);
  vi.advanceTimersByTime(2000);
  expect(run).toHaveBeenCalledTimes(1);
  expect(actionFeedback.remainingMs).toBe(0);
});

function offerPlacement() {
  const b = useBuildingStore();
  b.isPlacing = b.canPlace = true;
  b.selectedBlueprintId = 'replicator_01';
  const service = {
    rotateGhost: vi.fn(),
    cancelPlacementAttempt: vi.fn(() => b.cancelPlacement()),
    confirmPlacementAttempt: vi.fn(),
  };
  const handler = new BuildingPlacementInteractionHandler(
    service as unknown as BuildingPlacementService
  );
  crosshairService.registerInteractionHandler(handler);
  const refresh = () =>
    usePlayerStore().publishInteractions(
      handler.getActions().map((a) => ({ ...a, priority: handler.priority }))
    );
  refresh();
  return { service, refresh };
}

it('allows a single rotate and immediate cancel during a tool cooldown without spending or replaying it', () => {
  crosshairService.interact('F');
  const { service } = offerPlacement();
  expect(crosshairService.beginHold('touch', 'E')).toBe(true);
  expect(crosshairService.interact('F')).toBe(false);
  expect(crosshairService.interact('X')).toBe(true);
  expect(useBuildingStore().isPlacing).toBe(false);
  expect(actionFeedback.remainingMs).toBe(500);
  vi.advanceTimersByTime(1000);
  expect(service.rotateGhost).toHaveBeenCalledTimes(1);
  expect(service.cancelPlacementAttempt).toHaveBeenCalledTimes(1);
  expect(service.confirmPlacementAttempt).not.toHaveBeenCalled();
  expect(run).toHaveBeenCalledTimes(1);
});
it('turns both ways without replaying a press and locks all controls while paying', () => {
  const { service, refresh } = offerPlacement();
  expect(crosshairService.interact('Z')).toBe(true);
  expect(crosshairService.interact('R')).toBe(true);
  expect(service.rotateGhost.mock.calls[0][0]).toBeCloseTo(-Math.PI / 12);
  expect(service.rotateGhost.mock.calls[1][0]).toBeCloseTo(Math.PI / 12);
  useBuildingStore().isPlacementPending = true;
  refresh();
  for (const key of ['Z', 'E', 'R', 'Q', 'X', 'F']) {
    expect(crosshairService.interact(key)).toBe(false);
  }
  expect(service.rotateGhost).toHaveBeenCalledTimes(2);
  expect(service.confirmPlacementAttempt).not.toHaveBeenCalled();
  expect(service.cancelPlacementAttempt).not.toHaveBeenCalled();
});

it('rejects a changed fill quote until the updated action is presented', () => {
  const { service, refresh } = offerPlacement();
  useBuildingStore().setEarthworksPreview(3, 0);
  expect(crosshairService.interact('F')).toBe(false);
  refresh();
  expect(crosshairService.interact('F')).toBe(true);
  expect(service.confirmPlacementAttempt).toHaveBeenCalledTimes(1);
});

it.each([30, 60])(
  'waits for frame-quantized hand recovery at %s Hz without consuming a no-op cooldown',
  (hz) => {
    const mesh = new Mesh('native-target', globalThis.scene);
    mesh.metadata = { isTerrainChunk: true };
    const hit = new PickingInfo();
    hit.pickedMesh = mesh;
    (crosshairService as any).currentHit = hit;
    const step = 1000 / hz,
      start = Date.now();
    const recovery = Math.ceil(370 / step) * step + 300;
    let busyUntil = -Infinity;
    vi.spyOn(motion, 'actionMotionPending').mockImplementation(() => Date.now() < busyUntil);
    run.mockImplementation(() => {
      busyUntil = Date.now() + recovery;
    });
    crosshairService.beginHold('finger', 'F');
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(675);
    expect(run).toHaveBeenCalledTimes(1);
    expect(actionFeedback.remainingMs).toBe(0);
    for (let i = 0; i < 4 && run.mock.calls.length < 2; i++) {
      vi.advanceTimersByTime(step);
      (crosshairService as any).repeatHeldActions();
    }
    expect(run).toHaveBeenCalledTimes(2);
    expect(Date.now() - start).toBeLessThanOrEqual(recovery + step + 1);
    crosshairService.endHold('finger');
  }
);
