import { openFactoryRoof } from '@/services/DroneHighlight';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  AbstractMesh,
  FreeCamera,
  MeshBuilder,
  NullEngine,
  Ray,
  Scene,
  Vector3,
} from '@babylonjs/core';
import { arrangeFactory, createPlacedArcology, isFactoryShell } from '@/models/building/Arcology';
import { emptyBays, type BayKind } from '@/models/machines/FactoryBays';
import { FactoryFloor } from '@/models/building/FactoryFloor';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import { newProduction, unitFor } from '@/models/machines/Production';
import { bayZ, millLane } from '@/models/building/FactoryLayout';

let engine: NullEngine, scene: Scene, camera: FreeCamera;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  camera = new FreeCamera('visitor', new Vector3(0, 2, 0), scene);
  camera.minZ = 0.07;
  camera.maxZ = 500;
});
afterEach(() => {
  engine.dispose();
  vi.unstubAllGlobals();
});

it('retains mounted signals outside the collision list when replacing a factory shell', () => {
  const list: AbstractMesh[] = [];
  vi.stubGlobal('collisions', {
    listCollisions: list,
    appendCollisionByMeshes: (parts: AbstractMesh[]) => list.push(...parts),
  });
  const site = createPlacedArcology(scene, 'upgrade', 'industrial_factory', true);
  const shell = site.getChildMeshes(true);
  const post = MeshBuilder.CreateBox('signal-post', {}, scene);
  post.parent = site;
  post.metadata = { machineSignal: 'pole', station: { buildingId: 'upgrade' } };
  post.isPickable = false;
  arrangeFactory(site, [], true);
  expect(shell.some((m) => m.isDisposed())).toBe(true);
  expect(list.length).toBeGreaterThan(0);
  expect(list).not.toContain(post);
  expect(post.isDisposed()).toBe(false);
  expect(post.metadata.station.buildingId).toBe('upgrade');
  arrangeFactory(site, [], false);
  expect(post.isDisposed()).toBe(false);
  expect(post.isPickable).toBe(false);
  expect(list.some((m) => m.isDisposed())).toBe(false);
  site.dispose();
  expect(list).toHaveLength(0);
});

it('leaves six empty footprints, shares fitted geometry and removes only retired colliders', () => {
  const list: AbstractMesh[] = [];
  vi.stubGlobal('collisions', {
    listCollisions: list,
    appendCollisionByMeshes: (parts: AbstractMesh[]) => list.push(...parts),
  });
  const legacy = createPlacedArcology(scene, 'legacy', 'industrial_factory');
  const site = createPlacedArcology(scene, 'new', 'industrial_factory', true);
  const intersects = (root: typeof site, x: number, z: number) => {
    const ray = new Ray(new Vector3(0, 0.61, z), new Vector3(Math.sign(x), 0, 0), Math.abs(x));
    return root.getChildMeshes().some((m) => {
      m.computeWorldMatrix(true);
      return ray.intersectsMesh(m).hit;
    });
  };
  expect(intersects(legacy, millLane, bayZ[0])).toBe(true);
  for (const x of [-millLane, millLane])
    for (const z of bayZ) expect(intersects(site, x, z)).toBe(false);
  const cell = (kind: BayKind) => ({ kind, batches: 0, progress: 0 });
  const line = [
    cell('mill'),
    cell('press'),
    cell('assembler'),
    cell('mill'),
    cell('press'),
    cell('assembler'),
  ];
  arrangeFactory(site, line);
  camera.position.z = 32;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(list.every((m) => !m.isVisible && m.isEnabled() && m.checkCollisions)).toBe(true);
  camera.position.z = 0;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(list.every((m) => m.isVisible)).toBe(true);
  const fitted = list.slice();
  expect(list.length).toBeGreaterThan(0);
  expect(list.length).toBeLessThanOrEqual(42);
  expect(list.every((m) => m.isPickable && m.receiveShadows && m.checkCollisions)).toBe(true);
  for (const x of [-millLane, millLane])
    for (const z of bayZ) expect(intersects(site, x, z)).toBe(true);
  for (const part of list.slice(0, list.length / 2))
    expect(list.some((other) => other.geometry === part.geometry && other !== part)).toBe(true);
  arrangeFactory(
    site,
    line.map((b) => ({ ...b, progress: 4 }))
  );
  expect(list.map((m) => m.uniqueId)).toEqual(fitted.map((m) => m.uniqueId));
  arrangeFactory(site, [null, ...line.slice(1)]);
  expect(intersects(site, -millLane, bayZ[0])).toBe(false);
  expect(list.some((m) => m.isDisposed())).toBe(false);
  expect(list.length).toBeLessThan(fitted.length);
  site.dispose();
  expect(list).toHaveLength(0);
  expect(intersects(legacy, millLane, bayZ[0])).toBe(true);
});

