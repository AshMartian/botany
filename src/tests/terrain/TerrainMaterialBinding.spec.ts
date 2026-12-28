import { expect, it, vi } from 'vitest';
import { MeshBuilder, NullEngine, PBRMaterial, RawTexture, Scene } from '@babylonjs/core';
import { TerrainBiomePlugin } from '@/models/terrain/TerrainMaterial';

vi.mock('@/models/terrain/OreCoordinates', () => ({
  engineToOre: (p: { x: number; y: number; z: number }) => ({
    x: p.x + 1000,
    y: p.y,
    z: p.z + 2000,
  }),
}));

it.each([false, true])(
  'binds each sector address on every draw, including cached/frozen material=%s',
  (frozen) => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    try {
      const material = new PBRMaterial('shared native and cave', scene);
      const map = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
      const plugin = new TerrainBiomePlugin(
        material,
        {} as ConstructorParameters<typeof TerrainBiomePlugin>[1],
        map,
        map
      );
      if (frozen) material.freeze();
      const writes: [string, number, number, number][] = [];
      vi.spyOn(material._uniformBuffer, 'updateFloat3').mockImplementation((key, x, y, z) => {
        writes.push([key, x, y, z]);
      });
      const native = MeshBuilder.CreatePlane('native', {}, scene);
      const first = MeshBuilder.CreatePlane('first', {}, scene);
      const second = MeshBuilder.CreatePlane('second', {}, scene);
      first.metadata = { nativeTerrainOffset: { x: 8, y: -32, z: 16 } };
      first.position.set(108, 168, 216);
      second.metadata = { nativeTerrainOffset: { x: 16, y: -32, z: 16 } };
      second.position.set(116, 168, 216);
      native.position.set(100, 200, 200);
      // This is the actual manager callback PBR invokes even when its material/effect
      // cache skips bindForSubMesh. Consecutive sectors share the exact same material.
      for (const mesh of [first, second, native]) {
        mesh.material = material;
        mesh.computeWorldMatrix(true);
        material._callbackPluginEventHardBindForSubMesh({ subMesh: mesh.subMeshes[0] });
      }
      expect(writes.filter((w) => w[0] === 'tbSectorOffset')).toEqual([
        ['tbSectorOffset', 8, -32, 16],
        ['tbSectorOffset', 16, -32, 16],
        ['tbSectorOffset', 0, 0, 0],
      ]);
      expect(plugin.registerForExtraEvents).toBe(true);
      expect(writes.filter((w) => w[0] === 'tbNoiseOffset')).toEqual([
        ['tbNoiseOffset', 1100, 200, 2200],
        ['tbNoiseOffset', 1100, 200, 2200],
        ['tbNoiseOffset', 1100, 200, 2200],
      ]);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  }
);
