import { NullEngine, PBRMaterial, Scene } from '@babylonjs/core';
import { expect, it } from 'vitest';
import { barkPixels, domeBark } from '@/models/biology/DomeBark';
import { canopyMaps, greenhouseLeaves } from '@/models/building/Canopy';
import { detailSurface, setSurfaceQuality } from '@/models/scene/SurfaceMaterials';

it('retains cutouts, thicker veins and folded normals on the glasshouse atlas', () => {
  const { color, relief } = canopyMaps();
  const pixel = (x: number, y: number) => 4 * (y * 512 + x);
  for (const y of [42, 191, 384, 470]) {
    const edge = pixel(409, y);
    const rib = pixel(450, y);
    expect(color[edge + 3]).toBe(255);
    expect(relief[edge + 3]).toBeGreaterThan(relief[rib + 3]);
    expect(relief[edge]).not.toBe(relief[pixel(491, y)]);
  }
  for (const x of [0, 192])
    for (const y of [0, 256]) {
      let count = 0;
      for (let v = y; v < y + 256; v++)
        for (let u = x; u < x + 192; u++) if (color[pixel(u, v) + 3]) count++;
      expect(count).toBeGreaterThan(3500);
      expect(count).toBeLessThan(37000);
    }
});

it('bakes matching bark pigment, occlusion and roughness from the warped ridges', () => {
  const { color, detail } = barkPixels();
  let ridges = 0;
  let troughs = 0;
  let high = 0;
  let low = 0;
  for (let i = 0; i < detail.length; i += 4) {
    if (detail[i] < 100) {
      troughs++;
      low += color[i];
    }
    if (detail[i] > 129) {
      ridges++;
      high += color[i];
    }
  }
  expect(Math.min(ridges, troughs)).toBeGreaterThan(500);
  expect(high / ridges - low / troughs).toBeGreaterThan(25);
  for (const component of [1, 2, 3]) {
    const values = detail.filter((_, i) => i % 4 === component);
    expect(new Set(values).size).toBeGreaterThan(24);
  }
});

it('shares GPU maps while glasshouses stream and follows surface quality changes', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    setSurfaceQuality(scene, 'high');
    const build = () => {
      const leaves = new PBRMaterial('leaves', scene);
      const timber = new PBRMaterial('timber', scene);
      greenhouseLeaves(leaves);
      detailSurface(leaves, 'foliage');
      domeBark(timber);
      return { leaves, timber };
    };
    const a = build(),
      b = build();
    const textures = (pair: ReturnType<typeof build>) =>
      [
        pair.leaves.albedoTexture,
        pair.leaves.bumpTexture,
        pair.timber.albedoTexture,
        pair.timber.detailMap.texture,
      ].map((t) => t?.getInternalTexture());
    const originals = textures(a);
    expect(new Set(originals).size).toBe(4);
    expect(originals.every(Boolean)).toBe(true);
    a.leaves.dispose(false, true);
    a.timber.dispose(false, true);
    textures(b).forEach((t, i) => expect(t).toBe(originals[i]));
    expect(b.leaves.subSurface.isTranslucencyEnabled).toBe(true);
    expect(b.leaves.subSurface.translucencyIntensityTexture).toBe(b.leaves.bumpTexture);
    setSurfaceQuality(scene, 'low');
    expect(b.leaves.subSurface.isTranslucencyEnabled).toBe(false);
    expect(b.timber.detailMap.isEnabled).toBe(false);
    setSurfaceQuality(scene, 'high');
    expect(b.leaves.subSurface.isTranslucencyEnabled).toBe(true);
    textures(b).forEach((t, i) => expect(t).toBe(originals[i]));
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
