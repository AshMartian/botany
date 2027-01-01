import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { FreeCamera, MeshBuilder, NullEngine, PickingInfo, Scene, Vector3 } from '@babylonjs/core';
import crosshair from '@/services/CrosshairService';
import { PioneerInteractionHandler } from '@/services/interactionHandlers/PioneerInteractionHandler';
import { getPersonalStarship, type PersonalStarship } from '@/services/PersonalStarship';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useStarshipStore } from '@/stores/starshipStore';

vi.mock('@/services/PersonalStarship', () => ({ getPersonalStarship: vi.fn() }));
let scene: Scene, hit: PickingInfo, handler: PioneerInteractionHandler;
const service = {
  current: vi.fn(() => true),
  canBoard: vi.fn(() => true),
  board: vi.fn(async () => true),
  refuel: vi.fn(async () => true),
  summon: vi.fn(async () => true),
};
beforeEach(async () => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  scene = new Scene(new NullEngine());
  const camera = new FreeCamera('player view', new Vector3(0, 1, 0), scene);
  camera.setTarget(new Vector3(0, 1, 4));
  vi.stubGlobal('scene', scene);
  vi.stubGlobal('camera', { babylonCamera: camera, zoomFactor: 1 });
  const hull = MeshBuilder.CreateBox('opaque Pioneer hull', { size: 2 }, scene);
  hull.position.set(0, 1, 4);
  hull.isPickable = false;
  hull.metadata = { personalStarship: true };
  hit = new PickingInfo();
  hit.pickedMesh = hull;
  service.current.mockReset().mockReturnValue(true);
  service.canBoard.mockReset().mockReturnValue(true);
  service.board.mockReset().mockResolvedValue(true);
  service.refuel.mockReset().mockResolvedValue(true);
  service.summon.mockReset().mockResolvedValue(true);
  vi.mocked(getPersonalStarship).mockReturnValue(service as unknown as PersonalStarship);
  Object.assign(useStarshipStore(), { fuel: 0.3, landed: true, nearby: true, status: 'Parked' });
  await crosshair.init();
  handler = new PioneerInteractionHandler();
  crosshair.registerInteractionHandler(handler);
});
afterEach(() => {
  crosshair.dispose();
  const engine = scene.getEngine();
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('picks vehicle geometry through the common ray and boards with its normal F action', () => {
  scene.render();
  const glance = useMachineGlanceStore();
  expect(glance.name).toBe('Pioneer shuttle');
  expect(glance.card?.reading.label).toBe('Propellant 30%');
  expect(usePlayerStore().interactions.map((a) => [a.key, a.text])).toEqual([
    ['F', 'Board shuttle'],
    ['E', 'Refuel +10%'],
  ]);
  expect(crosshair.interact('F')).toBe(true);
  expect(service.board).toHaveBeenCalledOnce();
  glance.aim('another target', true);
  expect(glance.worldTarget).toBeUndefined();
});

it('lets a nearer wall occlude the ship and removes stale vehicle actions', () => {
  scene.render();
  expect(usePlayerStore().interactions).toHaveLength(2);
  const wall = MeshBuilder.CreateBox('nearer wall', { size: 1 }, scene);
  wall.position.set(0, 1, 2);
  wall.computeWorldMatrix(true);
  scene.render();
  expect(useMachineGlanceStore().worldTarget).toBeUndefined();
  expect(usePlayerStore().interactions).toHaveLength(0);
  expect(crosshair.interact('F')).toBe(false);
  expect(service.board).not.toHaveBeenCalled();
});

it('returns E to refuelling after the landing-save retry without launching another summon', async () => {
  const ship = useStarshipStore();
  ship.landingCheckpointPending = true;
  scene.render();
  expect(usePlayerStore().interactions.map((a) => [a.key, a.text])).toEqual([
    ['E', 'Retry landing save'],
  ]);
  ship.busy = true;
  scene.render();
  expect(crosshair.interact('E')).toBe(false);
  expect(service.summon).not.toHaveBeenCalled();
  ship.busy = false;
  scene.render();
  expect(crosshair.interact('E')).toBe(true);
  await Promise.resolve();
  await Promise.resolve();
  expect(service.summon).toHaveBeenCalledOnce();

  ship.landingCheckpointPending = false;
  vi.advanceTimersByTime(600);
  scene.render();
  expect(usePlayerStore().interactions.map((a) => [a.key, a.text])).toEqual([
    ['F', 'Board shuttle'],
    ['E', 'Refuel +10%'],
  ]);
  expect(crosshair.interact('E')).toBe(true);
  await Promise.resolve();
  await Promise.resolve();
  expect(service.refuel).toHaveBeenCalledOnce();
  expect(service.summon).toHaveBeenCalledOnce();
  expect(service.board).not.toHaveBeenCalled();
});

it('hides and disables the crashed ship target during the replacement mission', () => {
  scene.render();
  expect(usePlayerStore().interactions).toHaveLength(2);
  useStarshipStore().replacementPending = true;
  scene.render();
  expect(useMachineGlanceStore().worldTarget).toBeUndefined();
  expect(usePlayerStore().interactions).toHaveLength(0);
  expect(handler.canInteract(hit)).toBe(false);
  expect(crosshair.interact('F')).toBe(false);
  expect(service.board).not.toHaveBeenCalled();
});

it.each([1, 0.9999999999999999, 1 - 5e-9])(
  'shows a full tank and prevents another paid action at fuel %s',
  async (fuel) => {
    useStarshipStore().fuel = fuel;
    scene.render();
    expect(useMachineGlanceStore().card?.reading.label).toBe('Propellant 100%');
    const action = usePlayerStore().interactions.find((entry) => entry.key === 'E');
    expect(action?.text).toBe('Propellant full');
    expect(action?.disabled).toBe(true);
    expect(action?.detail).toBeUndefined();
    expect(crosshair.interact('E')).toBe(false);
    await handler.onInteract(hit, 'E');
    expect(service.refuel).not.toHaveBeenCalled();
  }
);

it('keeps the common propellant reading accurate after repeated fractional fills', () => {
  useStarshipStore().fuel = 0.8999999999999999;
  scene.render();
  expect(useMachineGlanceStore().card?.reading.label).toBe('Propellant 90%');
  expect(usePlayerStore().interactions.find((entry) => entry.key === 'E')?.disabled).toBe(false);
});

it('quotes a real tiny top-up without presenting it as a full tank or a zero gain', () => {
  useStarshipStore().fuel = 0.9999;
  scene.render();
  expect(useMachineGlanceStore().card?.reading.label).toBe('Propellant 99.9%');
  const action = usePlayerStore().interactions.find((entry) => entry.key === 'E');
  expect(action?.text).toBe('Refuel <0.1%');
  expect(action?.disabled).toBe(false);
  expect(action?.detail).toBe('1 Methane · 4 Oxygen');
});

it('issues one refuel command per held press until the key is released', async () => {
  scene.render();
  expect(crosshair.beginHold('key:E', 'E')).toBe(true);
  await Promise.resolve();
  await Promise.resolve();
  for (let i = 0; i < 5; i++) {
    vi.advanceTimersByTime(600);
    scene.render();
  }
  expect(crosshair.beginHold('key:E', 'E')).toBe(false);
  expect(service.refuel).toHaveBeenCalledTimes(1);
  crosshair.endHold('key:E');
  expect(crosshair.beginHold('key:E', 'E')).toBe(true);
  expect(service.refuel).toHaveBeenCalledTimes(2);
});

it('keeps a slow refuel pending after the ordinary input cooldown and prevents duplicate commands', async () => {
  let finish!: (value: boolean) => void;
  service.refuel.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  scene.render();
  expect(crosshair.interact('E')).toBe(true);
  vi.advanceTimersByTime(600);
  scene.render();
  const action = usePlayerStore().interactions.find((entry) => entry.key === 'E');
  expect(action?.text).toBe('Refuelling…');
  expect(action?.disabled).toBe(true);
  expect(action?.cooldown?.pending).toBe(true);
  expect(crosshair.interact('E')).toBe(false);
  expect(service.refuel).toHaveBeenCalledOnce();
  finish(true);
  await Promise.resolve();
  await Promise.resolve();
  scene.render();
  expect(usePlayerStore().interactions.find((entry) => entry.key === 'E')?.disabled).toBe(false);
});

it.each([true, false])(
  'reports a refuel failure only to its current ship owner (%s)',
  async (current) => {
    let fail!: (error: Error) => void;
    service.refuel.mockImplementation(
      () =>
        new Promise((_, reject) => {
          fail = reject;
        })
    );
    const operation = handler.onInteract(hit, 'E');
    service.current.mockReturnValue(current);
    useStarshipStore().error = 'current feedback';
    fail(new Error('storage closed'));
    await operation;
    expect(useStarshipStore().error).toBe(
      current ? 'Refuelling could not finish. Try again.' : 'current feedback'
    );
  }
);
