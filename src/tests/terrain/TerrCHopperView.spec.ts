import { afterEach, expect, it } from 'vitest';
import {
  Matrix,
  Mesh,
  NullEngine,
  PBRMaterial,
  Quaternion,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { newProduction, unitFor } from '@/models/machines/Production';
import { TerrCHopperView } from '@/services/TerrCHopperView';
import { buildTerrCHopperGate } from '@/models/building/TerrCHopperRig';

let engine: NullEngine, scene: Scene;
afterEach(() => {
  scene?.dispose();
  engine?.dispose();
});
function fixture(amount = 8) {
  engine = new NullEngine();
  scene = new Scene(engine);
  const root = new TransformNode('placed_C_root', scene),
    unit = unitFor(newProduction(), 'C');
  root.metadata = { retained: true };
  unit.terrC = {
    position: { x: 0, y: 0, z: 0 },
    work: { x: 0, y: 0, z: 0 },
    trail: [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 5 },
    ],
    cursor: 0,
    phase: 'return',
    yaw: 0,
    route: { position: 0, work: 5, unload: 0 },
    hopper: amount ? { regolith: amount } : {},
  };
  const view = new TerrCHopperView(root);
  const read = () => root.metadata.terrCHopper;
  const frames = (count: number, enabled = true) => {
    for (let i = 0; i < count; i++) view.update(unit, 0.1, enabled);
  };
  return { root, unit, view, read, frames };
}

it('creates the closed rear gate consistently and seats measured 0..8 fill inside the bin', () => {
  const f = fixture(0);
  f.view.update(f.unit, 0);
  const fill = scene.getMeshByName('placed_C_root_hopper_fill')!;
  const hinge = scene.getTransformNodeByName('placed_C_root_hopper_gate_hinge')!;
  expect(scene.meshes).toHaveLength(4);
  expect(hinge.rotation.x).toBe(0);
  expect(scene.getMeshByName('placed_C_root_hopper_gate')!.isEnabled()).toBe(true);
  expect(fill.isEnabled()).toBe(false);
  for (const amount of [1, 4, 8]) {
    f.unit.terrC!.hopper = { regolith: amount };
    f.view.update(f.unit, 0);
    expect(f.read()).toMatchObject({
      amount,
      visualAmount: amount,
      fill: amount / 8,
      pouring: false,
    });
    fill.computeWorldMatrix(true);
    expect(fill.getBoundingInfo().boundingBox.minimumWorld.y).toBeCloseTo(1.1);
    expect(fill.getBoundingInfo().boundingBox.maximumWorld.y).toBeCloseTo(1.1 + (0.4 * amount) / 8);
  }
  expect(scene.meshes.reduce((n, m) => n + m.getTotalVertices(), 0)).toBeLessThan(300);
});

it('counts legacy carried cargo as one unit and clears an absent local rig', () => {
  const f = fixture();
  delete f.unit.terrC!.route;
  delete f.unit.terrC!.hopper;
  f.unit.terrC!.cargo = 'iron_ore';
  f.view.update(f.unit, 0);
  expect(f.read().amount).toBe(1);
  f.view.update(undefined, 0.1);
  expect(f.read()).toMatchObject({ amount: 0, visualAmount: 0, pouring: false });
});

it('consumes only persisted discharge time and stops the bounded shower when the clock stops', () => {
  const f = fixture();
  f.view.update(f.unit, 0);
  f.unit.terrC!.unloading = { elapsed: 0, amount: 8, destination: 'home' };
  f.frames(5);
  expect(f.read().gate).toBe(1);
  expect(f.read().pouring).toBe(false);
  f.unit.terrC!.unloading.elapsed = 1;
  const before = JSON.stringify(f.unit);
  f.frames(4);
  expect(f.read().pouring).toBe(true);
  expect(f.read().visualAmount).toBeGreaterThan(5.3);
  expect((scene.getMeshByName('placed_C_root_hopper_grains') as Mesh).thinInstanceCount).toBe(24);
  f.frames(200);
  expect(f.read()).toMatchObject({ amount: 8, pouring: false });
  expect(f.read().elapsed).toBeCloseTo(1);
  expect(f.read().visualAmount).toBeCloseTo(8 - 8 / 3);
  expect(JSON.stringify(f.unit)).toBe(before);
});

it('pauses without power and closes a blocked gate without releasing held material', () => {
  const f = fixture();
  f.view.update(f.unit, 0);
  f.unit.terrC!.unloading = { elapsed: 0, amount: 8, destination: 'lift' };
  f.frames(5);
  f.unit.terrC!.unloading.elapsed = 1;
  f.frames(3);
  const pausedAmount = f.read().visualAmount,
    elapsed = f.read().elapsed;
  const before = JSON.stringify(f.unit);
  f.frames(20, false);
  expect(f.read()).toMatchObject({
    pouring: false,
    phase: 'paused',
    visualAmount: pausedAmount,
    elapsed,
  });
  expect(JSON.stringify(f.unit)).toBe(before);
  f.unit.terrC!.unloading.blocked = true;
  f.frames(20);
  expect(f.read()).toMatchObject({
    amount: 8,
    visualAmount: pausedAmount,
    pouring: false,
    gate: 0,
    phase: 'blocked',
  });
});

