import { writeFileSync } from 'node:fs';
import { Mesh, NullEngine, Scene, Vector3, VertexBuffer } from '@babylonjs/core';
import { expect, it, vi } from 'vitest';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { createBuildingModel } from '@/models/building/BuildingModel';
import { factoryFootprint } from '@/models/building/FactoryLayout';
import { foundationDistance } from '@/models/building/FoundationFootprint';
import { structureSupport } from '@/models/building/StructureSupport';

vi.mock('@/models/scene/Prefabs', () => ({ default: { loadAssetContainer: async () => null } }));

it('audits registered preview and installed support geometry independently of the support table', async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    rows: unknown[] = [];
  try {
    for (const bp of BuildRegistry.getAllBlueprints()) {
      for (const variant of ['ghost_', 'placed_']) {
        const root = await createBuildingModel(bp, variant + bp.id + '_audit', scene);
        const support = structureSupport(bp);
        let low = Infinity,
          high = -Infinity,
          radius = 0,
          contact = 0;
        for (const mesh of root
          .getChildMeshes()
          .filter(
            (m) => m.isEnabled() && !m.name.endsWith('_pool') && !m.name.endsWith('_aim')
          )) {
          mesh.computeWorldMatrix(true);
          const positions = mesh.getVerticesData(VertexBuffer.PositionKind) ?? [];
          const matrices =
            mesh instanceof Mesh && mesh.thinInstanceCount > 0
              ? mesh
                  .thinInstanceGetWorldMatrices()
                  .map((instance) => instance.multiply(mesh.getWorldMatrix()))
              : [mesh.getWorldMatrix()];
          for (const matrix of matrices) {
            for (let i = 0; i < positions.length; i += 3) {
              const p = Vector3.TransformCoordinates(Vector3.FromArray(positions, i), matrix);
              low = Math.min(low, p.y);
              high = Math.max(high, p.y);
              radius = Math.max(radius, Math.hypot(p.x, p.z));
              if (p.y < 0.1) contact = Math.max(contact, Math.hypot(p.x, p.z));
            }
          }
        }
        rows.push({
          id: bp.id,
          variant,
          source: root.metadata?.modelSource ?? 'shared procedural',
          support,
          low,
          high,
          radius,
          contact,
          prefabRequested: !!bp.prefabPath,
        });
        expect(Number.isFinite(low), bp.id).toBe(true);
        expect(high, bp.id).toBeGreaterThan(low);
        expect(contact, bp.id).toBeLessThanOrEqual(support.radius + 0.01);
        // Tiny animated print-effect bounds are not load-bearing contacts.
        expect(Math.abs(low), bp.id).toBeLessThan(0.02);
        root.dispose(false, false);
      }
    }
    if (process.env.SUPPORT_AUDIT_REPORT)
      writeFileSync(process.env.SUPPORT_AUDIT_REPORT, JSON.stringify(rows, null, 2));
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('preserves the real door width and support footprint in the widest factory preview', async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const source = BuildRegistry.getById('industrial_factory_01')!;
    const root = await createBuildingModel(
      { ...source, previewFactoryExpansion: 8 },
      'ghost_factory_large',
      scene
    );
    const footprint = factoryFootprint(8);
    for (const mesh of root.getChildMeshes()) {
      const v = mesh.getVerticesData('position') ?? [],
        m = mesh.computeWorldMatrix(true);
      for (let i = 0; i < v.length; i += 3) {
        const p = Vector3.TransformCoordinates(Vector3.FromArray(v, i), m);
        if (p.y < 0.1)
          expect(
            foundationDistance(footprint, p.x, p.z),
            mesh.name + ' ' + p.toString()
          ).toBeLessThanOrEqual(0.001);
      }
    }
    expect(root.scaling.x).toBe(1);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
