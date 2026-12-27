import { it, expect } from 'vitest';
import { NullEngine, Scene, TransformNode, VertexBuffer, PBRMaterial } from '@babylonjs/core';
import {
  newBiosphere,
  newHabitat,
  advanceBiology,
  LAB,
  validBiosphere,
} from '@/models/biology/Biosphere';
import {
  book,
  discoverGrove,
  progress,
  requireControls,
  validBook,
  named,
} from '@/models/biology/Botany';
import { crossFlower, varyPlant, wildPlant, validFlower } from '@/models/biology/FlowerGenes';
import { palette, type PlantArt } from '@/models/biology/PlantArt';
import { addPlant } from '@/models/biology/GrovePlants';
import { newProduction } from '@/models/machines/Production';
import { allocateBeds, type Population } from '@/services/Residents';
import { buildSpecimen } from '@/models/biology/Specimen';
const flower = wildPlant('iris', 4, 'flower'),
  cap = wildPlant('iris', 2, 'mushroom');
const art: PlantArt = {
  flower: palette.flower,
  leaf: palette.leaf,
  stem: palette.stem,
  glow: { pattern: 'spores', target: 'all', color: '#aeff83' },
};

it('shares slow Bio XP across working labs after the last research project and pauses without power or staff', () => {
  const crew: Population = { residents: [], settlers: 2, nextResident: 1, clock: 0 };
  allocateBeds(crew, ['home']);
  const sites = ['lab1', 'lab2'].map((id) => ({
    id,
    blueprintId: LAB,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  }));
  const state = newProduction();
  const b = (state.biology = newBiosphere());
  b.research = 96;
  for (let i = 0; i < 15; i++) advanceBiology(state, sites, () => 1, { x: 0, z: 0 }, crew);
  expect(progress(b).xp).toBe(1);
  for (let i = 0; i < 30; i++) {
    advanceBiology(state, sites, () => 0, { x: 0, z: 0 }, crew);
    advanceBiology(state, sites, () => 1, { x: 0, z: 0 });
  }
  expect(progress(b).xp).toBe(1);
  expect(b.research).toBe(96);
  expect(validBiosphere(b)).toBe(true);
});
it('enforces levels for each editor with no bypass through malformed fields', () => {
  const b = newBiosphere();
  for (const [xp, edit] of [
    [25, { size: 1 }],
    [55, { petals: 6 }],
    [90, { curl: 0.5 }],
    [140, { art: { flower: palette.flower } }],
    [200, { art: { leaf: palette.leaf } }],
    [275, { art: { stem: palette.stem } }],
    [365, { art: { glow: { target: 'stem', pattern: 'lines' } } }],
    [480, { art }],
  ] as const) {
    book(b).xp = xp - 1;
    expect(() => requireControls(b, edit)).toThrow();
    book(b).xp = xp;
    expect(() => requireControls(b, edit)).not.toThrow();
  }
  expect(progress(b).level).toBe(9);
  for (const bad of [
    { leaf: { ...palette.leaf, start: 'bad' } },
    { flower: { ...palette.flower, pivot: NaN } },
    { glow: { pattern: 'other', target: 'all' } },
    { test: 1 },
  ]) {
    expect(() => crossFlower(flower, cap, { art: bad as PlantArt })).toThrow();
    expect(validFlower({ ...flower, art: bad })).toBe(false);
  }
  expect(named('   ', 'Natural')).toBe('Natural');
  expect(() => named('\nInjected', 'Natural')).toThrow();
});
it('passes markings through crosses and natural offspring without changing the shape seed', () => {
  const child = crossFlower(flower, cap, { art });
  const plain = crossFlower(flower, cap);
  expect(child.shapeSeed).toBe(plain.shapeSeed);
  expect(child.key).not.toBe(plain.key);
  expect(crossFlower(child, flower).art).toEqual(art);
  expect(crossFlower(cap, child).art).toEqual(art);
  const other = crossFlower(flower, cap, {
    art: { flower: { ...palette.flower, end: '#111111' } },
  });
  expect(crossFlower(child, other).art?.flower).toMatchObject({
    start: palette.flower.start,
    end: '#111111',
  });
  expect(varyPlant(child, 'one').art).toEqual(art);
  expect(validFlower(JSON.parse(JSON.stringify(child)))).toBe(true);
});
it('keeps lineages after thinning, rejects missing parents and cycles', () => {
  const b = newBiosphere(),
    h = newHabitat('d');
  const g = varyPlant(flower, 'seed');
  addPlant(h, flower, { x: 0, z: 0 }, 'wild');
  addPlant(h, g, { x: 2, z: 0 }, 'offspring', 1);
  discoverGrove(b, h);
  h.plants = [];
  const data = book(b);
  expect(data.species[g.key].parents).toEqual([flower.key]);
  expect(validBook(data)).toBe(true);
  data.species[g.key].parents = [g.key];
  expect(validBook(data)).toBe(false);
  data.species[g.key].parents = ['missing'];
  expect(validBook(data)).toBe(false);
});
it('draws inherited colour, pattern and emission on the actual specimen at both detail levels', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const root = new TransformNode('grove', scene);
    const child = crossFlower(cap, flower, { art });
    for (const far of [false, true]) {
      const m = buildSpecimen(root, child, 1, far).getChildMeshes()[0];
      const material = m.material as PBRMaterial;
      expect(material.emissiveColor.g).toBeGreaterThan(1);
      expect(material.emissiveTexture?.coordinatesIndex).toBe(1);
      expect(material.albedoTexture?.coordinatesIndex).toBe(2);
      for (const kind of [VertexBuffer.UV2Kind, VertexBuffer.UV3Kind]) {
        const data = m.getVerticesData(kind);
        expect(data?.length).toBe(m.getTotalVertices() * 2);
        expect(data?.every((n) => Number.isFinite(n) && n >= 0 && n <= 1)).toBe(true);
      }
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
