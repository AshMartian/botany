import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { NullEngine, PBRMaterial, Scene, TransformNode } from '@babylonjs/core';
import { frondPixels } from '@/models/biology/DomeFoliage';
import { newHabitat } from '@/models/biology/Biosphere';
import { buildForest, floweringCohort } from '@/models/biology/FungalGeometry';
import { flowerBeds } from '@/models/biology/FlowerGenes';
import { gardenBeds } from '@/models/biology/Garden';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';

it('packs four distinct cutouts with folded normals and veins that transmit less light', () => {
  const { color, relief } = frondPixels();
  const occupied = [0, 0, 0, 0];
  let dark = 0,
    bright = 0,
    folded = 0;
  for (let i = 0; i < 512 * 512; i++) {
    if (!color[i * 4 + 3]) continue;
    const x = i % 512,
      y = Math.floor(i / 512);
    occupied[(x >> 8) + 2 * (y >> 8)]++;
    if (relief[i * 4 + 3] < 48) dark++;
    if (relief[i * 4 + 3] > 172) bright++;
    if (relief[i * 4 + 2] < 244) folded++;
  }
  expect(new Set(occupied).size).toBe(4);
  expect(Math.min(...occupied)).toBeGreaterThan(5000);
  expect(Math.max(...occupied)).toBeLessThan(48000);
  expect(Math.min(dark, bright, folded)).toBeGreaterThan(1000);
});

it('shares the dome atlas across groves and clears planting beds and the gardener route', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    setSurfaceQuality(scene, 'high');
    let atlas;
    const reserved = [...gardenBeds, ...flowerBeds];
    for (const name of ['iris', 'spore-west']) {
      const h = newHabitat(name);
      const node = new TransformNode(name, scene);
      const forest = buildForest(node, h.genes);
      expect(forest.trunkBases.length).toBeGreaterThan(3);
      const foliage = forest.trees.getChildMeshes().find((m) => m.name.endsWith('_frond'));
      const material = foliage?.material;
      if (!(material instanceof PBRMaterial)) throw Error('Missing leaf material');
      expect(material.transparencyMode).toBe(PBRMaterial.PBRMATERIAL_ALPHATEST);
      expect(material.bumpTexture).toBeTruthy();
      expect(material.subSurface.isTranslucencyEnabled).toBe(true);
      expect(material.subSurface.translucencyIntensityTexture).toBe(material.bumpTexture);
      atlas ??= material.albedoTexture;
      expect(material.albedoTexture).toBe(atlas);
      const cohort = floweringCohort(forest.flowers, h, [Math.PI / 2]);
      for (const mesh of node.getChildMeshes()) {
        const p = mesh.getVerticesData('position');
        if (!p) throw Error('No botanical vertices');
        let clear = true;
        const colors = mesh.getVerticesData('color');
        expect(colors?.every(Number.isFinite)).toBe(true);
        for (const index of mesh.getIndices() ?? []) {
          const i = index * 3;
          const x = p[i],
            y = p[i + 1],
            z = p[i + 2];
          if (y > 1.78) continue;
          if (z >= -2.9 && z <= 2.94 && Math.abs(x) < Math.max(1.15, 0.4 + 0.35 * (z + 2.32)))
            clear = false;
          if (reserved.some((b) => Math.hypot(b.x - x, b.z - z) < 0.87)) clear = false;
          if (mesh === cohort && x > 0 && Math.abs(z) < 1.05) clear = false;
        }
        expect(clear, mesh.name).toBe(true);
      }
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
