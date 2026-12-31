import { obstacles } from '@/services/DistrictObstacles';
import { NullEngine, Quaternion, Scene, Vector3, VertexBuffer } from '@babylonjs/core';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createProceduralBuilding } from '@/models/building/ProceduralBuildingBuilder';
import { posePrintArm, printArmFor } from '@/models/building/ProductionRig';
import { processorWorkEligible } from '@/services/MachineActivity';
import { createPrintedItem, revealPrintedLayers } from '@/services/PrintedItem';
import { productionAnimator } from '@/services/ProductionAnimation';
import type { ProductionUnit } from '@/models/machines/Production';
let engine: NullEngine, scene: Scene;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

it('keeps the nozzle on the print layer across the complete reachable work bed', () => {
  const root = createProceduralBuilding('replicator', 'placed_printer', scene);
  const rig = printArmFor(root)!;
  expect(rig).toBeTruthy();
  for (const x of [0.048, 0.248, 0.448])
    for (const z of [-0.2, 0, 0.2])
      for (const y of [0.956, 1.15, 1.376]) {
        const target = new Vector3(x, y, z);
        posePrintArm(rig, target, 1, true);
        rig.wrist.computeWorldMatrix(true);
        const tip = Vector3.TransformCoordinates(
          new Vector3(0, -0.33, 0),
          rig.wrist.getWorldMatrix()
        );
        expect(Vector3.Distance(tip, target)).toBeLessThan(0.001);
      }
  posePrintArm(rig, new Vector3(0.248, 1.1, 0), 2, false);
  expect(rig.sparks.isEnabled()).toBe(false);
  expect(rig.sparks.metadata.decorative).toBe(true);
});

it('requires a live committed batch, available stock and space before showing processor work', () => {
  const unit: ProductionUnit = {
    stock: { iron: 3 },
    recipeId: 'craft_wire',
    batches: 2,
    progress: 4,
    status: 'Processing',
  };
  // Use the actual registry recipe and its input quantities.
  expect(processorWorkEligible(unit, 100)).toBe(true);
  const patches: Partial<ProductionUnit>[] = [
    { batches: 0 },
    { queueSlot: -1 },
    { status: 'Waiting for ingredients' },
    { stock: {} },
    { stock: { iron: 64 } },
  ];
  for (const patch of patches) {
    expect(processorWorkEligible({ ...unit, ...patch }, 100)).toBe(false);
  }
});

it('normalizes a real item model and clips the layers in the rotated building frame', async () => {
  const parent = createProceduralBuilding('water_extractor', 'well', scene);
  parent.position.set(14, 8, -6);
  parent.rotation.y = 0.7;
  parent.rotation.z = 0.1;
  const model = await createPrintedItem('wire', scene);
  expect(model.metadata.fallback).toBe(false);
  expect(Math.max(model.metadata.width, model.metadata.depth, model.metadata.height)).toBeCloseTo(
    0.42
  );
  model.parent = parent;
  model.position.set(0.248, 0.94, 0);
  const height = model.metadata.height / 2;
  revealPrintedLayers(model, height);
  const point = Vector3.TransformCoordinates(new Vector3(0, height, 0), model.getWorldMatrix());
  const material = model.getChildMeshes()[0].material!;
  expect(Math.abs(material.clipPlane!.signedDistanceTo(point))).toBeLessThan(0.001);
  expect(model.getChildMeshes().every((m) => !m.isPickable && !m.checkCollisions)).toBe(true);
  const materials = model.getChildMeshes().map((m) => m.material);
  model.dispose(false);
  expect(scene.materials.some((m) => materials.includes(m))).toBe(false);
});

it('freezes mechanical movement and removes working effects when paused, and releases print previews', async () => {
  const root = createProceduralBuilding('replicator', 'placed_printer', scene);
  const animator = productionAnimator(scene);
  const site = { id: 'printer', blueprintId: 'replicator_01', position: { x: 0, y: 0, z: 0 } };
  const unit: ProductionUnit = {
    stock: { iron: 3 },
    recipeId: 'craft_wire',
    batches: 2,
    progress: 8,
    status: 'Processing',
  };
  animator.update(site, unit, { state: 'active', rate: 1 }, 0.1);
  await new Promise((resolve) => setTimeout(resolve, 100));
  animator.update(site, unit, { state: 'active', rate: 1 }, 0.1);
  const rig = printArmFor(root)!;
  const phase = rig.root.metadata.mechanismPhase;
  expect(rig.sparks.isEnabled()).toBe(true);
  animator.update(site, unit, { state: 'paused', rate: 0 }, 1);
  expect(rig.root.metadata.mechanismPhase).toBe(phase);
  expect(rig.sparks.isEnabled()).toBe(false);
  expect(scene.getTransformNodeByName('print_preview_wire')).toBeTruthy();
  animator.retain(new Set());
  expect(scene.getTransformNodeByName('print_preview_wire')).toBeNull();
  animator.dispose();
});

