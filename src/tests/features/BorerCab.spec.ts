import { GamepadInput } from '@/services/GamepadInput';
import { useMachineStore } from '@/stores/machineStore';
import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, render } from '@testing-library/vue';
import { FreeCamera, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { advanceBorer, newBorer } from '@/models/machines/Borer';
import { unitFor } from '@/models/machines/Production';
import { isMovementBlocked } from '@/models/playerSelf/ControllerJoystick';
import { chasePoint, lookingBack, startBorerView } from '@/services/BorerView';
import { useBorerStore } from '@/stores/borerStore';
import { useProductionStore } from '@/stores/productionStore';
import BorerCab from '@/views/gui/BorerCab.vue';

const key = (code: string, type = 'keydown') => {
  const e = new KeyboardEvent(type, { code, bubbles: true, cancelable: true });
  document.dispatchEvent(e);
  return e;
};
beforeEach(() => {
  setActivePinia(createPinia());
  unitFor(useProductionStore().data, 'dock').borer = newBorer({ x: 0, y: 0, z: 0 }, 0);
  useBorerStore().activeId = 'dock';
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('separates cab controls from player input and clears held controls before automation or exit', () => {
  vi.useFakeTimers();
  const cab = useBorerStore();
  const auto = vi.spyOn(cab, 'toggleAuto').mockResolvedValue(true);
  const screen = render(BorerCab);
  expect(isMovementBlocked()).toBe(true);
  expect(screen.getByTestId('borer-bearing').textContent).toBe('180°');
  expect(screen.getByTestId('borer-status').textContent).toContain('0 / 3');
  const playerInput = vi.fn();
  document.addEventListener('keydown', playerInput);
  try {
    expect(key('KeyW').defaultPrevented).toBe(true);
    expect(cab.throttle).toBe(1);
    key('KeyR');
    key('KeyA');
    vi.advanceTimersByTime(300);
    expect(cab.pitch).toBeGreaterThan(1);
    expect(cab.heading).toBeLessThan(359);
    key('KeyT');
    expect(auto).toHaveBeenCalledOnce();
    expect(cab.throttle).toBe(0);
    expect(cab.pulse).toBe(0);
    const pitch = cab.pitch;
    vi.advanceTimersByTime(300);
    expect(cab.pitch).toBe(pitch);
    key('KeyF');
    key('KeyF', 'keyup');
    expect(cab.pitch).toBe(pitch - 1);
    key('KeyS');
    expect(cab.throttle).toBe(-1);
    key('Space');
    expect(cab.throttle).toBe(0);
    expect(cab.pulse).toBe(0);
    key('KeyV');
    expect(lookingBack.value).toBe(true);
    key('Escape');
    expect(cab.activeId).toBe('');
    expect(playerInput).not.toHaveBeenCalled();
    screen.unmount();
    expect(lookingBack.value).toBe(false);
    key('KeyW');
    expect(playerInput).toHaveBeenCalledOnce();
  } finally {
    document.removeEventListener('keydown', playerInput);
  }
});

it('supports simultaneous touch and keyboard steering, retaining taps but canceling interrupted strokes', () => {
  const cab = useBorerStore();
  const screen = render(BorerCab);
  const forward = screen.getByTestId('borer-forward');
  forward.setPointerCapture = vi.fn();
  const finger = (name: string) => {
    const e = new Event(name, { bubbles: true, cancelable: true });
    Object.assign(e, { button: 0, pointerId: 17, pointerType: 'touch' });
    forward.dispatchEvent(e);
  };
  finger('pointerdown');
  key('KeyD');
  expect(cab.heading).toBe(1);
  expect(cab.throttle).toBe(1);
  finger('pointerup');
  finger('lostpointercapture');
  expect(cab.throttle).toBe(0);
  expect(cab.pulse).toBe(1);
  finger('pointerdown');
  finger('pointercancel');
  expect(cab.pulse).toBe(0);
  key('KeyS');
  key('KeyW');
  expect(cab.pulse).toBe(0);
  key('KeyW', 'keyup');
  expect(cab.throttle).toBe(-1);
  window.dispatchEvent(new Event('blur'));
  expect(cab.throttle).toBe(0);
  expect(cab.pulse).toBe(0);
});

it('reports following distance, loading, and returning cargo rather than a standing reverse warning', async () => {
  const data = useProductionStore().data,
    b = data.units.dock.borer;
  if (!b) throw Error('Missing test rig');
  b.driven = 6;
  b.truckId = 'truck';
  for (let i = 1; i <= 6; i++) b.trail.push({ x: 0, y: 0, z: i * 1.5 });
  unitFor(data, 'truck');
  const truck = data.units.truck;
  truck.motion = {
    version: 1,
    phase: 'to-source',
    dockSeconds: 1,
    position: { x: 0, y: 0, z: 3 },
    heading: Math.PI,
    odometer: 3,
    path: [],
    waypoint: 0,
    bore: { sourceId: 'dock', distance: 3, returning: false, pitch: 0, idle: 0 },
  };
  truck.status = 'Following borer';
  const view = render(BorerCab);
  const text = () => view.getByTestId('borer-escort').textContent;
  expect(text()).toContain('6.0 m behind');
  truck.status = 'Loading from borer';
  truck.motion.phase = 'loading';
  await nextTick();
  expect(text()).toContain('Loading');
  expect(text()).not.toContain('behind');
  truck.status = 'Reversing with ore';
  if (!truck.motion.bore) throw Error('Missing truck');
  truck.motion.bore.returning = true;
  truck.cargo = { borerId: 'dock', quantity: 3, itemId: 'silica_ore', remaining: 0 };
  await nextTick();
  expect(text()).toContain('3 silica');
  expect(text()).toContain('3.0 m to portal');
});

it('traces camera clearance through bends back to the portal even while turning in place', () => {
  const trail = [
    { x: 0, y: 2, z: 0 },
    { x: 0, y: 2, z: 4 },
    { x: 3, y: -2, z: 4 },
  ];
  expect(chasePoint(trail, trail[2], 120, 2.5)).toEqual({ x: 1.5, y: 0, z: 4 });
  expect(chasePoint(trail, trail[2], 120, 6)).toEqual({ x: 0, y: 2, z: 3 });
  expect(chasePoint(trail, trail[2], 120, 10)).toEqual({ x: 0, y: 2, z: -1 });
});

it('animates committed grades, backs out without spinning the cutter, and restores the player camera', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const original = new FreeCamera('player', Vector3.Zero(), scene);
    scene.activeCamera = original;
    vi.spyOn(engine, 'getDeltaTime').mockReturnValue(100);
    const cab = useBorerStore(),
      data = useProductionStore().data;
    const b = data.units.dock.borer;
    if (!b) throw Error('Missing test borer');
    startBorerView(scene);
    const frame = () => scene.onBeforeRenderObservable.notifyObservers(scene);
    frame();
    const vehicle = scene.getTransformNodeByName('borer-dock');
    const disc = scene.getTransformNodeByName('borer-dock-rotor');
    if (!vehicle || !disc) throw Error('Tunnel borer meshes missing');
    const start = vehicle.position.clone();
    expect(scene.activeCamera).not.toBe(original);
    expect(scene.lights).toHaveLength(2);
    const drive = (throttle: 1 | -1) =>
      advanceBorer(data, 'dock', b, 1, { pitch: -20, heading: 0, throttle }, () => []);
    cab.angle = -20;
    expect(drive(1)).toBe(true);
    frame();
    expect(vehicle.position.z - start.z).toBeGreaterThan(0);
    expect(vehicle.position.z - start.z).toBeLessThan(1);
    for (let n = 0; n < 12; n++) frame();
    expect(vehicle.position.y - start.y).toBeCloseTo(b.trail[1].y);
    const cradle = scene.getTransformNodeByName('borer-dock-yoke');
    if (!cradle) throw Error('Missing swivel');
    cab.steer(80, 40);
    for (let n = 0; n < 12; n++) frame();
    cradle.computeWorldMatrix(true);
    const forward = cradle.getDirection(Vector3.Forward());
    expect((Math.atan2(forward.x, forward.z) * 180) / Math.PI).toBeCloseTo(14);
    expect((Math.asin(forward.y) * 180) / Math.PI).toBeCloseTo(-10);
    expect(vehicle.rotation.y).toBeCloseTo(0);
    const angle = disc.rotation.y;
    expect(angle).toBeGreaterThan(0);
    expect(drive(-1)).toBe(true);
    frame();
    expect(scene.getMeshByName('bore-floor-dock')?.isEnabled()).toBe(true);
    for (let n = 0; n < 12; n++) frame();
    expect(disc.rotation.y).toBe(angle);
    expect(scene.getMeshByName('bore-floor-dock')?.isEnabled()).toBe(false);
    expect(vehicle.position.equalsWithEpsilon(start)).toBe(true);
    cab.exit();
    frame();
    expect(scene.activeCamera).toBe(original);
    expect(scene.lights).toHaveLength(0);
    delete data.units.dock.borer;
    frame();
    expect(vehicle.isDisposed()).toBe(true);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('limits a held steering command to the same bend and gradient the tracks will take', () => {
  const cab = useBorerStore();
  const rig = cab.rig;
  if (!rig) throw Error('Missing TBM-1');
  const drive = () =>
    advanceBorer(
      useProductionStore().data,
      'dock',
      rig,
      1,
      { heading: cab.heading, pitch: cab.pitch, throttle: 1 },
      () => []
    );
  drive();
  cab.steer(80, 30);
  expect(cab.heading).toBe(14);
  expect(cab.pitch).toBe(10);
  cab.steer(-1, -1);
  expect(cab.heading).toBe(13);
  expect(cab.pitch).toBe(9);
  expect(drive()).toBe(true);
  expect(rig.heading).toBe(cab.heading);
  expect(rig.pitch).toBe(cab.pitch);
});

it('holds a focused cab control through the Space path used by gamepad A and releases on blur', () => {
  vi.useFakeTimers();
  const cab = useBorerStore(),
    view = render(BorerCab),
    forward = view.getByTestId('borer-forward');
  forward.focus();
  const event = (type: string) =>
    forward.dispatchEvent(
      new KeyboardEvent(type, { bubbles: true, cancelable: true, code: 'Space', key: ' ' })
    );
  event('keydown');
  expect(cab.throttle).toBe(1);
  event('keyup');
  expect(cab.throttle).toBe(0);
  event('keydown');
  expect(cab.throttle).toBe(1);
  forward.dispatchEvent(new FocusEvent('blur'));
  expect(cab.throttle).toBe(0);
});

it('retains the cab F lower control when the global gamepad/menu router is installed', () => {
  vi.useFakeTimers();
  useMachineStore().isOpen = true;
  const cab = useBorerStore(),
    router = new GamepadInput();
  router.start();
  render(BorerCab);
  try {
    const before = cab.pitch;
    key('KeyF');
    key('KeyF', 'keyup');
    expect(cab.pitch).toBe(before - 1);
    expect(cab.activeId).toBe('dock');
    expect(useMachineStore().isOpen).toBe(true);
  } finally {
    router.stop();
  }
});
