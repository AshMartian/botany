import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Mesh, NullEngine, Scene, Vector3, VertexData } from '@babylonjs/core';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';
import { useBuildingStore } from '@/stores/buildingStore';
import { gameSaves, terrainSchema } from '@/services/GameSaves';
import { freshStorage } from '@/tests/persistence/gameStorage';

freshStorage();
const spacing = 128 / 127;
const height = (mesh: Mesh, x: number, z = 64) =>
  mesh.getVerticesData('position')![(z * 128 + x) * 3 + 1];
let engine: NullEngine, scene: Scene, left: Mesh, right: Mesh;

function chunk(x: number) {
  const mesh = new Mesh(`terrain_chunk_${x}_0`, scene);
  mesh.position.x = x * 128;
  const data = new VertexData();
  data.positions = [];
  data.indices = [];
  for (let z = 0; z < 128; z++)
    for (let col = 0; col < 128; col++) {
      data.positions.push(col * spacing, 10, z * spacing);
      if (col < 127 && z < 127) {
        const i = z * 128 + col;
        data.indices.push(i, i + 128, i + 1, i + 1, i + 128, i + 129);
      }
    }
  data.normals = [];
  VertexData.ComputeNormals(data.positions, data.indices, data.normals);
  data.applyToMesh(mesh, true);
  return mesh;
}

beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
  left = chunk(0);
  right = chunk(1);
  TerrainModificationManager.getInstance().setScene(scene);
  useBuildingStore().placedBuildings = [];
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

describe('persistent Pioneer terrain crater', () => {
  it('commits an excavated bowl, raised rim, and matching seam with its receipt', async () => {
    const quote = TerrainModificationManager.getInstance().quoteImpactCrater(
      '0_0',
      new Vector3(128, 10, 64 * spacing),
      20
    );
    if (typeof quote === 'string') throw Error(quote);
    expect(quote.changed).toBe(true);
    expect(
      await quote.apply(async (tx) => {
        await tx.objectStore('terrain-metadata').put('impact-test', 'last-pioneer-crash');
      })
    ).toBe(true);
    expect(height(left, 127)).toBeCloseTo(height(right, 0));
    expect(height(left, 127)).toBeLessThan(10);
    expect(height(right, 4)).toBeLessThan(10);
    expect(height(right, 14)).toBeGreaterThan(10);
    const db = gameSaves().database(terrainSchema);
    expect(await db.get('terrain-metadata', 'last-pioneer-crash')).toBe('impact-test');
    const savedLeft: any = await db.get('terrain-chunks', '0_0');
    const savedRight: any = await db.get('terrain-chunks', '1_0');
    expect(savedLeft.vertexData.find((v: any) => v.x === 127 && v.y === 64).height).toBeCloseTo(
      height(left, 127)
    );
    expect(savedRight.vertexData.find((v: any) => v.x === 0 && v.y === 64).height).toBeCloseTo(
      height(right, 0)
    );
  });

  it('does not publish or save terrain when the required receipt fails', async () => {
    const quote = TerrainModificationManager.getInstance().quoteImpactCrater(
      '0_0',
      new Vector3(128, 10, 64 * spacing),
      20
    );
    if (typeof quote === 'string') throw Error(quote);
    await expect(quote.apply()).rejects.toThrow(/receipt/);
    await expect(
      quote.apply(async () => {
        throw Error('receipt failed');
      })
    ).rejects.toThrow('receipt failed');
    expect(height(left, 127)).toBe(10);
    expect(height(right, 0)).toBe(10);
    expect(await gameSaves().database(terrainSchema).get('terrain-chunks', '0_0')).toBeUndefined();
  });

  it('rejects a stale quote when the loaded surface changes before commit', async () => {
    const quote = TerrainModificationManager.getInstance().quoteImpactCrater(
      '0_0',
      new Vector3(128, 10, 64 * spacing),
      20
    );
    if (typeof quote === 'string') throw Error(quote);
    const positions = right.getVerticesData('position')!;
    positions[64 * 128 * 3 + 1] = 9;
    right.updateVerticesData('position', positions);
    expect(
      await quote.apply(async (tx) => {
        await tx.objectStore('terrain-metadata').put('stale', 'last-pioneer-crash');
      })
    ).toBe(false);
    expect(height(left, 127)).toBe(10);
    expect(
      await gameSaves().database(terrainSchema).get('terrain-metadata', 'last-pioneer-crash')
    ).toBeUndefined();
  });

  it('waits for all affected chunks before quoting a seam impact', () => {
    right.dispose();
    expect(
      TerrainModificationManager.getInstance().quoteImpactCrater(
        '0_0',
        new Vector3(128, 10, 64 * spacing),
        20
      )
    ).toBe('loading');
  });

  it('does not disturb a foundation in the crater radius', async () => {
    useBuildingStore().placedBuildings = [
      {
        id: 'protected',
        blueprintId: 'water_tank_01',
        position: { x: 128 + 8 * spacing, y: 10, z: 64 * spacing },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        placedByPlayerId: 'test',
      },
    ];
    const manager = TerrainModificationManager.getInstance();
    const centered = manager.quoteImpactCrater(
      '1_0',
      new Vector3(128 + 8 * spacing, 10, 64 * spacing),
      20
    );
    expect(typeof centered).toBe('object');
    if (typeof centered === 'string') throw Error(centered);
    expect(centered.changed).toBe(true);
    const quote = manager.quoteImpactCrater('0_0', new Vector3(128, 10, 64 * spacing), 20);
    if (typeof quote === 'string') throw Error(quote);
    expect(
      await quote.apply(async (tx) => {
        await tx.objectStore('terrain-metadata').put('impact-protected', 'last-pioneer-crash');
      })
    ).toBe(true);
    expect(height(right, 8)).toBe(10);
    expect(height(right, 0)).toBeLessThan(10);
  });
});
