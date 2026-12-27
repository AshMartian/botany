import { MaterialDefines, NullEngine, PBRMaterial, Scene } from '@babylonjs/core';
import { expect, it } from 'vitest';
import { Cladding, claddingTile } from '@/models/scene/Cladding';
import { detailSurface, setSurfaceQuality } from '@/models/scene/SurfaceMaterials';

it('bakes repeatable recesses, rolled edges, bounded normals and independent dust variation', () => {
  const pixels = claddingTile();
  expect(Buffer.from(pixels).equals(Buffer.from(claddingTile()))).toBe(true);
  const byte = (x: number, y: number, c = 0) => pixels[(y * 512 + x) * 4 + c];
  expect(byte(0, 52)).toBeLessThan(byte(3, 52));
  expect(byte(254, 52, 2)).toBeGreaterThan(128);
  expect(byte(258, 52, 2)).toBeLessThan(128);
  const tones = new Set<number>();
  let largest = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    tones.add(pixels[i + 1]);
    largest = Math.max(largest, Math.hypot(pixels[i + 2] / 127.5 - 1, pixels[i + 3] / 127.5 - 1));
  }
  expect(tones.size).toBeGreaterThan(180);
  expect(largest).toBeLessThan(1);
});

it('shares one panel map across buildings and disables it on Low without affecting glass', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const a = new PBRMaterial('tower', scene),
      b = new PBRMaterial('pump', scene),
      window = new PBRMaterial('glass', scene);
    detailSurface(a, 'cladding');
    detailSurface(b, 'cladding');
    detailSurface(window, 'glass');
    const panels = () => scene.textures.filter((t) => t.name === 'Panel joints and iron dust');
    expect(panels()).toHaveLength(0);
    const state = () => {
      const defines = Object.assign(new MaterialDefines(), { TT_CLADDING: false });
      const plugin = b.pluginManager?.getPlugin('Cladding');
      if (!(plugin instanceof Cladding)) throw Error('Missing cladding shader');
      plugin.prepareDefines(defines);
      return defines.TT_CLADDING;
    };
    expect(state()).toBe(false);
    setSurfaceQuality(scene, 'balanced');
    expect(panels()).toHaveLength(1);
    expect(state()).toBe(true);
    expect(window.pluginManager?.getPlugin('Cladding')).toBeFalsy();
    const texture = panels()[0];
    a.dispose(false, true);
    setSurfaceQuality(scene, 'low');
    expect(state()).toBe(false);
    setSurfaceQuality(scene, 'high');
    expect(state()).toBe(true);
    expect(panels()[0]).toBe(texture);
    expect(texture.getInternalTexture()).toBeTruthy();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
