import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  Color3,
  FreeCamera,
  MeshBuilder,
  NullEngine,
  PickingInfo,
  Scene,
  Vector3,
} from '@babylonjs/core';
import {
  tapPickCoordinates,
  tappedTarget,
  tapForward,
  TapNavigation,
} from '@/services/TapNavigation';
import { CameraDrag } from '@/models/playerSelf/ControllerJoystick';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import WorldManager from '@/models/terrain/WorldManager';
import { crosshairService } from '@/services/CrosshairService';
import { collectionMotion } from '@/models/common/character/ActionMotion';
vi.mock('@/services/RoverService', () => ({
  sceneGroundNavigation: () => ({
    ground: { sample: () => 0, obstacles: [] },
    engineOrigin: { x: 0, z: 0 },
  }),
}));
let scene: Scene;
beforeEach(() => {
  setActivePinia(createPinia());
  scene = new Scene(new NullEngine());
  globalThis.scene = scene;
  const p = usePlayerStore();
  p.setPlayerId('tap');
  p.addPlayer('tap', Color3.White());
  MeshBuilder.CreateBox('playerFoot_tap', {}, scene);
  WorldManager.setGlobalPlayerPosition(Vector3.Zero());
});
afterEach(() => {
  scene.dispose();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});
it.each([0, 0.15, 3])('plans a real pickup stance for a resource %sm away', (distance) => {
  const nav = new TapNavigation(scene),
    foot = scene.getMeshByName('playerFoot_tap')!;
  const mesh = MeshBuilder.CreateBox('loose-pile', { size: 0.1 }, scene);
  mesh.metadata = { isWorldDrop: true };
  const hit = new PickingInfo();
  hit.hit = true;
  hit.pickedMesh = mesh;
  hit.pickedPoint = new Vector3(distance, 0, 0);
  const pickup = vi.spyOn(crosshairService, 'pickupTapped').mockReturnValue(false);
  expect(nav.go({ point: hit.pickedPoint, mesh, hit })).toBe(true);
  const points = (nav as any).route.points as { x: number; y: number; z: number }[];
  const end = points.at(-1)!;
  expect(Math.hypot(end.x - distance, end.z)).toBeCloseTo(collectionMotion.approachM, 5);
  expect(foot.position.length()).toBe(0);
  expect(pickup).not.toHaveBeenCalled();
  for (const point of points.slice(1)) {
    foot.position.set(point.x, point.y, point.z);
    nav.tick();
  }
  expect(pickup).toHaveBeenCalledExactlyOnceWith(hit);
  nav.dispose();
});
it('keeps a too-near pickup intact when every approach is obstructed', () => {
  const nav = new TapNavigation(scene);
  const mesh = MeshBuilder.CreateBox('blocked-pile', {}, scene);
  mesh.metadata = { isWorldDrop: true };
  vi.spyOn(nav as any, 'environment').mockReturnValue({
    sample: () => 0,
    profile: { radius: 0.45, clearance: 0.15, speed: 3, maxGrade: 0.55 },
    obstacles: [{ id: 'wall', x: 0, z: 0, radius: 20 }],
  });
  const pickup = vi.spyOn(crosshairService, 'pickupTapped');
  expect(nav.go({ point: { x: 0.15, y: 0, z: 0 }, mesh })).toBe(false);
  expect(nav.state.active).toBe(false);
  expect(pickup).not.toHaveBeenCalled();
  expect(mesh.isDisposed()).toBe(false);
  nav.dispose();
});
it('maps an off-center tap to the same world ray at low and high render scale', () => {
  const rect = { left: 20, top: 30, width: 390, height: 844 };
  expect(tapPickCoordinates(280, 241, rect, 260, 844 / 1.5, 1.5)).toEqual({ x: 260, y: 211 });
  expect(tapPickCoordinates(280, 241, rect, 780, 1688, 0.5)).toEqual({ x: 260, y: 211 });
});
it('selects the clicked building metadata rather than the center reticle target', () => {
  const b = MeshBuilder.CreateBox('replicator', {}, scene);
  b.metadata = {
    type: 'placedBuilding',
    buildingId: 'clicked-replicator',
    blueprintId: 'replicator_01',
  };
  const hit = new PickingInfo();
  hit.hit = true;
  hit.pickedPoint = new Vector3(6, 0, 1);
  hit.pickedMesh = b;
  expect(tappedTarget(hit)).toMatchObject({
    buildingId: 'clicked-replicator',
    point: { x: 6, z: 1 },
  });
  b.metadata = { isTerrainChunk: true };
  expect(tappedTarget(hit)?.buildingId).toBeUndefined();
  expect(tappedTarget(null)).toBeNull();
});
it('uses touch coordinates for a tap and never dispatches a tool click or a drag ending as a tap', () => {
  const area = document.createElement('div');
  document.body.append(area);
  const tool = vi.fn(),
    touch = vi.fn();
  const drag = new CameraDrag(area, { start: vi.fn(), tap: tool }, touch);
  const e = (type: string, x: number, pointerType = 'touch') => {
    const event = new MouseEvent(type, {
      clientX: x,
      clientY: 80,
      button: 0,
      buttons: type === 'pointerup' ? 0 : 1,
      bubbles: true,
      cancelable: true,
    });
    Object.assign(event, { pointerId: 3, pointerType });
    area.dispatchEvent(event);
  };
  try {
    e('pointerdown', 120);
    e('pointerup', 123);
    expect(touch).toHaveBeenCalledWith(123, 80);
    expect(tool).not.toHaveBeenCalled();
    touch.mockClear();
    e('pointerdown', 120);
    e('pointermove', 150);
    e('pointermove', 120);
    e('pointerup', 120);
    expect(touch).not.toHaveBeenCalled();
    e('pointerdown', 120, 'mouse');
    e('pointerup', 120, 'mouse');
    expect(tool).not.toHaveBeenCalled();
    expect(touch).toHaveBeenCalledWith(120, 80);
  } finally {
    drag.dispose();
  }
});
it('drives ordinary forward state and stops when a menu opens, without teleporting', () => {
  const nav = new TapNavigation(scene),
    foot = scene.getMeshByName('playerFoot_tap')!;
  expect(nav.go({ point: { x: 0, y: 0, z: 8 } })).toBe(true);
  nav.tick();
  expect(usePlayerStore().selfPlayer?.move.forward.front).toBe(true);
  expect(foot.position.z).toBe(0);
  useAppStore().menuOpen = true;
  nav.tick();
  expect(nav.state.active).toBe(false);
  expect(usePlayerStore().selfPlayer?.move.forward.isMoving).toBe(false);
});
it('manual keyboard movement cancels a destination instead of fighting its steering', () => {
  const nav = new TapNavigation(scene);
  nav.go({ point: { x: 0, y: 0, z: 8 } });
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
  expect(nav.state.active).toBe(false);
  expect(tapForward(1, 0, Math.PI / 2)).toMatchObject({ front: true, right: false });
});

