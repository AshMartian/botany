import '@/stores/terrainStore';
import { aimFloodlight, floodlightPose } from '@/models/building/FloodlightModel';
import { localGrowLight, setGrowLights } from '@/models/building/GrowLamps';
import { districtLights, mountFixture } from '@/models/scene/ColonyLights';
import { placedStructure } from '@/services/IndustrialInstances';
import { expect, it } from 'vitest';
import { Color3, NullEngine, PBRMaterial, Scene, Vector3 } from '@babylonjs/core';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { blueprintJourney, blueprintPower } from '@/models/building/BuildJourney';
import { createBuildingModel } from '@/models/building/BuildingModel';
import { FabricationCatalog } from '@/models/building/FabricationCatalog';
import { FLOODLIGHT, floodlightSettings } from '@/models/building/FloodlightSpec';
import { MachineRegistry } from '@/models/machines/MachineSDK';
import { signalMount } from '@/services/SignalMount';

function blueprint() {
  const bp = BuildRegistry.getById(FLOODLIGHT.id);
  if (!bp) throw Error('No floodlight');
  return bp;
}

it('locates a tier-one spotlight by common names and offers a wire input at its night rating', () => {
  const catalog = new FabricationCatalog();
  const bp = blueprint();
  expect(bp.tier).toBe(1);
  for (const phrase of ['floodlight', 'lamp', 'street light', 'streetlight', 'spotlight'])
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
    const tile = await createBuildingModel(bp, 'ghost_catalog_' + bp.id, scene);
    expect(tile.getChildMeshes().some((m) => m.name.endsWith('_pool'))).toBe(false);
    const preview = await createBuildingModel(bp, 'ghost_' + bp.id + '_123', scene);
    const pole = await createBuildingModel(bp, 'placed_lamp', scene);
    const pool = preview.getChildMeshes().find((m) => m.name.endsWith('_pool'));
    const marker = preview.getChildMeshes().find((m) => m.name.endsWith('_aim'));
    if (!pool || !marker) throw Error('Missing placement guide');
    expect(pool.isPickable || marker.isPickable).toBe(false);
    expect(
      pole.getChildMeshes().some((m) => m.name.endsWith('_pool') || m.name.endsWith('_aim'))
    ).toBe(false);
    expect(signalMount(pole, bp.id)).toBeUndefined();
    const lamp = pole.getChildMeshes().find((m) => m.material?.metadata?.floodlight);
    if (!lamp || !(lamp.material instanceof PBRMaterial)) throw Error('Missing fixture');
    expect(lamp.material.metadata.growLamp).toBe(true);
    expect(lamp.material.emissiveIntensity).toBeCloseTo(2.4);
    const { origin, direction } = FLOODLIGHT;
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

it('maps a local ground target back to the head angles, clamped at both stops', () => {
  for (const yaw of [-179, -90, 0, 50, 179]) {
    for (const tilt of [0, 21, 65]) {
      const { aim } = floodlightPose(floodlightSettings({ yaw, tilt }));
      expect(aim.y).toBeCloseTo(0);
      const pose = aimFloodlight(aim.x, aim.z);
      expect(pose.yaw).toBeCloseTo(yaw);
      expect(pose.tilt).toBeCloseTo(tilt);
    }
  }
  expect(aimFloodlight(0, 0).tilt).toBe(0);
  expect(aimFloodlight(1000, 0)).toEqual({ yaw: 90, tilt: 65 });
});

it('points each shared post independently and keeps the visible lens aligned to its live beam', async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const fixture = async (name: string) => {
      const root = await placedStructure(blueprint(), name, scene);
      const lens = root.getChildMeshes().find((m) => m.material?.metadata?.floodlight);
      if (!lens) throw Error('Missing floodlight lens');
      localGrowLight(root, lens);
      const mount = mountFixture(root, name, FLOODLIGHT.id);
      if (!mount || !(lens.material instanceof PBRMaterial))
        throw Error('Missing floodlight mount');
      return { root, lens, material: lens.material, mount };
    };
    const a = await fixture('a'),
      b = await fixture('b');
    expect(a.root.getChildMeshes().some((m) => m.isAnInstance && m.name.includes('_mast_'))).toBe(
      true
    );
    expect(a.material).not.toBe(b.material);
    const untouched = b.material.emissiveColor.clone();
    a.root.rotation.y = -Math.PI / 4;
    a.root.position.set(3, 1, -5);
    const lights = districtLights(scene);
    const levels = new Map([['a', { level: 0.25 }]]);
    const frame = () => lights.frame(Vector3.Zero(), levels, 'a');
    setGrowLights(a.root, 0.25);
    for (const [yaw, tilt, color] of [
      [87, 65, '#ff0066'],
      [-32, 0, '#1090ff'],
    ] as const) {
      const options = floodlightSettings({ yaw, tilt, color, strength: 0.5 });
      a.mount.point(options);
      a.root.computeWorldMatrix(true);
      a.lens.computeWorldMatrix(true);
      frame();
      const beam = lights.beams[0];
      const tint = Color3.FromHexString(color).toLinearSpace();
      expect(beam.diffuse.equals(tint)).toBe(true);
      expect(a.material.emissiveColor.equals(tint)).toBe(true);
      expect(a.material.emissiveIntensity).toBeCloseTo(2.4 * 0.25);
      expect(beam.intensity).toBeCloseTo(290 * 0.25);
      const axis = Vector3.TransformNormal(Vector3.Down(), a.lens.getWorldMatrix()).normalize();
      expect(Vector3.Dot(beam.direction, axis)).toBeCloseTo(1);
      const face = a.lens.getBoundingInfo().boundingBox.centerWorld.add(axis.scale(0.012));
      expect(Vector3.Distance(face, beam.position)).toBeLessThan(0.001);
      expect(b.material.emissiveColor.equals(untouched)).toBe(true);
    }
    a.mount.preview(0);
    frame();
    expect(lights.beams[0].intensity).toBe(0);
    a.mount.preview();
    frame();
    expect(lights.beams[0].intensity).toBeCloseTo(290 * 0.25);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
