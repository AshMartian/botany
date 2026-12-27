import { expect, it } from 'vitest';
import { NullEngine, PBRMaterial, Scene, TransformNode } from '@babylonjs/core';
import { createPlacedArcology } from '@/models/building/Arcology';
import { planterSoil } from '@/models/building/PlanterSoil';

it('replaces lobby soil illumination with overhead lamps and keeps the shared finish alive when a tower is removed', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const a = createPlacedArcology(scene, 'a', 'residential_tower');
    const b = createPlacedArcology(scene, 'b', 'residential_tower');
    const soil = a.getChildMeshes().find((m) => m.material?.name === 'indoor_planter_soil');
    const light = a.getChildMeshes().find((m) => m.material?.name.endsWith('_grow_light'));
    if (!soil || !light || !(soil.material instanceof PBRMaterial))
      throw Error('Missing planter substrate or overhead lamp');
    expect(soil.material.emissiveColor.asArray().reduce((sum, c) => sum + c, 0)).toBe(0);
    expect(soil.material.metallic).toBe(0);
    expect(soil.material.roughness).toBeGreaterThan(0.9);
    expect(soil.getBoundingInfo().boundingBox.maximum.y).toBeLessThan(0.88);
    expect(light.getBoundingInfo().boundingBox.minimum.y).toBeGreaterThan(3.1);
    const texture = soil.material.albedoTexture?.getInternalTexture();
    a.dispose();
    expect(b.getChildMeshes().find((m) => m.material === soil.material)).toBeTruthy();
    expect(soil.material.albedoTexture?.getInternalTexture()).toBe(texture);
    const another = planterSoil(new TransformNode('custom planter', scene));
    expect(another).toBe(soil.material);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
