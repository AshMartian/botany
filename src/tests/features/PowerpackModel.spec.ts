import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { NullEngine, Scene, type AbstractMesh, VertexBuffer } from '@babylonjs/core';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { createBuildingModel } from '@/models/building/BuildingModel';
import { POWERPACK } from '@/models/machines/Powerpack';
import { unitFor } from '@/models/machines/Production';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { obstacles } from '@/services/DistrictObstacles';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import { signalMount } from '@/services/SignalMount';

const site: PlacedBuildingData = {
  id: 'rack',
  blueprintId: POWERPACK.host,
  position: { x: 10, y: 7, z: -5 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'qa',
  anchorVersion: 2,
};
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
  vi.unstubAllGlobals();
});

it('keeps the gallery, placement and moved stack on the same grounded, bounded module', async () => {
  const blueprint = BuildRegistry.getById(POWERPACK.host);
  if (!blueprint?.footprintRadius) throw Error('Missing Powerpack footprint');
  expect(blueprint.proceduralPreset).toBe('powerpack');
  const body = obstacles([site])[0];
  for (const count of [1, 2, 3, 4]) {
    const root = await createBuildingModel(
      { ...blueprint, previewPowerpackModules: count },
      count === 1 ? 'ghost_catalog_rack' : 'ghost_move_rack',
      scene
    );
    const { min, max } = root.getHierarchyBoundingVectors();
    expect(min.y).toBeCloseTo(0);
    expect(max.y).toBeCloseTo(1.4 * count + 0.08);
    expect(max.y).toBeLessThanOrEqual(body.top - body.bottom);
    expect(Math.max(-min.x, max.x)).toBeLessThanOrEqual(body.halfX);
    expect(Math.max(-min.z, max.z)).toBeLessThanOrEqual(body.halfZ);
    let radius = 0;
    let triangles = 0;
    for (const mesh of root.getChildMeshes()) {
      const v = mesh.getVerticesData(VertexBuffer.PositionKind);
      if (!v) throw Error('Missing module geometry');
      expect(v.every(Number.isFinite)).toBe(true);
      expect(mesh.getVerticesData(VertexBuffer.NormalKind)?.every(Number.isFinite)).toBe(true);
      expect(mesh.getVerticesData(VertexBuffer.UVKind)?.every(Number.isFinite)).toBe(true);
      for (let i = 0; i < v.length; i += 3) radius = Math.max(radius, Math.hypot(v[i], v[i + 2]));
      triangles += mesh.getTotalIndices() / 3;
    }
    expect(radius).toBeLessThanOrEqual(blueprint.footprintRadius);
    expect(triangles).toBeGreaterThan(1000 * count);
    expect(triangles).toBeLessThan(4500 * count);
    expect(root.getChildMeshes().length).toBeLessThanOrEqual(6 * count);
    root.dispose(false, false);
    expect(scene.meshes).toHaveLength(0);
  }
});

it('restores, grows and discharges a live stack while preserving its base, identity and collisions', async () => {
  const collisions = {
    listCollisions: [] as AbstractMesh[],
    appendCollisionByMeshes(meshes: AbstractMesh[]) {
      this.listCollisions.push(...meshes.filter((m) => m.checkCollisions));
    },
  };
  vi.stubGlobal('collisions', collisions);
  const buildings = useBuildingStore();
  buildings.placedBuildings = [site];
  const production = useProductionStore();
  const unit = unitFor(production.data, site.id);
  unit.powerpackModules = 2;
  unit.reserveKwh = 120;
  await BuildingSpawnService.spawnSingleBuilding(scene, buildings, site);
  const root = scene.getTransformNodeByName('placed_rack_root');
  if (!root) throw Error('Missing Powerpack model');
  const base = root.getChildMeshes()[0];
  const verify = (count: number, charge: number) => {
    const all = root.getChildMeshes();
    const gauges = all.filter((m) => m.metadata.powerpackGauge);
    expect(gauges).toHaveLength(count);
    expect(gauges.every((m) => m.isVisible === !!charge && !m.checkCollisions)).toBe(true);
    if (charge) expect(gauges.every((m) => m.scaling.y === charge)).toBe(true);
    expect(all[0]).toBe(base);
    expect(all.every((m) => m.metadata.buildingId === site.id)).toBe(true);
    const casing = all.filter((m) => !m.metadata.powerpackGauge);
    expect(casing.every((m) => m.isPickable && m.checkCollisions)).toBe(true);
    expect(collisions.listCollisions.length).toBe(casing.length);
    expect(casing.every((m) => collisions.listCollisions.includes(m))).toBe(true);
    expect(root.getHierarchyBoundingVectors().max.y).toBeCloseTo(
      site.position.y + 1.4 * count + 0.08
    );
    expect(signalMount(root, POWERPACK.host)?.seat.y).toBeGreaterThan(1.4 * count - 0.15);
  };
  verify(2, 0.5);
  production.data.units.rack = { ...unit, powerpackModules: 4 };
  await nextTick();
  verify(4, 0.25);
  const first = scene.meshes.slice();
  production.data.units.rack.reserveKwh = 480;
  await nextTick();
  verify(4, 1);
  expect(first.every((m, i) => m === scene.meshes[i])).toBe(true);
  production.data.units.rack.reserveKwh = 0;
  await nextTick();
  verify(4, 0);
  production.data.units.rack.powerpackModules = 1;
  await nextTick();
  verify(1, 0);
  BuildingSpawnService.despawnSingleBuilding(scene, site.id);
  expect(collisions.listCollisions).toHaveLength(0);
  production.data.units.rack.powerpackModules = 4;
  await nextTick();
  expect(scene.meshes).toHaveLength(0);
});
