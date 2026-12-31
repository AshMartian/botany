import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { NullEngine, PBRMaterial, Scene, Vector3 } from '@babylonjs/core';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { blueprintJourney, blueprintPower } from '@/models/building/BuildJourney';
import { createBuildingModel } from '@/models/building/BuildingModel';
import { FabricationCatalog } from '@/models/building/FabricationCatalog';
import { STREET_LIGHT } from '@/models/building/StreetLightSpec';
import { MachineRegistry } from '@/models/machines/MachineSDK';
import { signalMount } from '@/services/SignalMount';

function blueprint() {
  const bp = BuildRegistry.getById(STREET_LIGHT.id);
  if (!bp) throw Error('No street light');
  return bp;
}

it('locates a tier-one spotlight by common names and offers a wire input at its night rating', () => {
  const catalog = new FabricationCatalog();
  const bp = blueprint();
  expect(bp.tier).toBe(1);
  for (const phrase of ['lamp', 'street light', 'streetlight', 'spotlight'])
    expect(catalog.matches(bp, phrase)).toBe(true);
  expect(blueprintJourney(bp.id).label).toBe('Power grid');
  expect(blueprintPower(bp)).toContain('0.3 kW');
  expect(catalog.quote(bp, { iron: 2, wire: 1, silicon: 1 }).funded).toBe(true);
  expect(catalog.quote(bp, { iron: 2, wire: 0, silicon: 1 }).funded).toBe(false);
  expect(MachineRegistry.get(bp.id)).toMatchObject({
    powerDemandKw: 0.3,
    ports: [{ type: 'power', direction: 'in' }],
  });
});

it('rotates the preview pool with the lens without reserving or picking the beam area', async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const bp = blueprint();
    const preview = await createBuildingModel(bp, 'ghost_lamp', scene);
    const pole = await createBuildingModel(bp, 'placed_lamp', scene);
    const pool = preview.getChildMeshes().find((m) => m.name.endsWith('_pool'));
    const marker = preview.getChildMeshes().find((m) => m.name.endsWith('_aim'));
    if (!pool || !marker) throw Error('Missing placement guide');
    expect(pool.isPickable || marker.isPickable).toBe(false);
    expect(
      pole.getChildMeshes().some((m) => m.name.endsWith('_pool') || m.name.endsWith('_aim'))
    ).toBe(false);
    expect(signalMount(pole, bp.id)).toBeUndefined();
    const lamp = pole.getChildMeshes().find((m) => m.material?.metadata?.streetLight);
    if (!lamp || !(lamp.material instanceof PBRMaterial)) throw Error('Missing fixture');
    expect(lamp.material.metadata.growLamp).toBe(true);
    expect(lamp.material.emissiveIntensity).toBeCloseTo(2.4);
    const { origin, direction } = STREET_LIGHT;
    const axis = new Vector3(direction.x, direction.y, direction.z);
    const source = new Vector3(origin.x, origin.y, origin.z);
    const target = source.add(axis.scale(-origin.y / axis.y));
    for (const yaw of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
      preview.rotation.y = pole.rotation.y = yaw;
      const aim = Vector3.TransformCoordinates(target, pole.computeWorldMatrix(true));
      marker.computeWorldMatrix(true);
      pool.computeWorldMatrix(true);
      lamp.computeWorldMatrix(true);
      expect(
        pool.getBoundingInfo().boundingBox.intersectsPoint(new Vector3(aim.x, 0.08, aim.z))
      ).toBe(true);
      expect(Vector3.Distance(marker.getBoundingInfo().boundingBox.centerWorld, aim)).toBeLessThan(
        0.3
      );
      expect(
        Vector3.Distance(
          lamp.getBoundingInfo().boundingBox.centerWorld,
          Vector3.TransformCoordinates(source, pole.getWorldMatrix())
        )
      ).toBeLessThan(0.02);
    }
    const material = pool.material;
    preview.dispose();
    expect(scene.materials).not.toContain(material);
    expect(pole.isDisposed()).toBe(false);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
