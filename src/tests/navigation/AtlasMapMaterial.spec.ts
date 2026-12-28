import { expect, it } from 'vitest';
import { Color3, NullEngine, RawTexture, Scene, Texture } from '@babylonjs/core';
import { createAtlasMapMaterial } from '@/models/navigation/PlanetRenderer';

it('displays baked map RGB through one unlit color sampler without an additive white emissive texture', () => {
  const engine = new NullEngine(), scene = new Scene(engine);
  try {
    const texture = RawTexture.CreateRGBATexture(new Uint8Array([160, 100, 70, 255]), 1, 1, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
    const material = createAtlasMapMaterial('map-color', scene, texture);
    expect(material.diffuseTexture).toBe(texture);
    expect(material.emissiveTexture).toBeNull();
    expect(material.emissiveColor.equals(Color3.White())).toBe(true);
    expect(material.disableLighting).toBe(true);
    expect(material.specularColor.equals(Color3.Black())).toBe(true);
  } finally { scene.dispose(); engine.dispose(); }
});
