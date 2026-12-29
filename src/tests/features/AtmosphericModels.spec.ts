import { afterEach, beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, PBRMaterial, Quaternion, Scene, Vector3, VertexBuffer } from '@babylonjs/core';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { createBuildingModel } from '@/models/building/BuildingModel';
import { createProceduralBuilding } from '@/models/building/ProceduralBuildingBuilder';
import { PROCESS_PLANT_IDS, terrRole } from '@/models/machines/Fleet';
import {
  getMachineDemandKw,
  getMachineInternalPowerKw,
  MachineRegistry,
} from '@/models/machines/MachineSDK';
import { planConstruction } from '@/models/machines/Progression';
import { obstacles } from '@/services/DistrictObstacles';
import type { PlacedBuildingData } from '@/stores/buildingStore';

function required<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) throw Error('Required catalog or mesh data missing.');
  return value;
}

let engine: NullEngine;
let scene: Scene;
beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

it.each(PROCESS_PLANT_IDS)(
  'registers %s as paid standalone process infrastructure with external power',
  (id) => {
    const blueprint = required(BuildRegistry.getById(id));
    const machine = required(MachineRegistry.get(id));
    expect(blueprint.proceduralPreset).toBe(id.replace('_01', ''));
    expect(blueprint.category).toBe('colony');
    expect(blueprint.tier).toBe(2);
    expect(blueprint.prefabPath).toBe('');
    expect(terrRole(id)).toBeUndefined();
    expect(blueprint.footprintRadius).toBe(2.4);
    expect(blueprint.resourceCost).toEqual(
      id === 'moxie_01'
        ? { Iron: 6, Silicon: 3, Wire: 4, 'Power Core': 1 }
        : { Iron: 8, Silicon: 4, Wire: 4, 'Power Core': 2 }
    );
    expect(getMachineDemandKw(machine)).toBe(id === 'moxie_01' ? 8 : 18);
    expect(blueprint.powerDrawKw).toBe(getMachineDemandKw(machine));
    expect(getMachineInternalPowerKw(machine)).toBe(0);
    expect(machine.ports).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'powerIn', type: 'power', direction: 'in' }),
        expect.objectContaining({ id: 'itemIn', type: 'item', direction: 'in' }),
        expect.objectContaining({ id: 'itemOut', type: 'item', direction: 'out' }),
        expect.objectContaining({ id: 'oxygenOut', type: 'fluid', direction: 'out' }),
        expect.objectContaining({ id: 'dataBus', type: 'data' }),
      ])
    );
    expect(machine.ports.some((p) => p.id === 'waterIn')).toBe(id === 'sabatier_01');
    if (id === 'sabatier_01')
      expect(machine.ports.find((p) => p.id === 'waterIn')).toMatchObject({
        type: 'item',
        direction: 'in',
      });
    expect(machine.ports.some((p) => p.id === 'methaneOut')).toBe(id === 'sabatier_01');
    expect(machine.widgets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: 'status-banner' }),
        expect.objectContaining({ type: 'power-grid-panel' }),
        expect.objectContaining({ type: 'automation-ports' }),
        expect.objectContaining({
          type: 'action-buttons',
          actions: expect.arrayContaining([
            expect.objectContaining({ id: 'toggle-power' }),
            expect.objectContaining({ id: 'dismantle' }),
          ]),
        }),
      ])
    );
    // An unfunded advanced plant expands through real ore/components, with no self dependency.
    const plan = planConstruction(id, {});
    expect(plan.gather['Iron Ore']).toBeGreaterThan(0);
    expect(plan.gather['Silica Ore']).toBeGreaterThan(0);
    expect(plan.gather.Water).toBeUndefined();
    for (const step of plan.steps) {
      const recipe = required(CraftingRegistry.getById(step.recipeId));
      expect(recipe.retired).toBeUndefined();
      expect(recipe.level ?? 1).toBe(1);
      expect(
        recipe.requiresBuildingId === undefined || ['replicator_01','refinery_01'].includes(recipe.requiresBuildingId)
      ).toBe(true);
    }
  }
);

