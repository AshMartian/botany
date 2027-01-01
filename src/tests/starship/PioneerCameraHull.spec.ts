import { afterEach, expect, test, vi } from 'vitest';
import { Matrix, NullEngine, Scene, Vector3, VertexBuffer, Viewport } from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { createStarship } from '@/models/starship/StarshipModel';
import { flightAttitudeQuaternion } from '@/models/starship/FlightAttitude';
import { rocketThrustDirection } from '@/models/starship/FlightDynamics';
import { createPioneerFlightCamera } from '@/services/PioneerFlightCamera';
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

test.each([
  { w: 844, h: 390, hud: 216 },
  { w: 390, h: 844, hud: 350 },
  { w: 1280, h: 800, hud: 240 },
])(
  'keeps actual hull vertices clear of the HUD at $w x $h in vertical and orbital attitudes',
  ({ w, h, hud }) => {
    setActivePinia(createPinia());
    const context = new Proxy({ measureText: () => ({ width: 50 }) } as Record<string, unknown>, {
      get: (target, key) => target[String(key)] ?? (() => undefined),
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
    const canvas = document.createElement('canvas'),
      panel = document.createElement('section');
    panel.className = 'flight-hud';
    document.body.append(canvas, panel);
    const target = document.createElement('p');
    target.className = 'flight-target';
    panel.append(target);
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ width: w, height: h } as DOMRect);
    vi.spyOn(panel, 'getBoundingClientRect').mockReturnValue({ height: hud } as DOMRect);
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({ height: 28 } as DOMRect);
    const engine = new NullEngine(),
      scene = new Scene(engine),
      ship = createStarship(scene);
    const rig = createPioneerFlightCamera(scene, { canvas });
    scene.activeCamera = rig.camera;
    ship.setLanding(0);
    ship.setHatch(0);
    ship.setThrust(0);
    try {
      for (const attitude of [
        { pitch: 0, yaw: 0, roll: 0 },
        { pitch: Math.PI / 2, yaw: 0.7, roll: 0.4 },
      ]) {
        ship.root.position.set(30000, -25000, 2000);
        ship.root.rotationQuaternion = flightAttitudeQuaternion(attitude);
        const n = rocketThrustDirection(attitude);
        for (const mode of ['Chase', 'Orbit', 'Overhead'] as const) {
          rig.setMode(mode);
          rig.update(ship.root.position, attitude.yaw, 0.05, {
            nose: new Vector3(n.x, n.y, n.z),
            up: new Vector3(0.7, 0.2, 0.3).normalize(),
          });
          const vp = rig.camera
            .getViewMatrix(true)
            .multiply(Matrix.PerspectiveFovLH(rig.camera.fov, w / h, 0.1, 200000));
          const points: Vector3[] = [];
          for (const mesh of ship.root.getChildMeshes()) {
            if (!mesh.isEnabled() || !mesh.isVisible || (mesh.material?.alpha ?? 1) < 1) continue;
            const vertices = mesh.getVerticesData(VertexBuffer.PositionKind) ?? [];
            mesh.computeWorldMatrix(true);
            for (let i = 0; i < vertices.length; i += 3)
              points.push(
                Vector3.Project(
                  Vector3.FromArray(vertices, i),
                  mesh.getWorldMatrix(),
                  vp,
                  new Viewport(0, 0, w, h)
                )
              );
          }
          const bounds = {
            left: Math.min(...points.map((p) => p.x)),
            right: Math.max(...points.map((p) => p.x)),
            top: Math.min(...points.map((p) => p.y)),
            bottom: Math.max(...points.map((p) => p.y)),
          };
          expect(bounds.left, JSON.stringify({ mode, attitude, bounds })).toBeGreaterThan(8);
          expect(bounds.right).toBeLessThan(w - 8);
          expect(bounds.top).toBeGreaterThan(8);
          expect(bounds.bottom).toBeLessThan(h - hud - 28 - 8);
        }
      }
    } finally {
      rig.dispose();
      ship.dispose();
      scene.dispose();
      engine.dispose();
    }
  }
);