it('parks a rebound glTF-style arm over the same bed as the procedural preview', () => {
  const authored = createProceduralBuilding('replicator', 'export', scene);
  const imported = authored.clone('asset-preview', null, false)!;
  for (const mesh of imported.getChildMeshes())
    if (mesh.name.endsWith('_print_sparks')) mesh.dispose();
  const rig = printArmFor(imported)!;
  rig.wrist.computeWorldMatrix(true);
  const tip = Vector3.TransformCoordinates(new Vector3(0, -0.33, 0), rig.wrist.getWorldMatrix());
  expect(Vector3.Distance(tip, new Vector3(0.248, 1.17, 0))).toBeLessThan(0.001);
  expect(rig.sparks.isEnabled()).toBe(false);
});

it('shows a finished miniature, replaces recipes and cleans up a pending preview on removal', async () => {
  createProceduralBuilding('replicator', 'placed_printer', scene);
  const animator = productionAnimator(scene);
  const site = { id: 'printer', blueprintId: 'replicator_01', position: { x: 0, y: 0, z: 0 } };
  const unit: ProductionUnit = {
    stock: { wire: 3 },
    recipeId: 'craft_wire',
    batches: 0,
    progress: 0,
    status: 'Batch order complete',
  };
  animator.update(site, unit, { state: 'idle', rate: 0 }, 0.1);
  await new Promise((resolve) => setTimeout(resolve, 100));
  animator.update(site, unit, { state: 'idle', rate: 0 }, 0.1);
  const complete = scene.getTransformNodeByName('print_preview_wire')!;
  expect(complete.isEnabled()).toBe(true);
  expect(
    printArmFor(scene.getTransformNodeByName('placed_printer_root')!)!.root.metadata.printFraction
  ).toBe(1);
  animator.update(
    site,
    { ...unit, recipeId: 'craft_maintenance_kit', batches: 1, status: 'Processing' },
    { state: 'active', rate: 1 },
    0.1
  );
  expect(complete.isDisposed()).toBe(true);
  animator.retain(new Set());
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(scene.getTransformNodeByName('print_preview_maintenance_kit')).toBeNull();
  animator.dispose();
});

it('keeps the rotating refinery agitator inside its navigation collision envelope', () => {
  const root = createProceduralBuilding('refinery', 'placed_refinery', scene);
  const position = { x: 17, y: 14, z: -6 };
  const rotation = Quaternion.FromEulerAngles(0, 0.73, 0);
  root.position.copyFromFloats(position.x, position.y, position.z);
  root.rotationQuaternion = rotation;
  const [body] = obstacles([
    {
      id: 'refinery',
      blueprintId: 'refinery_01',
      position,
      rotation,
      placedByPlayerId: 'animation-test',
    },
  ]);
  const drive = scene.getTransformNodeByName('placed_refinery_refinery_drive')!;
  for (let i = 0; i < 8; i++) {
    drive.rotation.y = (i * Math.PI) / 4;
    for (const mesh of drive.getChildMeshes()) {
      const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      const matrix = mesh.computeWorldMatrix(true);
      for (let j = 0; j < positions.length; j += 3) {
        const v = Vector3.TransformCoordinates(Vector3.FromArray(positions, j), matrix);
        const dx = v.x - body.x,
          dz = v.z - body.z;
        expect(Math.abs(dx * Math.cos(body.yaw) - dz * Math.sin(body.yaw))).toBeLessThanOrEqual(
          body.halfX
        );
        expect(Math.abs(dx * Math.sin(body.yaw) + dz * Math.cos(body.yaw))).toBeLessThanOrEqual(
          body.halfZ
        );
        expect(v.y).toBeLessThanOrEqual(body.top);
        expect(v.y).toBeGreaterThanOrEqual(body.bottom);
      }
    }
  }
});
