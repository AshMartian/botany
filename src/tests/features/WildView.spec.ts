import '@/stores/terrainStore';
import { FreeCamera, Mesh, MeshBuilder, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { expect, it, vi } from 'vitest';
import { newBiosphere } from '@/models/biology/Biosphere';
import { pioneerSeed } from '@/models/biology/FlowerGenes';
import { matSoilCap, type Wilderness } from '@/models/biology/Wilderness';
import { paintWild, wildView } from '@/services/WildView';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import type TerrainChunk from '@/models/terrain/TerrainChunk';

function field(): Wilderness {
  const w: Wilderness = {};
  for (const x of [20, 24]) {
    w[x / 4 + ',0'] = {
      x,
      z: 0,
      quality: matSoilCap,
      radius: 4,
      carry: 0,
      mat: { x, z: 0, drift: 0, age: 1, growth: 1, genes: pioneerSeed('moss') },
    };
  }
  return w;
}
it('batches wild strains, follows terrain and origin shifts and releases distant vegetation', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    new FreeCamera('player', Vector3.Zero(), scene);
    setSurfaceQuality(scene, 'high');
    const w = { ...newBiosphere(), wild: field() },
      draw = wildView(scene, (x) => x * 0.1);
    draw(w, { x: 0, z: 0 }, 1);
    expect(scene.meshes).toHaveLength(1);
    const m = scene.meshes[0] as Mesh;
    expect(m.thinInstanceCount).toBe(2);
    const positions = () => m.thinInstanceGetWorldMatrices().map((t) => t.getTranslation());
    expect(positions()[0].x).toBeCloseTo(20);
    expect(positions()[0].y).toBeCloseTo(1.992);
    draw(w, { x: 4, z: 0 }, 1);
    expect(positions()[1].x).toBeCloseTo(20);
    setSurfaceQuality(scene, 'low');
    draw(w, { x: 4, z: 0 }, 1);
    expect(m.thinInstanceCount).toBe(1);
    draw(w, { x: 400, z: 0 }, 1);
    expect(m.isDisposed()).toBe(true);
    expect(scene.meshes).toHaveLength(0);
  } finally {
    engine.dispose();
  }
});
it('paints a fertility stage once on both sides of a streaming seam', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const tile = (x: number) => {
      const mesh = MeshBuilder.CreateGround('tile', { width: 20, height: 20 }, scene);
      mesh.position.x = x;
      mesh.computeWorldMatrix(true);
      const paintSplatAtLocal = vi.fn();
      const chunk = { getMesh: () => mesh, paintSplatAtLocal } as unknown as TerrainChunk;
      return { chunk, paintSplatAtLocal };
    };
    const a = tile(-10),
      b = tile(10),
      w = field(),
      origin = { x: 20, z: 0 };
    delete w['6,0'];
    paintWild([a.chunk], w, origin);
    paintWild([a.chunk, b.chunk], w, origin);
    expect(a.paintSplatAtLocal).toHaveBeenCalledTimes(1);
    expect(b.paintSplatAtLocal).toHaveBeenCalledTimes(1);
    expect(a.paintSplatAtLocal).toHaveBeenCalledWith(10, 0, 7, 'moss', 1, 'minimum');
  } finally {
    engine.dispose();
  }
});
