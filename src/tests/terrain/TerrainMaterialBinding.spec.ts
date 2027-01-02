import { expect, it, vi } from 'vitest';
import {
  Color3,
  Color4,
  MeshBuilder,
  NullEngine,
  PBRMaterial,
  Quaternion,
  RawTexture,
  Scene,
  type UniformBuffer,
  Vector3,
} from '@babylonjs/core';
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

it('binds observer-frame sky projection uniforms on native terrain and falls back on foot', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const material = new PBRMaterial('observer terrain', scene);
    const map = RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene);
    const textures = {
      regolith: map,
      mossTex: map,
      bumpyTex: map,
      flatTex: map,
      steepTex: map,
      jointMap: map,
      rockyTex: map,
      snowTex: map,
      waterIceDetail: map,
      co2IceDetail: map,
    } as ConstructorParameters<typeof TerrainBiomePlugin>[1];
    const plugin = new TerrainBiomePlugin(material, textures, map, map);
    const float3 = vi.fn();
    const float4 = vi.fn();
    const buffer = {
      updateFloat: vi.fn(),
      updateFloat3: float3,
      updateFloat4: float4,
      setTexture: vi.fn(),
    } as unknown as UniformBuffer;

    scene.clearColor = new Color4(0.8, 0.5, 0.3, 1);
    scene.metadata = { toSun: new Vector3(0, 1, 0) };
    plugin.bindForSubMesh(buffer, scene, engine);
    expect(float3).toHaveBeenCalledWith('tbHorizon', 0.8, 0.5, 0.3);
    expect(float3).toHaveBeenCalledWith('tbSun', 0, 1, 0);
    expect(float4).toHaveBeenCalledWith('tbSkyFrame', 0, 0, 0, 1);

    float3.mockClear();
    float4.mockClear();
    const sceneToSky = Quaternion.RotationAxis(Vector3.Right(), Math.PI / 2);
    scene.metadata.skyProjection = {
      sun: new Vector3(0.2, -0.4, 0.9),
      horizon: new Color3(0.15, 0.16, 0.23),
      sceneToSky,
    };
    plugin.bindForSubMesh(buffer, scene, engine);
    expect(float3).toHaveBeenCalledWith('tbHorizon', 0.15, 0.16, 0.23);
    expect(float3).toHaveBeenCalledWith('tbSun', 0.2, -0.4, 0.9);
    expect(float4).toHaveBeenCalledWith('tbSkyFrame', ...sceneToSky.asArray());
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