it('culls the exterior only while inside a sealed rotated room and restores the shadow frustum', () => {
  const site = createPlacedArcology(scene, 'factory', 'industrial_factory', true);
  site.position.set(45, 35, -63);
  site.rotation.y = Math.PI / 2;
  const outside = MeshBuilder.CreateBox('distant', {}, scene);
  outside.position.copyFrom(site.position).addInPlaceFromFloats(45, 2, 0);
  const visible = (z: number) => {
    camera.position.copyFrom(site.position).addInPlaceFromFloats(z, 2, 0);
    camera.setTarget(outside.position);
    scene.render();
    expect(scene.frustumPlanes[1].dotCoordinate(camera.globalPosition)).toBeGreaterThan(470);
    return scene.getActiveMeshes().contains(outside);
  };
  expect(visible(0)).toBe(false);
  expect(visible(2.1)).toBe(true);
  expect(visible(10)).toBe(true);
  site.dispose();
  expect(visible(0)).toBe(true);
});

it('displays a blocked load behind its inlet and clears both without replacing the conveyor', () => {
  const site = createPlacedArcology(scene, 'queues', 'industrial_factory', true);
  const floor = new FactoryFloor(site);
  const state = newProduction();
  const unit = unitFor(state, 'queues');
  unit.bays = emptyBays();
  unit.bays[0] = { kind: 'mill', progress: 0, batches: 1 };
  unit.bays[1] = { kind: 'press', progress: 0, batches: 1, off: true, received: { iron: 2 } };
  unit.belts = [{ from: 0, to: 1, item: 'iron', cargo: { progress: 1, quantity: 1 } }];
  dispatchFactoryEnergy(
    state,
    [{ id: 'queues', blueprintId: 'industrial_factory_01', factoryLayout: 1 }],
    {}
  );
  floor.sync(unit);
  const inlet = site.getChildMeshes().find((m) => m.metadata?.inlet);
  const load = site.getChildMeshes().find((m) => m.metadata?.internalLoad);
  const frame = site.getChildMeshes().find((m) => m.metadata?.internalConveyor);
  if (!inlet || !load || !frame) throw Error('Missing conveyor components');
  expect(inlet.metadata.quantity).toBe(2);
  expect(load.metadata.quantity).toBe(1);
  expect(Vector3.Distance(inlet.position, load.position)).toBeCloseTo(0.54);
  const position = load.position.clone();
  floor.animate(1);
  expect(load.position.equals(position)).toBe(true);
  delete unit.bays[1].received;
  delete unit.belts[0].cargo;
  floor.sync(unit);
  expect(load.isEnabled() || inlet.isEnabled()).toBe(false);
  expect(frame.isDisposed()).toBe(false);
  unit.belts = [];
  floor.sync(unit);
  expect([frame, inlet, load].every((m) => m.isDisposed())).toBe(true);
});

