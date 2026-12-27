import { expect, it, vi } from 'vitest';
import {
  FreeCamera,
  MeshBuilder,
  NullEngine,
  PBRMaterial,
  RawTexture,
  Scene,
  Vector3,
  type AbstractEngine,
  type ThinTexture,
  type UniformBuffer,
} from '@babylonjs/core';
import { applyGlassOptics, glassRelief } from '@/models/biology/GlassOptics';
import { Membrane } from '@/models/biology/Membrane';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';

it('bakes balanced slopes, mist and fine surface noise into a periodic tile', () => {
  const map = glassRelief();
  const side = Math.sqrt(map.length / 4);
  for (const channel of [0, 1, 2, 3]) {
    let total = 0,
      edges = 0,
      steps = 0;
    for (let i = channel; i < map.length; i += 4) {
      total += map[i];
      if (i % (side * 4) < 4) edges += Math.abs(map[i] - map[i + (side - 1) * 4]);
      else steps += Math.abs(map[i] - map[i - 4]);
    }
    expect(Math.abs(total / (side * side) - 128)).toBeLessThan(18);
    expect(steps).toBeGreaterThan(10000);
    expect(edges / side).toBeLessThan((steps / (side * (side - 1))) * 1.6);
  }
});

it('shares one colour and depth resolve between glass and membrane per view and skips secondary passes', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const cam = new FreeCamera('eye', Vector3.Zero(), scene);
    const pane = MeshBuilder.CreatePlane('pane', {}, scene);
    const glass = new PBRMaterial('glass', scene),
      skin = new PBRMaterial('skin', scene);
    applyGlassOptics(glass);
    applyGlassOptics(glass);
    const membrane = new Membrane(skin);
    expect(glass.backFaceCulling).toBe(false);
    expect(skin.alpha).toBeCloseTo(0.15);
    membrane.growth = 0.1;
    expect(skin.alpha).toBeCloseTo(0.99);
    membrane.growth = 0.6;
    expect(skin.alpha).toBeCloseTo(0.55, 1);
    membrane.growth = 1;
    membrane.health = 0;
    expect(skin.alpha).toBeCloseTo(0.99);
    membrane.health = 1;
    expect(skin.alpha).toBeCloseTo(0.15);
    const attachment = () =>
      RawTexture.CreateRGBATexture(new Uint8Array(4), 1, 1, scene).getInternalTexture();
    const target = {
      texture: attachment(),
      depthStencilTexture: attachment(),
      _MSAAFramebuffer: {},
      resolveMSAAColors: true,
      resolveMSAADepth: true,
      samples: 4,
      resolveMSAATextures: vi.fn(),
    };
    const render = {
      _currentRenderTarget: target,
      currentRenderPassId: cam.renderPassId,
      getRenderWidth: () => 800,
      getRenderHeight: () => 600,
    };
    const textures = new Map<string, ThinTexture | null>();
    const buffer = {
      updateFloat4: vi.fn(),
      setTexture: (key: string, map: ThinTexture | null) => textures.set(key, map),
    };
    const bind = (m: PBRMaterial) => {
      const plugin = m.pluginManager?.getPlugin('GlassOptics');
      if (!plugin) throw Error('No optics');
      plugin.bindForSubMesh(
        buffer as unknown as UniformBuffer,
        scene,
        render as unknown as AbstractEngine,
        pane.subMeshes[0]
      );
    };
    bind(glass);
    expect(textures.get('domeRelief')).toBeNull();
    setSurfaceQuality(scene, 'balanced');
    bind(glass);
    const tile = textures.get('domeRelief');
    expect(tile).toBeTruthy();
    expect(target.resolveMSAATextures).not.toHaveBeenCalled();
    setSurfaceQuality(scene, 'high');
    bind(glass);
    bind(skin);
    expect(textures.get('domeRelief')).toBe(tile);
    expect(textures.get('domeImage')?.getInternalTexture()).toBe(target.texture);
    expect(textures.get('domeDepth')?.getInternalTexture()).toBe(target.depthStencilTexture);
    expect(target.resolveMSAATextures).toHaveBeenCalledTimes(1);
    scene.incrementRenderId();
    render.currentRenderPassId++;
    bind(glass);
    expect(textures.get('domeImage')).toBeNull();
    render.currentRenderPassId = cam.renderPassId;
    target.samples = 1;
    bind(glass);
    target.samples = 4;
    pane.position.x = 105;
    pane.computeWorldMatrix(true);
    bind(glass);
    expect(target.resolveMSAATextures).toHaveBeenCalledTimes(1);
    pane.position.x = 0;
    pane.computeWorldMatrix(true);
    bind(glass);
    expect(target.resolveMSAATextures).toHaveBeenCalledTimes(2);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
