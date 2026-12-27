import { expect, it } from 'vitest';
import { FreeCamera, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { CORE, planIssue, presetPlan, snapshotPlan } from '@/models/building/FloorPlan';
import { createPlacedHabitat, isHabitatGlazed } from '@/models/building/HabitatLOD';
import { bayAt, firstInterior } from '@/models/building/InteriorLayout';
import { modularTower } from '@/models/building/ModularTower';
import { refitRoom } from '@/models/building/ResidentRooms';
import { openResidence } from '@/services/ResidentCutaway';
import { hasCutaway } from '@/models/building/FactoryVisibility';

it('refits a custom room without losing the bought footprint, other furnishings or partitions', () => {
  const plan = presetPlan();
  plan.interiors = { 1: firstInterior(plan.floors[1]) };
  const before = snapshotPlan(plan);
  const next = refitRoom(plan, 1, 6, 'G');
  if (!next?.interiors) throw Error('No new room');
  expect(plan).toEqual(before);
  expect(planIssue(next)).toBe('');
  expect(next.floors[1][6]).toBe('G');
  expect(next.floors[0]).toEqual(plan.floors[0]);
  expect(next.interiors[1].walls).toEqual(plan.interiors[1].walls);
  expect(next.interiors[1].items.filter((i) => bayAt(i) !== 6)).toEqual(
    plan.interiors[1].items.filter((i) => bayAt(i) !== 6)
  );
  expect(next.interiors[1].items.filter((i) => bayAt(i) === 6)).toHaveLength(3);
  for (const index of [CORE, 0, -1, 42]) expect(refitRoom(plan, 0, index, 'W')).toBeUndefined();
  expect(refitRoom(plan, 0, 6, 'L')?.interiors).toEqual(plan.interiors);
});

it('isolates any built storey at the drone target, then restores the original geometry and visibility', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const plan = presetPlan('Spire');
    const root = modularTower(scene, 'placed_test', plan);
    root.position.set(27, 5, 8);
    root.rotation.y = Math.PI / 2;
    const original = root.getChildMeshes().map((m) => [m, m.isVisible, m.checkCollisions]);
    const count = scene.materials.length;
    for (const level of [0, 4]) {
      const floor = plan.floors[level];
      const cut = openResidence(scene, 'test', level, floor);
      if (!cut) throw Error('No tower cutaway');
      expect(hasCutaway(root)).toBe(true);
      expect(Object.keys(cut.meshes)).toHaveLength(floor.replaceAll(/[.C]/g, '').length);
      expect(cut.meshes[CORE]).toBeUndefined();
      const pieces = root.getChildMeshes().filter((m) => m.name === 'resident-cutaway');
      expect(pieces.length).toBeGreaterThan(5);
      for (const m of pieces) {
        expect(m.isPickable || m.checkCollisions).toBe(false);
        const xyz = m.getVerticesData('position');
        if (!xyz) throw Error('No vertices');
        for (const i of m.getIndices() ?? []) {
          const y = xyz[i * 3 + 1];
          if (y < -0.19 || y > 2.19) throw Error('Wrong level at ' + y);
        }
      }
      cut.dispose();
      expect(hasCutaway(root)).toBe(false);
      expect(scene.materials.length).toBe(count);
      expect(root.getChildMeshes().map((m) => [m, m.isVisible, m.checkCollisions])).toEqual(
        original
      );
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('opens only the edited dome at distance, with live furniture in each bay, then releases the LOD', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    scene.activeCamera = new FreeCamera('camera', new Vector3(0, 50, 0), scene);
    createPlacedHabitat(scene, 'habitat_dome', 'placed_a');
    createPlacedHabitat(scene, 'habitat_dome', 'placed_b');
    const cut = openResidence(scene, 'a');
    if (!cut) throw Error('No dome cutaway');
    const current = scene.getTransformNodeByName('placed_a_root');
    const adjacent = scene.getTransformNodeByName('placed_b_root');
    if (!current || !adjacent) throw Error('Missing habitat roots');
    expect(hasCutaway(current)).toBe(true);
    expect(hasCutaway(adjacent)).toBe(false);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(isHabitatGlazed(scene, 'a')).toBe(false);
    expect(isHabitatGlazed(scene, 'b')).toBe(true);
    for (let i = 0; i < 4; i++)
      expect(cut.meshes[i].some((m) => m.isVisible && m.metadata.bayIndex === i)).toBe(true);
    cut.dispose();
    expect(hasCutaway(current)).toBe(false);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(isHabitatGlazed(scene, 'a')).toBe(true);
    expect(scene.getMeshByName('resident-cutaway')).toBeNull();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
