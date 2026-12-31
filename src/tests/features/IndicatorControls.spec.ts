import '@/stores/terrainStore';
import { NullEngine, Scene, MeshBuilder, TransformNode, Quaternion } from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, it, expect } from 'vitest';
import { MachinePad, useMachineControlsStore } from '@/stores/machineControlsStore';
import { signalMount } from '@/services/SignalMount';
import { indicatorStats } from '@/models/machines/IndicatorStats';
import { newProduction, unitFor } from '@/models/machines/Production';

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

it('persists swaps and disabled shortcuts and ignores movement keys', async () => {
  const controls = useMachineControlsStore();
  expect(controls.lookup('key', 'F')).toBe('F');
  expect(controls.lookup('pad', 'X')).toBe('E');
  expect(controls.lookup('key', 'Q')).toBe('Power');
  await controls.assign('key', 'E', 'F');
  expect(controls.lookup('key', 'E')).toBe('F');
  await controls.assign('key', 'E', 'W');
  expect(controls.lookup('key', 'F')).toBe('E');
  await controls.assign('key', 'F', '');
  await controls.assign('pad', 'Power', 'RB');
  setActivePinia(createPinia());
  const restored = useMachineControlsStore();
  expect(restored.lookup('key', 'E')).toBeUndefined();
  expect(restored.lookup('pad', 'RB')).toBe('Power');
  await restored.reset();
  expect(restored.lookup('key', 'F')).toBe('F');
  expect(restored.lookup('pad', 'RB')).toBeUndefined();
});

it('consumes one press only, including held buttons on connect and reconnect', () => {
  const pad = new MachinePad();
  const sample = (pressed: boolean) =>
    pad.sample([
      {
        mapping: 'standard',
        index: 1,
        connected: true,
        buttons: [{ pressed }],
      } as unknown as Gamepad,
    ]);
  expect(sample(true).press).toBeUndefined();
  sample(false);
  expect(sample(true).press).toBe('A');
  expect(sample(true).press).toBeUndefined();
  expect(pad.sample([null]).connected).toBe(false);
  expect(sample(true).press).toBeUndefined();
});

it('mounts a pole on the rotated bench casing, clear of the raised arm', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const root = new TransformNode('placed_bench_root', scene);
    root.rotationQuaternion = Quaternion.RotationYawPitchRoll(0.74, 0.11, 0.09);
    root.position.set(52, 7, -20);
    const casing = MeshBuilder.CreateBox('bench', { width: 2, depth: 1.4, height: 1 }, scene);
    casing.parent = root;
    casing.position.y = 0.5;
    casing.metadata = { buildingId: 'bench' };
    const arm = MeshBuilder.CreateBox('arm', { width: 0.4, height: 2, depth: 0.3 }, scene);
    arm.parent = root;
    arm.position.y = 2;
    arm.metadata = casing.metadata;
    const anchor = signalMount(root, 'replicator_01');
    expect(anchor?.seat.y).toBeCloseTo(0.975);
    expect(Math.abs(anchor?.seat.x ?? 0)).toBeGreaterThan(0.7);
    expect(Math.abs(anchor?.seat.z ?? 0)).toBeGreaterThan(0.45);
    expect(anchor?.rise).toBeGreaterThan(2);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('reports current stock, planned batches, condition and actual standby demand', () => {
  const site = { id: 'b', blueprintId: 'replicator_01', position: { x: 0, y: 0, z: 0 } };
  const data = newProduction();
  Object.assign(unitFor(data, 'b'), { stock: { regolith: 2, iron: 4 }, condition: 67, batches: 3 });
  const stats = indicatorStats(
    {
      sites: [site],
      data,
      circuits: new Map(),
      disabled: { b: true },
      level: 1,
      efficiency: 1,
      stored: {},
    },
    site
  );
  expect(stats.map((s) => s.value)).toEqual(['6 / 64', '3', '67%', '0 kW']);
});