it.each(['moxie', 'sabatier', 'refinery'] as const)(
  'builds a finite, indexed %s model inside its support footprint',
  (preset) => {
    const root = createProceduralBuilding(preset, preset, scene);
    const meshes = root.getChildMeshes();
    expect(meshes.length).toBeGreaterThan(0);
    expect(meshes.length).toBeLessThanOrEqual(6);
    let triangles = 0;
    let bottom = Infinity;
    let top = -Infinity;
    let radius = 0;
    for (const mesh of meshes) {
      const positions = required(mesh.getVerticesData(VertexBuffer.PositionKind));
      const normals = required(mesh.getVerticesData(VertexBuffer.NormalKind));
      const uv = required(mesh.getVerticesData(VertexBuffer.UVKind));
      const indices = required(mesh.getIndices());
      expect(mesh.material).toBeInstanceOf(PBRMaterial);
      expect(positions.length).toBeGreaterThan(0);
      expect(positions.every(Number.isFinite)).toBe(true);
      expect(normals.length).toBe(positions.length);
      expect(normals.every(Number.isFinite)).toBe(true);
      expect(uv.length).toBe(mesh.getTotalVertices() * 2);
      expect(uv.every(Number.isFinite)).toBe(true);
      expect(indices.length % 3).toBe(0);
      expect(indices.length).toBeGreaterThan(0);
      expect(
        indices.every((i) => Number.isInteger(i) && i >= 0 && i < mesh.getTotalVertices())
      ).toBe(true);
      const matrix = mesh.computeWorldMatrix(true);
      for (let i = 0; i < positions.length; i += 3) {
        const vertex = Vector3.TransformCoordinates(Vector3.FromArray(positions, i), matrix);
        bottom = Math.min(bottom, vertex.y);
        top = Math.max(top, vertex.y);
        radius = Math.max(radius, Math.hypot(vertex.x, vertex.z));
      }
      triangles += indices.length / 3;
    }
    expect(bottom).toBeCloseTo(0, 6);
    expect(top).toBeGreaterThan(2);
    expect(top).toBeLessThan(3);
    expect(radius).toBeLessThanOrEqual(
      required(required(BuildRegistry.getById(preset + '_01')).footprintRadius)
    );
    expect(triangles).toBeGreaterThan(400);
    expect(triangles).toBeLessThan(4500);
    root.dispose(false, true);
    expect(scene.meshes.length).toBe(0);
  }
);

it('retains distinct geometry for the SOXE box and the reactor/electrolyzer skids', () => {
  const moxie = createProceduralBuilding('moxie', 'moxie', scene);
  const sabatier = createProceduralBuilding('sabatier', 'sabatier', scene);
  const vertices = (root: typeof moxie) =>
    root.getChildMeshes().reduce((n, m) => n + m.getTotalVertices(), 0);
  expect(vertices(moxie)).not.toBe(vertices(sabatier));
  expect(moxie.getChildMeshes().every((mesh) => mesh.name.includes('moxie'))).toBe(true);
  expect(sabatier.getChildMeshes().every((mesh) => mesh.name.includes('sabatier'))).toBe(true);
});

const processModels = [...PROCESS_PLANT_IDS, 'refinery_01'];

it.each(processModels)(
  'grounds %s on the same model path for preview and restored placements',
  async (id) => {
    const blueprint = required(BuildRegistry.getById(id));
    for (const prefix of ['preview_', 'placed_']) {
      const root = await createBuildingModel(blueprint, prefix + id, scene);
      root.position.set(7, 38, -5);
      root.rotation.y = 0.73;
      const bottom = Math.min(
        ...root.getChildMeshes().map((mesh) => {
          mesh.computeWorldMatrix(true);
          return mesh.getBoundingInfo().boundingBox.minimumWorld.y;
        })
      );
      expect(root.metadata.modelSource).toBe('procedural');
      expect(bottom).toBeCloseTo(38, 5);
      root.dispose(false, false);
    }
    expect(scene.meshes.length).toBe(0);
  }
);

it.each(processModels)(
  'covers all %s model vertices with a rotated static collision body',
  async (id) => {
    const blueprint = required(BuildRegistry.getById(id));
    for (const yaw of [0, 0.73, Math.PI / 2]) {
      const site: PlacedBuildingData = {
        id: 'process-plant',
        blueprintId: id,
        position: { x: 17, y: 14, z: -6 },
        rotation: Quaternion.FromEulerAngles(0, yaw, 0),
        placedByPlayerId: 'model-audit',
      };
      const boxes = obstacles([site]);
      expect(boxes).toHaveLength(1);
      const body = boxes[0];
      expect(body.id).toBe(site.id);
      expect(body.yaw).toBeCloseTo(yaw);
      expect(body.bottom).toBe(14);
      const root = await createBuildingModel(blueprint, 'placed_' + id, scene);
      root.position.copyFromFloats(site.position.x, site.position.y, site.position.z);
      root.rotationQuaternion = site.rotation as Quaternion;
      let maxX = 0,
        maxZ = 0,
        top = 0;
      for (const mesh of root.getChildMeshes()) {
        const positions = required(mesh.getVerticesData(VertexBuffer.PositionKind));
        const matrix = mesh.computeWorldMatrix(true);
        for (let i = 0; i < positions.length; i += 3) {
          const v = Vector3.TransformCoordinates(Vector3.FromArray(positions, i), matrix);
          const dx = v.x - body.x,
            dz = v.z - body.z;
          const x = Math.abs(dx * Math.cos(body.yaw) - dz * Math.sin(body.yaw));
          const z = Math.abs(dx * Math.sin(body.yaw) + dz * Math.cos(body.yaw));
          maxX = Math.max(maxX, x);
          maxZ = Math.max(maxZ, z);
          top = Math.max(top, v.y);
          expect(x).toBeLessThanOrEqual(body.halfX);
          expect(z).toBeLessThanOrEqual(body.halfZ);
          expect(v.y).toBeGreaterThanOrEqual(body.bottom - 1e-5);
          expect(v.y).toBeLessThanOrEqual(body.top);
        }
      }
      // Conservative centimetre rounding, rather than the oversized placement circle.
      expect(body.halfX - maxX).toBeLessThan(0.02);
      expect(body.halfZ - maxZ).toBeLessThan(0.02);
      expect(body.top - top).toBeLessThan(0.02);
      root.dispose(false, false);
    }
  }
);