it('finishes a finite accepted shower, empties, and closes before the next departure', () => {
  const f = fixture();
  f.view.update(f.unit, 0);
  f.unit.terrC!.unloading = { elapsed: 0, amount: 8, destination: 'home' };
  f.frames(5);
  f.unit.terrC!.unloading.elapsed = 2;
  f.frames(20);
  expect(f.read().elapsed).toBeCloseTo(2);
  // Simulate the authoritative commit; the view may finish its receipt's bounded tail.
  f.unit.terrC!.hopper = {};
  delete f.unit.terrC!.unloading;
  f.unit.terrC!.phase = 'outbound';
  const committed = JSON.stringify(f.unit);
  f.view.update(f.unit, 0.1);
  expect(f.read().pouring).toBe(true);
  f.frames(40);
  expect(f.read()).toMatchObject({
    amount: 0,
    visualAmount: 0,
    fill: 0,
    pouring: false,
    gate: 0,
    phase: 'idle',
  });
  expect(JSON.stringify(f.unit)).toBe(committed);
});

it('finishes a committed receipt before departure securing instead of pouring after travel resumes', () => {
  const f = fixture();
  f.view.update(f.unit, 0);
  f.unit.terrC!.unloading = { elapsed: 0, amount: 8, destination: 'home' };
  f.frames(5);
  f.unit.terrC!.unloading.elapsed = 2;
  f.frames(20);
  expect(f.read().visualAmount).toBeGreaterThan(0);
  f.unit.terrC!.hopper = {};
  delete f.unit.terrC!.unloading;
  f.unit.terrC!.phase = 'outbound';
  f.unit.terrC!.stowRemaining = 3;
  const committed = JSON.stringify(f.unit);
  f.frames(30);
  expect(f.read()).toMatchObject({ amount: 0, visualAmount: 0, pouring: false, gate: 0 });
  expect(JSON.stringify(f.unit)).toBe(committed);
  delete f.unit.terrC!.stowRemaining;
  f.root.position.z += 2;
  f.frames(30);
  expect(f.read()).toMatchObject({ amount: 0, visualAmount: 0, pouring: false, gate: 0 });
});

it('cancels an uncommitted pour on recall and owns only its three meshes and two materials', () => {
  const f = fixture();
  f.view.update(f.unit, 0);
  f.unit.terrC!.unloading = { elapsed: 1, amount: 4, destination: 'home' };
  f.view.update(f.unit, 0);
  delete f.unit.terrC!.unloading;
  f.frames(20);
  expect(f.read()).toMatchObject({ amount: 8, visualAmount: 8, pouring: false, gate: 0 });
  f.view.dispose();
  f.view.dispose();
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials).toHaveLength(0);
  expect(scene.transformNodes).toEqual([f.root]);
  expect(f.root.metadata).toEqual({ retained: true });
});

it('reuses an instanced model gate and never disposes its shared material', () => {
  engine = new NullEngine();
  scene = new Scene(engine);
  const template = new TransformNode('template', scene),
    root = new TransformNode('placed_C_root', scene);
  const shared = new PBRMaterial('shared_hull', scene);
  const sourceHinge = buildTerrCHopperGate(template, 'template', shared);
  const source = sourceHinge.getChildMeshes(true)[0] as Mesh;
  const hinge = new TransformNode('placed_C_hopper_gate_hinge', scene);
  hinge.parent = root;
  hinge.position.copyFrom(sourceHinge.position);
  const gate = source.createInstance('placed_C_hopper_gate');
  gate.parent = hinge;
  gate.position.copyFrom(source.position);
  const view = new TerrCHopperView(root);
  expect(root.getChildMeshes()).toHaveLength(3);
  view.dispose();
  expect(root.getChildMeshes()).toEqual([gate]);
  expect(gate.isDisposed()).toBe(false);
  expect(scene.materials).toContain(shared);
  expect(hinge.rotation.x).toBe(0);
});

it('keeps the home receiving tray fixed when the excavator moves and respects the original footprint', () => {
  const f = fixture();
  f.view.setHomeReceiver(Vector3.Zero(), Quaternion.Identity());
  const tray = scene.getMeshByName('placed_C_root_home_dock_receiver')!;
  tray.computeWorldMatrix(true);
  const original = tray.getBoundingInfo().boundingBox.minimumWorld.clone();
  const vertices = tray.getVerticesData('position')!;
  for (let i = 0; i < vertices.length; i += 3)
    expect(Math.hypot(vertices[i], vertices[i + 2])).toBeLessThan(2);
  f.root.position.set(20, -3, 15);
  f.root.rotation.y = 1;
  f.view.update(f.unit, 0);
  tray.computeWorldMatrix(true);
  expect(tray.getBoundingInfo().boundingBox.minimumWorld.equalsWithEpsilon(original)).toBe(true);
  f.view.dispose();
  expect(tray.isDisposed()).toBe(true);
});

it('keeps a real landing tray after departure and holds the gate shut during docking', () => {
  const f = fixture();
  const position = new Vector3(3, -8, 20),
    rotation = Quaternion.RotationYawPitchRoll(0.6, 0.1, 0);
  f.view.setLandingReceiver(position, rotation);
  f.unit.terrC!.unloading = { elapsed: 1, amount: 8, destination: 'lift' };
  f.unit.terrC!.stowRemaining = 3;
  f.frames(20);
  expect(f.read()).toMatchObject({ gate: 0, pouring: false, phase: 'docking' });
  const expected = Vector3.TransformCoordinates(
    new Vector3(0.15, 0.2, -1.65),
    Matrix.Compose(Vector3.One(), rotation, position)
  );
  expect(Vector3.Distance(Vector3.FromArray(f.read().receiverWorld), expected)).toBeLessThan(1e-5);
  f.root.position.set(30, 0, 50);
  delete f.unit.terrC!.unloading;
  delete f.unit.terrC!.stowRemaining;
  f.frames(20);
  expect(
    scene.getTransformNodeByName('placed_C_root_landing_dock')!.position.equals(position)
  ).toBe(true);
});
