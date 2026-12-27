import { NullEngine, Scene, TransformNode, Ray, Vector3 } from '@babylonjs/core';
import { expect, it } from 'vitest';
import { buildMyceliumDome } from '@/models/building/MyceliumDome';

it.each(['site-3', 'north-023', 'south-460', 'greenbelt'])(
  'keeps trees and vault inside a grounded 11 m footprint at %s',
  (seed) => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    try {
      const root = new TransformNode('forest', scene);
      buildMyceliumDome(root, seed);
      const meshes = root.getChildMeshes();
      const triangles = meshes.reduce((total, m) => total + m.getTotalIndices() / 3, 0);
      let min = Infinity,
        max = -Infinity,
        radius = 0;
      let leafHeight = 0;
      for (const mesh of meshes) {
        const p = mesh.getVerticesData('position'),
          n = mesh.getVerticesData('normal');
        if (!p || !n) throw Error('missing geometry');
        expect(n.every(Number.isFinite)).toBe(true);
        for (let i = 0; i < p.length; i += 3) {
          min = Math.min(min, p[i + 1]);
          max = Math.max(max, p[i + 1]);
          radius = Math.max(radius, Math.hypot(p[i], p[i + 2]));
          if (mesh.name.endsWith('_leaf') && p[i + 1] > 0.25) {
            const ratio = Math.hypot(p[i], p[i + 2]) / 10.25;
            if (ratio > 1) throw Error('Leaf outside vault');
            const vault = 3.1 + 9.45 * Math.sqrt(Math.max(0, 1 - ratio * ratio));
            leafHeight = Math.max(leafHeight, p[i + 1] - vault);
          }
        }
        mesh.computeWorldMatrix(true);
      }
      // Separate soil shading and irrigation from the wind-animated leaf atlas.
      expect(meshes).toHaveLength(6);
      expect(meshes.filter((m) => m.name.endsWith('_floor_tissue'))).toHaveLength(1);
      expect(triangles).toBeLessThan(42000);
      expect(min).toBeCloseTo(0, 5);
      expect(max).toBeGreaterThan(12.9);
      expect(max).toBeLessThan(13.1);
      expect(radius).toBeLessThan(11);
      expect(leafHeight).toBe(0);
      for (const x of [-0.76, 0, 0.76]) {
        for (const y of [0.4, 1.0, 1.75, 2.15]) {
          expect(
            scene.pickWithRay(new Ray(new Vector3(x, y, 11), new Vector3(0, 0, -1), 9.25))?.hit
          ).toBe(false);
        }
      }
      root.dispose(false, true);
      expect(scene.meshes).toHaveLength(0);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  }
);

it('rebuilds the same grove from a site seed and varies it for another location', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const leaf = (prefix: string) => {
      const root = new TransformNode('forest', scene);
      buildMyceliumDome(root, prefix);
      const points = root
        .getChildMeshes()
        .find((m) => m.name.endsWith('_leaf'))
        ?.getVerticesData('position');
      if (!points) throw Error('missing leaves');
      const sample = Array.from(points.slice(0, 256));
      root.dispose(false, true);
      return sample;
    };
    const a = leaf('hab-002');
    expect(leaf('hab-003')).not.toEqual(a);
    expect(leaf('hab-002')).toEqual(a);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('winds every internal edge consistently with outward glass and usable surface UVs', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const root = new TransformNode('forest', scene);
    buildMyceliumDome(root, 'site-3');
    for (const mesh of root.getChildMeshes()) {
      const p = mesh.getVerticesData('position'),
        uv = mesh.getVerticesData('uv'),
        indices = mesh.getIndices();
      if (!p || !uv || !indices) throw Error('missing geometry');
      const twoSided = mesh.name.endsWith('_leaf') || mesh.name.endsWith('_glass');
      expect(mesh.material?.backFaceCulling).toBe(!twoSided);
      const edges = new Set<number>();
      const count = mesh.getTotalVertices();
      let repeated = 0,
        collapsed = 0,
        inward = 0;
      for (let i = 0; i < indices.length; i += 3) {
        const a = indices[i],
          b = indices[i + 1],
          c = indices[i + 2];
        // Adjacent triangles must traverse shared edges in opposite directions.
        for (const edge of [a * count + b, b * count + c, c * count + a]) {
          if (edges.has(edge)) repeated++;
          edges.add(edge);
        }
        const det =
          (uv[2 * b] - uv[2 * a]) * (uv[2 * c + 1] - uv[2 * a + 1]) -
          (uv[2 * c] - uv[2 * a]) * (uv[2 * b + 1] - uv[2 * a + 1]);
        if (!Number.isFinite(det) || Math.abs(det) < 1e-9) collapsed++;
        if (mesh.name.endsWith('_glass')) {
          const v = Vector3.FromArray(p, a * 3);
          const n = Vector3.Cross(
            Vector3.FromArray(p, c * 3).subtract(v),
            Vector3.FromArray(p, b * 3).subtract(v)
          );
          if (Vector3.Dot(n, v) <= 0) inward++;
        }
      }
      expect(repeated, mesh.name).toBe(0);
      expect(collapsed, mesh.name).toBe(0);
      expect(inward, mesh.name).toBe(0);
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
