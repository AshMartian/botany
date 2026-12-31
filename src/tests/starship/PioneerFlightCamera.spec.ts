import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FreeCamera, Matrix, NullEngine, Scene, Vector3, Viewport } from '@babylonjs/core';
import {
  createPioneerFlightCamera,
  type PioneerFlightCamera,
} from '@/services/PioneerFlightCamera';
let engine: NullEngine, scene: Scene, canvas: HTMLCanvasElement, rig: PioneerFlightCamera;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  canvas = document.createElement('canvas');
  document.body.append(canvas);
  rig = createPioneerFlightCamera(scene, { canvas });
  scene.activeCamera = rig.camera;
});
afterEach(() => {
  rig.dispose();
  scene.dispose();
  engine.dispose();
  canvas.remove();
  vi.restoreAllMocks();
});
function pointer(type: string, x: number, y: number, id = 1, target: HTMLElement = canvas) {
  const e = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    button: 0,
    bubbles: true,
    cancelable: true,
  });
  Object.defineProperty(e, 'pointerId', { value: id });
  target.dispatchEvent(e);
}
describe('Pioneer flight camera', () => {
  it('retains a drag across follow updates and new ship positions', () => {
    rig.update(Vector3.Zero());
    const before = rig.camera.position.clone();
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 190, 125);
    pointer('pointerup', 190, 125);
    rig.update(Vector3.Zero());
    const dragged = rig.camera.position.clone();
    expect(Vector3.Distance(before, dragged)).toBeGreaterThan(5);
    const travel = new Vector3(80, 30, -50);
    for (let i = 0; i < 60; i++) rig.update(travel, 0, 1 / 60);
    expect(Vector3.Distance(rig.camera.position.subtract(travel), dragged)).toBeLessThan(0.001);
  });
  it('cycles distinct views and keeps Orbit in the world while Chase follows heading', () => {
    rig.update(Vector3.Zero());
    const chase = rig.camera.position.clone();
    expect(rig.cycle()).toBe('Orbit');
    rig.update(Vector3.Zero());
    const orbit = rig.camera.position.clone();
    expect(Vector3.Distance(chase, orbit)).toBeGreaterThan(10);
    rig.update(Vector3.Zero(), Math.PI);
    expect(Vector3.Distance(orbit, rig.camera.position)).toBeLessThan(0.001);
    expect(rig.cycle()).toBe('Overhead');
    rig.update(Vector3.Zero());
    expect(rig.camera.position.y).toBeGreaterThan(50);
    expect(rig.cycle()).toBe('Chase');
    rig.update(Vector3.Zero(), Math.PI);
    expect(Vector3.Distance(chase, rig.camera.position)).toBeGreaterThan(40);
  });
  it('zooms with wheel and two-finger spread without snapping back', () => {
    const centre = new Vector3(0, 4, 0);
    rig.update(Vector3.Zero());
    const initial = Vector3.Distance(centre, rig.camera.position);
    canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -100, cancelable: true }));
    rig.update(Vector3.Zero());
    const wheeled = Vector3.Distance(centre, rig.camera.position);
    expect(wheeled).toBeLessThan(initial);
    pointer('pointerdown', 100, 100, 1);
    pointer('pointerdown', 200, 100, 2);
    pointer('pointermove', 240, 100, 2);
    rig.update(Vector3.Zero());
    const pinched = Vector3.Distance(centre, rig.camera.position);
    expect(pinched).toBeLessThan(wheeled);
    pointer('pointerup', 240, 100, 2);
    pointer('pointerup', 100, 100, 1);
    rig.update(Vector3.Zero());
    expect(Vector3.Distance(centre, rig.camera.position)).toBeCloseTo(pinched, 5);
  });
  it('ignores HUD input, disabled input and input for another active camera', () => {
    const hud = document.createElement('button');
    document.body.append(hud);
    rig.update(Vector3.Zero());
    const before = rig.camera.position.clone();
    pointer('pointerdown', 100, 100, 1, hud);
    pointer('pointermove', 300, 120, 1, hud);
    rig.update(Vector3.Zero());
    expect(Vector3.Distance(before, rig.camera.position)).toBeLessThan(0.001);
    rig.setEnabled(false);
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 300, 120);
    rig.update(Vector3.Zero());
    expect(Vector3.Distance(before, rig.camera.position)).toBeLessThan(0.001);
    rig.setEnabled(true);
    scene.activeCamera = new FreeCamera('other', Vector3.Zero(), scene);
    pointer('pointerdown', 100, 100);
    pointer('pointermove', 300, 120);
    rig.update(Vector3.Zero());
    expect(Vector3.Distance(before, rig.camera.position)).toBeLessThan(0.001);
    hud.remove();
  });
  it('keeps the ship above a tall landscape HUD without flipping an overhead view', () => {
    const hud = document.createElement('section');
    hud.className = 'flight-hud';
    document.body.append(hud);
    vi.spyOn(hud, 'getBoundingClientRect').mockReturnValue({ height: 216 } as DOMRect);
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ height: 390 } as DOMRect);
    try {
      for (const mode of ['Chase', 'Orbit', 'Overhead'] as const) {
        rig.setMode(mode);
        rig.update(Vector3.Zero());
        const projection = Matrix.PerspectiveFovLH(rig.camera.fov, 844 / 390, 0.1, 6000);
        const screen = Vector3.Project(
          new Vector3(0, 4, 0),
          Matrix.Identity(),
          rig.camera.getViewMatrix(true).multiply(projection),
          new Viewport(0, 0, 844, 390)
        );
        expect(screen.x).toBeCloseTo(422, 1);
        expect(screen.y).toBeGreaterThan(20);
        expect(screen.y).toBeLessThan(162);
        expect(screen.z).toBeGreaterThan(0);
        expect(screen.z).toBeLessThan(1);
      }
    } finally {
      hud.remove();
    }
  });
  it('cancels gestures on blur and removes all owned listeners when disposed', () => {
    const remove = vi.spyOn(canvas, 'removeEventListener'),
      removeWindow = vi.spyOn(window, 'removeEventListener');
    rig.update(Vector3.Zero());
    const before = rig.camera.position.clone();
    pointer('pointerdown', 100, 100);
    window.dispatchEvent(new Event('blur'));
    pointer('pointermove', 300, 140);
    rig.update(Vector3.Zero());
    expect(Vector3.Distance(before, rig.camera.position)).toBeLessThan(0.001);
    rig.dispose();
    expect(remove.mock.calls.map((c) => c[0])).toEqual(
      expect.arrayContaining([
        'pointerdown',
        'pointermove',
        'pointerup',
        'pointercancel',
        'lostpointercapture',
        'wheel',
        'contextmenu',
      ])
    );
    expect(removeWindow).toHaveBeenCalledWith('blur', expect.any(Function));
    expect(rig.camera.isDisposed()).toBe(true);
  });
});