it('uses a visible machine bound when its hollow center returns only ground triangles', () => {
  const nav = new TapNavigation(scene),
    machine = MeshBuilder.CreateBox('placed-hollow', {}, scene),
    ground = MeshBuilder.CreateGround('ground', {}, scene);
  machine.metadata = { type: 'placedBuilding', buildingId: 'hollow', blueprintId: 'replicator_01' };
  scene.activeCamera = new FreeCamera('view', new Vector3(0, 3, -5), scene);
  vi.spyOn(scene.getEngine(), 'getRenderingCanvasClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 800,
    height: 600,
  } as DOMRect);
  const ordinary = new PickingInfo();
  ordinary.hit = true;
  ordinary.distance = 20;
  ordinary.pickedPoint = new Vector3(0, 0, 20);
  ordinary.pickedMesh = ground;
  const bounds = new PickingInfo();
  bounds.hit = true;
  bounds.distance = 6;
  bounds.pickedMesh = machine;
  vi.spyOn(scene, 'pick').mockReturnValue(ordinary);
  vi.spyOn(scene, 'pickWithBoundingInfo').mockReturnValue(bounds);
  const go = vi.spyOn(nav, 'go').mockReturnValue(true);
  expect(nav.tap(500, 300)).toBe(true);
  expect(go.mock.calls[0][0].buildingId).toBe('hollow');
  expect(go.mock.calls[0][0].point).toBeTruthy();
});
it('does not open a raised machine from beneath its platform', () => {
  const nav = new TapNavigation(scene),
    mesh = MeshBuilder.CreateBox('raised', {}, scene);
  mesh.position.set(6, 5, 0);
  mesh.computeWorldMatrix(true);
  useBuildingStore().placedBuildings.push({
    id: 'raised',
    blueprintId: 'replicator_01',
    position: { x: 6, y: 5, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'tap',
  });
  expect(
    nav.go({
      point: { x: 6, y: 5, z: 0 },
      buildingId: 'raised',
      blueprintId: 'replicator_01',
      mesh,
    })
  ).toBe(true);
  const route = (nav as any).route.points;
  const end = route[route.length - 1];
  scene.getMeshByName('playerFoot_tap')!.position.set(end.x, 0, end.z);
  for (let i = 0; i < route.length + 1; i++) nav.tick();
  expect(useMachineStore().isOpen).toBe(false);
  expect(nav.state.status).toContain('Move closer');
});

it.each(['KeyA', 'KeyW'])(
  'clears navigation directions before %s and leaves no movement after keyup',
  (code) => {
    const player = usePlayerStore(),
      nav = new TapNavigation(scene);
    const manual = (event: KeyboardEvent) => {
      if (event.code !== code) return;
      const forward = { ...player.selfPlayer!.move.forward };
      if (code === 'KeyA') forward.left = event.type === 'keydown';
      else forward.front = event.type === 'keydown';
      player.setForward('tap', forward);
    };
    window.addEventListener('keydown', manual);
    window.addEventListener('keyup', manual);
    try {
      nav.go({ point: { x: 8, y: 0, z: 8 } });
      nav.tick();
      expect(player.selfPlayer?.move.forward).toMatchObject({ front: true, right: true });
      window.dispatchEvent(new KeyboardEvent('keydown', { code }));
      expect(nav.state.active).toBe(false);
      expect(player.selfPlayer?.move.forward).toMatchObject({
        right: false,
        front: code === 'KeyW',
        left: code === 'KeyA',
      });
      window.dispatchEvent(new KeyboardEvent('keyup', { code }));
      expect(player.selfPlayer?.move.forward).toMatchObject({
        front: false,
        back: false,
        left: false,
        right: false,
        isMoving: false,
      });
    } finally {
      window.removeEventListener('keydown', manual);
      window.removeEventListener('keyup', manual);
      nav.dispose();
    }
  }
);