it('opens only the selected factory at long range and shares one visual inlet across a merge', async () => {
  const { openFactoryRoof, droneGlow } = await import('@/services/DroneHighlight');
  const root = createPlacedArcology(scene, 'placed_cut', 'industrial_factory', true);
  root.metadata = { ...root.metadata, buildingId: 'cut' };
  for (const m of root.getChildMeshes()) m.metadata = { ...m.metadata, buildingId: 'cut' };
  const floor = new FactoryFloor(root);
  const unit = unitFor(newProduction(), 'cut');
  unit.bays = emptyBays();
  unit.bays[0] = { kind: 'mill', progress: 0, batches: 1 };
  unit.bays[1] = { kind: 'press', progress: 0, batches: 1, received: { iron: 1 } };
  unit.belts = [
    { from: 0, to: 1, item: 'iron' },
    { from: -1, to: 1, item: 'iron' },
  ];
  floor.sync(unit);
  camera.position.set(0, 44, -5);
  camera.setTarget(Vector3.Zero());
  scene.render();
  const inlet = root.getChildMeshes().filter((m) => m.metadata?.inlet);
  expect(inlet).toHaveLength(1);
  expect(inlet[0].isVisible).toBe(false);
  const close = openFactoryRoof(scene, 'cut');
  scene.render();
  expect(inlet[0].isVisible).toBe(true);
  expect(scene.getMeshByName('drone-cutaway')?.isPickable).toBe(false);
  const end = droneGlow(scene, 'cut', 0);
  expect(scene.getMeshByName('drone-glow')?.parent?.metadata?.factoryBay).toBe(0);
  end?.();
  close();
  scene.render();
  expect(inlet[0].isVisible).toBe(false);
  expect(scene.getMeshByName('drone-cutaway')).toBeNull();
  expect(scene.getMeshByName('drone-glow')).toBeNull();
});

it('keeps a live cutaway open across paid shell replacements and restores the latest shell', async () => {
  const id = 'e2e_industrial_factory_01_growing';
  const root = createPlacedArcology(scene, 'placed_' + id, 'industrial_factory', true);
  root.metadata = { ...root.metadata, buildingId: id };
  for (const m of root.getChildMeshes()) m.metadata = { ...m.metadata, buildingId: id };
  const close = openFactoryRoof(scene, id);
  const bays = emptyBays(2);
  bays[8] = { kind: 'press', progress: 0, batches: 0 };
  arrangeFactory(root, bays, 2);
  await new Promise((resolve) => setTimeout(resolve, 0));
  const shells = root.getChildMeshes(true).filter(isFactoryShell);
  const machines = root.getChildMeshes().filter((m) => m.metadata?.factoryBay === 8);
  expect(machines.length).toBeGreaterThan(0);
  expect(machines.every((m) => m.isVisible)).toBe(true);
  expect(shells.length).toBeGreaterThan(0);
  expect(shells.every((m) => !m.isVisible)).toBe(true);
  expect(scene.meshes.some((m) => m.name === 'drone-cutaway' && !m.isDisposed())).toBe(true);
  close();
  expect(shells.every((m) => m.isVisible)).toBe(true);
  expect(scene.meshes.some((m) => m.name === 'drone-cutaway')).toBe(false);
});

it('restores equipment when walking into the outer wing of the largest supported floor', () => {
  const root = createPlacedArcology(scene, 'placed_wide', 'industrial_factory', true);
  const unit = unitFor(newProduction(), 'wide');
  unit.expanded = 8;
  unit.bays = emptyBays(8);
  unit.bays[63] = { kind: 'press', batches: 0, progress: 0 };
  new FactoryFloor(root).sync(unit);
  const parts = root.getChildMeshes().filter((m) => m.metadata?.factoryBay === 63);
  expect(parts.length).toBeGreaterThan(0);
  camera.position.set(60, 2, 0);
  camera.setTarget(Vector3.Zero());
  scene.render();
  expect(parts.every((m) => !m.isVisible)).toBe(true);
  camera.position.set(21.36, 2, 0);
  camera.setTarget(new Vector3(21.36, 2, -3.4));
  scene.render();
  expect(parts.every((m) => m.isVisible && m.checkCollisions)).toBe(true);
});
