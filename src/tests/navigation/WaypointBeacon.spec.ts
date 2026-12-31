import { createPinia, setActivePinia } from 'pinia';
import { useAppStore } from '@/stores/appStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  FreeCamera,
  MeshBuilder,
  NullEngine,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import SharedPlayerState from '@/models/playerOnline/SharedPlayerState';
import { waypointGuide } from '@/services/WaypointBeacon';

let scene: Scene;
let camera: FreeCamera;
const origin = WorldManager.getGlobalPlayerPosition();
const sample = vi.fn((): { y: number } | null => ({ y: 0 }));
function marker(name: string) {
  const mesh = scene.getMeshByName('waypoint-' + name);
  if (!mesh) throw new Error('Missing waypoint mesh ' + name);
  return mesh;
}
const direction = (name: string, axis: Vector3) =>
  Vector3.TransformNormal(axis, marker(name).computeWorldMatrix(true)).normalize();

beforeEach(() => {
  setActivePinia(createPinia());
  scene = new Scene(new NullEngine());
  camera = new FreeCamera('view', new Vector3(0, 2, -5), scene);
  const player = MeshBuilder.CreateBox('playerFoot_test', {}, scene);
  player.position.y = 1;
  player.ellipsoid.y = 0.89;
  vi.spyOn(SharedPlayerState.getInstance(), 'findPlayerMesh').mockReturnValue(player);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: sample });
  WorldManager.setGlobalPlayerPosition(new Vector3(100, 0, 100));
});
afterEach(() => {
  WorldManager.setGlobalPlayerPosition(origin);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  const engine = scene.getEngine();
  scene.dispose();
  engine.dispose();
});

it('turns with the camera while keeping the pin facing the player at a fixed location', () => {
  const clear = waypointGuide(scene, { x: 110, z: 100 });
  scene.render();
  expect(direction('arrow', Vector3.Up()).x).toBeGreaterThan(0.95);
  camera.position.set(5, 2, 0);
  camera.rotation.y = -Math.PI / 2;
  scene.render();
  const relative = Vector3.TransformNormal(
    direction('arrow', Vector3.Up()),
    camera.getViewMatrix()
  );
  expect(relative.y).toBeLessThan(-0.8);
  expect(direction('pin', Vector3.Forward()).x).toBeLessThan(-0.95);
  expect(marker('pin').position.x).toBeCloseTo(10);
  clear();
  scene.render();
  expect(scene.meshes.filter((m) => m.name.startsWith('waypoint-'))).toHaveLength(0);
  expect(scene.materials.filter((m) => m.name.startsWith('waypoint-'))).toHaveLength(0);
});

it('aims through the pin on screen, including below the arrow and up on a roof', () => {
  // Project the actual tip and center, including their depth, into the camera plane.
  function screen(point: Vector3) {
    const view = Vector3.TransformCoordinates(point, camera.getViewMatrix());
    return new Vector3(view.x / view.z, view.y / view.z, 0);
  }
  const clear = waypointGuide(scene, { x: 98, z: 105 });
  for (const height of [0, 4]) {
    sample.mockReturnValueOnce({ y: height });
    scene.render();
    const arrow = marker('arrow');
    const center = screen(arrow.position);
    const tip = screen(
      Vector3.TransformCoordinates(new Vector3(0, 0.61, 0), arrow.getWorldMatrix())
    );
    const aim = tip.subtract(center).normalize();
    const expected = screen(marker('pin').position).subtract(center).normalize();
    expect(Math.sign(aim.y)).toBe(height === 0 ? -1 : 1);
    expect(Vector3.Dot(aim, expected)).toBeGreaterThan(0.999);
  }
  clear();
});

it('keeps a heading across the seam, then shows only the pin on arrival after a rebase', () => {
  WorldManager.setGlobalPlayerPosition(new Vector3(WorldManager.WORLD_WIDTH - 3, 0, 100));
  sample.mockReturnValueOnce(null);
  const clear = waypointGuide(scene, { x: 1, z: 100 });
  scene.render();
  expect(direction('arrow', Vector3.Up()).x).toBeGreaterThan(0.95);
  expect(marker('pin').isEnabled()).toBe(false);
  WorldManager.setGlobalPlayerPosition(new Vector3(0, 0, 100));
  scene.render();
  expect(marker('arrow').isEnabled()).toBe(false);
  expect(marker('pin').isEnabled()).toBe(true);
  expect(marker('pin').position.x).toBeCloseTo(1);
  clear();
});

it('pins the roof of a moving machine and respects reduced motion', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const root = new TransformNode('placed_rover_root', scene);
  root.position.set(0, 1, 10);
  const body = MeshBuilder.CreateBox('truck', { height: 4 }, scene);
  body.parent = root;
  const clear = waypointGuide(scene, { x: 100, z: 110 }, 'rover');
  scene.render();
  expect(marker('landing').position.y).toBeCloseTo(3.06);
  const anchor = marker('pin').position.clone();
  scene.render();
  expect(marker('pin').position.equals(anchor)).toBe(true);
  root.position.set(3, 2, 10);
  scene.render();
  expect(marker('landing').position.y).toBeCloseTo(4.06);
  expect(marker('pin').position.x).toBeCloseTo(3);
  clear();
});

it('hides robot guidance during ship cameras and restores it on return', () => {
  const clear = waypointGuide(scene, { x: 110, z: 100 });
  scene.render();
  expect(marker('pin').isEnabled()).toBe(true);
  useAppStore().cinematicActive = true;
  scene.render();
  for (const name of ['arrow', 'pin', 'landing']) expect(marker(name).isEnabled()).toBe(false);
  useAppStore().cinematicActive = false;
  scene.render();
  expect(marker('pin').isEnabled()).toBe(true);
  clear();
});
