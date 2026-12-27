import { NullEngine, Scene, TransformNode, PBRMaterial } from '@babylonjs/core';
import { expect, it } from 'vitest';
import { furnishHabitat } from '@/models/building/HabitatInterior';

it('keeps fittings inside the curved pressure shell and preserves all four approach lanes', () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    const home = new TransformNode('inspected', scene);
    furnishHabitat(home);
    let total = 0;
    const draws = [0, 0, 0, 0, 0];
    const quilt = 'inspected quilt bay 2';
    const steel = 'inspected titanium bay 2';
    for (const fixture of home.getChildMeshes()) {
      const bay = fixture.metadata.bayIndex;
      total += fixture.getTotalIndices() / 3;
      draws[bay + 1]++;
      const p = fixture.getVerticesData('position');
      const normals = fixture.getVerticesData('normal');
      const uv = fixture.getVerticesData('uv');
      if (!p || !normals || !uv) throw Error('Missing geometry');
      expect(uv.length).toBe(2 * fixture.getTotalVertices());
      expect(normals.every(Number.isFinite)).toBe(true);
      let min = Infinity,
        floor = Infinity,
        far = 0,
        headroom = Infinity;
      for (let i = 0; i < p.length; i += 3) {
        const x = p[i],
          y = p[i + 1],
          z = p[i + 2];
        min = Math.min(min, z);
        floor = Math.min(floor, y);
        // Dome spring at 1.32 m. Local bay +Z faces away from the centre.
        far = Math.max(far, Math.hypot(x, z, Math.max(0, y - 1.32)));
        if (bay === -1 && Math.hypot(x, z) < 1.6 && y > 0.41)
          headroom = Math.min(headroom, y - 0.36);
      }
      expect(far, fixture.name).toBeLessThanOrEqual(2.8);
      expect(floor, fixture.name).toBeGreaterThanOrEqual(0.36);
      if (bay === -1) expect(headroom).toBeGreaterThan(2.49);
      else expect(min, fixture.name).toBeGreaterThanOrEqual([1.784, 1.759, 1.574, 1.639][bay]);
    }
    expect(draws).toEqual([4, 7, 6, 6, 6]);
    expect(total).toBeLessThan(30636);
    const bedding = scene.getMeshByName(quilt)?.material;
    const frame = scene.getMeshByName(steel)?.material;
    if (!(bedding instanceof PBRMaterial) || !(frame instanceof PBRMaterial))
      throw Error('Missing berth finishes');
    expect(bedding.metallic).toBe(0);
    expect(bedding.roughness).toBeGreaterThan(frame.roughness ?? 1);
    home.dispose(false, true);
    expect(scene.meshes).toHaveLength(0);
  } finally {
    engine.dispose();
  }
});
