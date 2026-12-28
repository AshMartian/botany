import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Mesh, NullEngine, Quaternion, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { addEntranceAnchor, entranceMarkers } from '@/models/navigation/EntranceMarkers';
import WorldManager from '@/models/terrain/WorldManager';
import { createPlacedHabitat } from '@/models/building/HabitatLOD';
import { createPlacedArcology } from '@/models/building/Arcology';

describe('actual entrance marker ownership', () => {
  let engine: NullEngine;
  let scene: Scene;
  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
    WorldManager.setGlobalPlayerPosition(new Vector3(9000, 0, 4608));
  });
  afterEach(() => {
    scene.dispose();
    engine.dispose();
  });

  it('uses a rotated real threshold rather than the building centre', () => {
    const root = new TransformNode('placed_home_root', scene);
    root.position.set(10, 2, 20);
    root.rotationQuaternion = Quaternion.RotationAxis(Vector3.Up(), Math.PI / 2);
    addEntranceAnchor(root, 'placed_home', { x: 0, y: 0.36, z: 3.54 }, 'Habitat entrance');
    const [target] = entranceMarkers(scene).targets();
    expect(target.label).toBe('Habitat entrance');
    expect(target.point.x).toBeCloseTo(9013.54);
    expect(target.point.z).toBeCloseTo(4628);
    expect(target.point.x).not.toBe(9010);
  });

  it('preserves canonical threshold position when the world origin rebases', () => {
    const root = new TransformNode('placed_home_root', scene);
    root.position.set(10, 0, 20);
    addEntranceAnchor(root, 'placed_home', { x: 0, y: 0.36, z: 3.54 }, 'Habitat entrance');
    const before = entranceMarkers(scene).targets()[0].point;
    WorldManager.setGlobalPlayerPosition(new Vector3(9005, 0, 4615));
    root.position.set(5, 0, 13);
    expect(entranceMarkers(scene).targets()[0].point).toEqual(before);
  });

  it('does not move the anchor when animated leaves move or detail LOD is removed', () => {
    const root = new TransformNode('placed_factory_root', scene);
    addEntranceAnchor(root, 'placed_factory', { x: 0, y: 0, z: 5.4 }, 'Factory airlock');
    const panel = new TransformNode('placed_factory_airlock_1', scene);
    panel.parent = root;
    const detail = new Mesh('factory detail', scene);
    detail.parent = root;
    detail.metadata = { airlockDoor: true };
    const before = entranceMarkers(scene).targets();
    panel.position.x = 1.54;
    detail.dispose();
    expect(entranceMarkers(scene).targets()).toEqual(before);
  });

  it('excludes previews and removes disposed building anchors without another scan', () => {
    const root = new TransformNode('placed_home_root', scene);
    const registry = entranceMarkers(scene);
    const ghost = new TransformNode('ghost_home_root', scene);
    expect(addEntranceAnchor(ghost, 'ghost_home', { x: 0, y: 0, z: 3.54 }, 'Preview')).toBeNull();
    addEntranceAnchor(root, 'placed_home', { x: 0, y: 0, z: 3.54 }, 'Entrance');
    expect(registry.targets()).toHaveLength(1);
    root.dispose();
    expect(registry.targets()).toHaveLength(0);
    scene.dispose();
    expect(registry.targets()).toHaveLength(0);
  });

  it('discovers legacy detector positions but ignores unmarked decorative door leaves', () => {
    const detector = new Mesh('Door_detected.001', scene);
    detector.position.set(4, 0, 6);
    detector.isVisible = false;
    const leaf = new Mesh('Door_left.001', scene);
    leaf.position.set(400, 0, 600);
    const registry = entranceMarkers(scene);
    expect(registry.targets()).toHaveLength(1);
    expect(registry.targets()[0].point).toEqual({ x: 9004, z: 4614 });
    detector.dispose();
    expect(registry.targets()).toHaveLength(0);
  });

  it('tracks a legacy detector added after the registry without a rescan', async () => {
    const registry = entranceMarkers(scene);
    expect(registry.targets()).toHaveLength(0);
    const detector = new Mesh('Door_detected.002', scene);
    detector.position.set(7, 0, 9);
    // Babylon deliberately emits mesh-added on SetImmediate, after construction finishes.
    await vi.waitFor(() => expect(registry.targets()[0]?.point).toEqual({ x: 9007, z: 4617 }));
    detector.dispose();
    expect(registry.targets()).toHaveLength(0);
  });

  it('registers actual placed habitat, commons, tower and factory thresholds before detail LOD', () => {
    createPlacedHabitat(scene, 'habitat_dome', 'placed_actual_home');
    createPlacedHabitat(scene, 'commons', 'placed_actual_commons');
    createPlacedArcology(scene, 'placed_actual_tower', 'residential_tower');
    createPlacedArcology(scene, 'placed_actual_factory', 'industrial_factory');
    const targets = entranceMarkers(scene).targets();
    expect(targets).toHaveLength(4);
    const byLabel = new Map(targets.map((target) => [target.label, target.point]));
    expect(byLabel.get('Habitat entrance')?.z).toBeCloseTo(4611.54);
    expect(byLabel.get('Commons entrance')?.z).toBeCloseTo(4611.54);
    expect(byLabel.get('Tower airlock')?.z).toBeCloseTo(4612.05);
    expect(byLabel.get('Factory airlock')?.z).toBeCloseTo(4613.4);
    for (const target of targets) expect(target.point.x).toBeCloseTo(9000);
  });

  it.each(['north', 'south'] as const)(
    'transforms an actual threshold through the %s chart',
    (chart) => {
      const point = chart === 'north' ? new Vector3(100, 0, 30) : new Vector3(100, 0, 9186);
      WorldManager.setGlobalPlayerPosition(point);
      const root = new TransformNode('placed_cap_home_root', scene);
      root.position.set(4, 0, 6);
      addEntranceAnchor(root, 'placed_cap_home', { x: 0, y: 0.36, z: 3.54 }, 'Cap entrance');
      const expected = WorldManager.toGlobal(new Vector3(4, 0.36, 9.54));
      const [target] = entranceMarkers(scene).targets();
      expect(target.point.x).toBeCloseTo(expected.x);
      expect(target.point.z).toBeCloseTo(expected.z);
    }
  );
});
