import { readFileSync } from 'node:fs';
import {
  InstancedMesh,
  Mesh,
  NullEngine,
  PBRMaterial,
  Scene,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import { expect, it } from 'vitest';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import { createProceduralBuilding } from '@/models/building/ProceduralBuildingBuilder';

it('keeps fabrication assemblies bounded and supplies valid mapping for every batch', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    for (const [preset, meshBudget, triangleBudget] of [
      ['replicator', 16, 3600],
      // Six moving parts per petal plus the pedestal/hub/cap assembly.
      // Source geometry and expanded object/triangle budgets are checked separately.
      ['solar_array', 50, 11000],
      ['wind_turbine', 10, 2100],
      ['power_pylon', 8, 1400],
      ['water_extractor', 7, 2100],
      ['moss_seeder', 5, 2600],
      ['water_tank', 3, 3500],
      ['hydroponics', 5, 7500],
      ['landing_pad', 3, 1900],
      ['terrain_pad', 3, 2000],
      ['rover_pad', 3, 1500],
      ['polar_harvester', 3, 2800],
      ['pipe_joint', 3, 1500],
      ['storage_depot', 3, 1300],
      ['excavator', 11, 3000],
      ['hauler', 9, 5100],
      ['habitat_dome', 35, 37000],
      ['commons', 35, 37000],
    ] as const) {
      const assembly = createProceduralBuilding(preset, preset, scene);
      const meshes = assembly.getChildMeshes();
      expect(meshes.length, preset).toBeLessThanOrEqual(meshBudget);
      if (preset === 'solar_array') {
        const sources = new Set(
          meshes.map((m) => (m instanceof InstancedMesh ? m.sourceMesh : (m as Mesh)))
        );
        expect(sources.size).toBeLessThanOrEqual(14);
        expect([...sources].reduce((n, m) => n + m.getTotalIndices() / 3, 0)).toBeLessThanOrEqual(
          2500
        );
        expect(meshes.filter((m) => m instanceof InstancedMesh).length).toBeGreaterThanOrEqual(36);
      }
      expect(meshes.reduce((n, m) => n + m.getTotalIndices(), 0) / 3, preset).toBeLessThanOrEqual(
        triangleBudget
      );
      for (const mesh of meshes) {
        const uv = mesh.getVerticesData(VertexBuffer.UVKind);
        expect(uv?.length, mesh.name).toBe(mesh.getTotalVertices() * 2);
        expect(uv?.every(Number.isFinite), mesh.name).toBe(true);
        expect(
          mesh.getVerticesData(VertexBuffer.NormalKind)?.every(Number.isFinite),
          mesh.name
        ).toBe(true);
      }
      assembly.dispose(false, true);
    }
    expect(scene.meshes.length).toBe(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('keeps the Terr-C body and processing hopper within its existing two-metre footprint', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const assembly = createProceduralBuilding('excavator', 'footprint', scene);
    for (const mesh of assembly.getChildMeshes().filter((m) => !m.metadata?.machineMovingPart)) {
      mesh.computeWorldMatrix(true);
      const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
      for (let i = 0; i < positions.length; i += 3) {
        const point = Vector3.TransformCoordinates(
          Vector3.FromArray(positions, i),
          mesh.getWorldMatrix()
        );
        expect(Math.hypot(point.x, point.z), mesh.name).toBeLessThanOrEqual(2.001);
      }
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('ships the textured Terr-B with the same geometry as the procedural fallback plus two markings', () => {
  const file = readFileSync('public/resources/graphics/prefabs/building/replicator.glb');
  const gltf = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString());
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const fallback = createProceduralBuilding('replicator', 'test', scene);
    const parts = gltf.meshes.flatMap((m: { primitives: any[] }) => m.primitives);
    const meshes = fallback.getChildMeshes().filter((m) => !m.name.endsWith('_print_sparks'));
    expect(parts.length).toBe(meshes.length + 1);
    for (const [i, mesh] of meshes.entries()) {
      expect(gltf.accessors[parts[i].attributes.POSITION].count).toBe(mesh.getTotalVertices());
      expect(gltf.accessors[parts[i].indices].count).toBe(mesh.getTotalIndices());
    }
    for (const suffix of ['print_drive', 'print_upper', 'print_fore', 'print_wrist'])
      expect(gltf.nodes.some((n: { name: string }) => n.name.endsWith('_' + suffix))).toBe(true);
    const marking = parts[parts.length - 1];
    expect(gltf.accessors[marking.indices].count).toBe(12);
    expect(gltf.materials[marking.material].pbrMetallicRoughness.baseColorTexture.index).toBe(0);
    expect(gltf.images[0].mimeType).toBe('image/png');
    expect(file.length).toBeLessThan(350000);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('keeps production finishes mapped and templates independent of scene and quality', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    setSurfaceQuality(scene, 'high');
    let total = 0;
    for (const preset of [
      'storage_depot',
      'rover_pad',
      'landing_pad',
      'polar_harvester',
      'excavator',
      'hauler',
    ] as const) {
      const assembly = createProceduralBuilding(preset, preset, scene);
      const meshes = assembly.getChildMeshes();
      total += meshes.reduce((n, m) => n + m.getTotalIndices() / 3, 0);
      for (const finish of ['steel', 'enamel']) {
        const mesh = meshes.find((m) => m.name === preset + '_' + finish);
        if (!mesh || !(mesh.material instanceof PBRMaterial)) throw Error(preset + ' ' + finish);
        expect(mesh.material.detailMap.isEnabled).toBe(true);
        expect(mesh.material.detailMap.bumpLevel).toBeGreaterThan(0);
        expect(mesh.material.detailMap.roughnessBlendLevel).toBeGreaterThan(0);
        const uv = mesh.getVerticesData(VertexBuffer.UVKind),
          indices = mesh.getIndices();
        if (!uv || !indices) throw Error(mesh.name);
        let minArea = Infinity;
        for (let i = 0; i < indices.length; i += 3) {
          const a = 2 * indices[i],
            b = 2 * indices[i + 1],
            c = 2 * indices[i + 2];
          const area =
            (uv[b] - uv[a]) * (uv[c + 1] - uv[a + 1]) - (uv[c] - uv[a]) * (uv[b + 1] - uv[a + 1]);
          minArea = Math.min(minArea, Math.abs(area));
        }
        expect(minArea, mesh.name).toBeGreaterThan(1e-9);
      }
      assembly.dispose(false, true);
    }
    // Previous geometry needed 15,268 triangles for one of each.
    expect(total).toBeLessThanOrEqual(15000);
    setSurfaceQuality(scene, 'low');
    const restored = createProceduralBuilding('rover_pad', 'reloaded', scene);
    expect(restored.getChildMeshes()).toHaveLength(3);
    for (const mesh of restored.getChildMeshes())
      expect((mesh.material as PBRMaterial).detailMap.isEnabled).toBe(false);
    restored.dispose(false, true);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('uses grounded PBR studio props for the fabricated maintenance kit and bound concrete', async () => {
  const { createStudioProp } = await import('@/tools/iconStudioModels');
  const { ITEM_ICON_SPECS } = await import('@/models/inventory/ItemIconRegistry');
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    setSurfaceQuality(scene, 'high');
    for (const id of ['maintenance_kit', 'concrete'] as const) {
      expect(ITEM_ICON_SPECS.find((s) => s.fileStem === id)?.source).toMatchObject({
        kind: 'studio-prop',
        propId: id,
      });
      const root = createStudioProp(id, scene);
      const bounds = root.getHierarchyBoundingVectors(true);
      expect(bounds.min.y).toBeGreaterThanOrEqual(-0.001);
      expect(bounds.min.y).toBeLessThan(0.02);
      expect(bounds.max.x - bounds.min.x).toBeCloseTo(id === 'maintenance_kit' ? 0.521 : 1.8, 2);
      for (const mesh of root.getChildMeshes()) {
        expect(mesh.material).toBeInstanceOf(PBRMaterial);
        expect((mesh.material as PBRMaterial).detailMap.isEnabled).toBe(true);
        expect(mesh.getVerticesData(VertexBuffer.UVKind)?.every(Number.isFinite)).toBe(true);
      }
      root.dispose(false, true);
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
