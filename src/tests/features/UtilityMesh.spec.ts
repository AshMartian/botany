import '@/stores/terrainStore';
import { it, expect, vi } from 'vitest';
import { MeshBuilder, NullEngine, Ray, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { utilityMeshes } from '@/services/UtilityMesh';
import { utilityPath } from '@/services/UtilityPorts';

it.each(['pipe', 'wire', 'hose'] as const)(
  'seats a %s on its housing and keeps the curved skin continuous over a grade',
  (kind) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      vi.stubGlobal('terrainManager', { sampleHeightAtEngine: (x: number) => ({ y: x * 0.05 }) });
      const root = new TransformNode('placed_supply_root', scene);
      const shell = MeshBuilder.CreateBox('casing', { width: 2, height: 2, depth: 2 }, scene);
      shell.parent = root;
      const source = {
        id: 'supply',
        blueprintId: kind === 'wire' ? 'solar_array_01' : 'water_extractor_01',
        position: { x: 0, y: 0, z: 0 },
      };
      const end = {
        id: 'hub',
        blueprintId: kind === 'wire' ? 'power_pylon_01' : 'pipe_joint_01',
        position: { x: 6, y: 0.3, z: 6 },
      };
      const path = utilityPath(
        scene,
        kind,
        [source.position, { x: 6, z: 0 }, end.position],
        source,
        end
      );
      if (!path) throw Error('No rendered run');
      expect(path[0].x).toBeCloseTo(1 - 0.026);
      expect(path.at(-1)?.z).toBeCloseTo(6 - (kind === 'wire' ? 0.255 : 0.385));
      expect(path.at(-1)?.y).toBeCloseTo(0.3 + (kind === 'wire' ? 0.335 : 0.45));
      const [body, saddles, seals, rings] = utilityMeshes(scene, path, kind);
      expect(scene.meshes.length).toBe(5);
      for (const part of [body, saddles, seals, rings]) {
        expect(part.getTotalVertices()).toBeGreaterThan(0);
        expect(part.getVerticesData('position')?.every(Number.isFinite)).toBe(true);
      }
      if (kind !== 'hose')
        expect(saddles.getBoundingInfo().boundingBox.minimum.y).toBeLessThan(0.12);
      for (let i = 1; i < path.length; i++) {
        const p = Vector3.Center(path[i - 1], path[i]);
        expect(new Ray(p.add(Vector3.Up()), Vector3.Down(), 2).intersectsMesh(body).hit).toBe(true);
      }
    } finally {
      vi.unstubAllGlobals();
      engine.dispose();
    }
  }
);
