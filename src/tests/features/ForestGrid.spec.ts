import '@/stores/terrainStore';
import { expect, it, vi } from 'vitest';
import { FreeCamera, Mesh, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { newBiosphere, soilAt, validBiosphere } from '@/models/biology/Biosphere';
import { book, discover } from '@/models/biology/Botany';
import { pioneerSeed, wildPlant } from '@/models/biology/FlowerGenes';
import { advanceStands } from '@/models/biology/Outdoor';
import {
  forestStats,
  readChunk,
  packChunk,
  newForest,
  period,
  standAt,
} from '@/models/biology/ForestGrid';
import { atlasWidth, forestAtlas } from '@/models/navigation/ForestAtlas';
import { newProduction, restoreProduction } from '@/models/machines/Production';
import { visitForest } from '@/services/ForestLod';
import { wildView, paintRegions } from '@/services/WildView';
import TerrainChunk from '@/models/terrain/TerrainChunk';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';

const origin = { x: 256, z: 512 };
const moss = pioneerSeed('moss'),
  tree = wildPlant('surface', 1, 'tree');
function woodland() {
  const b = newBiosphere(),
    forest = (b.forest = newForest());
  discover(b, moss);
  discover(b, tree);
  const live = { life: 118, age: 540 };
  forest.chunks['2_4'] = packChunk([
    {
      index: 0,
      blocked: 0,
      soil: 0.8,
      plant: { ...live, key: tree.key },
      mat: { ...live, key: moss.key },
    },
  ]);
  return b;
}
it('preserves old discoveries, local humus and dig balances on migration and rejects a dangling reference', () => {
  const state = newProduction(),
    b = (state.biology = newBiosphere());
  b.wild = {
    '64,128': {
      x: 256,
      z: 512,
      radius: 4,
      carry: 0.47,
      quality: 0.61,
      mat: { ...origin, genes: moss, growth: 0.8, age: 0, drift: 0 },
    },
  };
  expect(validBiosphere(b)).toBe(true);
  advanceStands(b, [], () => 1, origin);
  const saved = JSON.parse(JSON.stringify(state));
  expect(restoreProduction(saved).biology).toEqual(b);
  expect(standAt(b.forest, origin)?.mat?.key).toBe(moss.key);
  expect(b.wild['64,128'].mat).toBeUndefined();
  expect(soilAt(b, origin).patch?.carry).toBe(0.47);
  expect(soilAt(b, origin).quality).toBeGreaterThanOrEqual(0.61);
  delete book(b).species[moss.key];
  expect(validBiosphere(b)).toBe(false);
  expect(() => restoreProduction(state)).toThrow();
});
it('bounds the payload of a full tile and validates coordinates, ordered stands and layer types', () => {
  const b = woodland(),
    f = b.forest;
  if (!f) throw Error();
  const [s] = readChunk(f.chunks['2_4']);
  const full = packChunk(Array.from({ length: 64 }, (_, index) => ({ ...s, index })));
  expect(full.length).toBe(1536);
  f.chunks['2_4'] = full;
  expect(forestStats(b).count).toBe(2048);
  expect(validBiosphere(b)).toBe(true);
  f.chunks['144_0'] = full;
  expect(validBiosphere(b)).toBe(false);
  delete f.chunks['144_0'];
  for (const broken of [
    packChunk([s, s]),
    packChunk([{ ...s, mat: s.plant }]),
    full + '__',
    ' '.repeat(24),
  ]) {
    f.chunks['2_4'] = broken;
    expect(validBiosphere(b)).toBe(false);
  }
});
it('projects a root population into the right orbital pixels and evolves it after climate collapse with no viewer', () => {
  const b = woodland();
  const atlas = forestAtlas(b);
  const alpha = 4 * (32 * atlasWidth + 16) + 3;
  expect(atlas[alpha]).toBeGreaterThan(100);
  expect(atlas[alpha + 4]).toBe(0);
  for (let i = 0; i < period * 20; i++) advanceStands(b, [], () => 1, { x: 9000, z: 5500 });
  expect(forestStats(b).trees).toBe(0);
  expect(forestStats(b).count).toBeGreaterThan(0);
  expect(standAt(b.forest, origin)?.soil).toBeGreaterThan(0.8);
});
it('reconstructs the same near plants after travel, cache eviction and save reload with no offscreen individuals', () => {
  const b = woodland(),
    saved = JSON.stringify(b);
  const near = (state: typeof b, o: typeof origin) => {
    const plants: unknown[] = [];
    visitForest(
      state,
      o,
      { x: 264 - o.x, y: 1, z: 520 - o.z },
      'high',
      () => 0,
      (p) => plants.push(p)
    );
    return plants;
  };
  const first = near(b, origin);
  expect(first.length).toBe(32);
  const show = vi.fn(),
    ground = vi.fn(() => 0);
  expect(visitForest(b, origin, { x: 88, y: 0, z: 8 }, 'high', ground, show)).toHaveLength(1);
  expect(show).not.toHaveBeenCalled();
  ground.mockClear();
  expect(visitForest(b, origin, { x: 8000, y: 2, z: 20 }, 'high', ground, show)).toHaveLength(0);
  expect(ground).not.toHaveBeenCalled();
  for (let i = 0; i < 230; i++) readChunk(packChunk([{ index: 0, soil: i / 250, blocked: 0 }]));
  expect(near(JSON.parse(saved), { x: 0, z: 0 })).toEqual(first);
  expect(JSON.stringify(b)).toBe(saved);
  const copy = JSON.parse(saved);
  for (let t = 0; t < 251; t++) {
    advanceStands(copy, [], () => 1, { x: 8000, z: 0 });
    advanceStands(b, [], () => 1, origin);
  }
  expect(b).toEqual(copy);
});
it('replaces distant stands with a single instanced canopy and releases it outside the draw radius', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const eye = new FreeCamera('viewer', new Vector3(8, 0, 8), scene);
    const b = woodland();
    setSurfaceQuality(scene, 'high');
    const render = wildView(scene, () => 0);
    const frame = (x: number) => {
      eye.position.x = x;
      eye.getViewMatrix(true);
      render(b, origin, 0.3);
    };
    frame(8);
    expect(scene.meshes.some((m) => m.metadata?.speciesKey === tree.key)).toBe(true);
    frame(100);
    const canopy = scene.getMeshByName('wild-canopy') as Mesh;
    expect(canopy.thinInstanceCount).toBe(1);
    expect(scene.meshes).toHaveLength(1);
    frame(500);
    expect(canopy.isDisposed()).toBe(true);
    expect(scene.meshes).toHaveLength(0);
  } finally {
    engine.dispose();
  }
});
it('interpolates across streamed borders without writing a second copy of forest pixels into terrain saves', () => {
  const b = woodland();
  function tile(key: string) {
    const update = vi.fn(),
      splatBuffer = new Uint8Array(64 * 64 * 4),
      pendingSplatOverrides = new Map();
    const chunk: TerrainChunk = Object.assign(Object.create(TerrainChunk.prototype), {
      x: Number(key.split('_')[0]),
      y: 4,
      splatMap: { update },
      splatResolution: 64,
      splatBuffer,
      pendingSplatOverrides,
      getMesh: () => ({ isVisible: true, isDisposed: () => false }),
    });
    return { chunk, splatBuffer, pendingSplatOverrides, update };
  }
  const a = tile('1_4'),
    c = tile('2_4');
  for (let i = 0; i < 2; i++) paintRegions([a.chunk, c.chunk], b);
  expect(a.update).toHaveBeenCalledTimes(1);
  expect(c.update).toHaveBeenCalledTimes(1);
  expect(c.update.mock.calls[0][0][0]).toBeGreaterThan(0);
  expect(a.update.mock.calls[0][0][63 * 4]).toBe(c.update.mock.calls[0][0][0]);
  expect(c.pendingSplatOverrides.size).toBe(0);
  expect(c.splatBuffer.some(Boolean)).toBe(false);
  paintRegions([c.chunk], undefined);
  expect(c.update.mock.calls[1][0]).toBe(c.splatBuffer);
});
