import { it, expect } from 'vitest';
import { Color3, NullEngine, PBRMaterial, Scene, TransformNode } from '@babylonjs/core';
import { validSettings, assetSettings, assetFinishes } from '@/models/building/AssetSettings';
import { furnitureSpec, towerSpec } from '@/models/building/FurnitureSettings';
import { domeItems, domeIssue, domeSlots } from '@/models/building/DomeFurniture';
import {
  furniture,
  firstInterior,
  type Furnishing,
  type Item,
} from '@/models/building/InteriorLayout';
import { copyPlan, planIssue, presetPlan } from '@/models/building/FloorPlan';
import { createFurnishing, modularTower } from '@/models/building/ModularTower';

it('accepts only declared options, omits defaults and combines overrides on a single material', () => {
  const spec = furnitureSpec.seat;
  expect(validSettings(spec, undefined)).toBe(true);
  for (const value of [
    null,
    [],
    { color: '#fedcba' },
    { color: 'blue', light: 'warm' },
    { color: 1 },
    { finish: 'polished' },
  ])
    expect(validSettings(spec, value)).toBe(false);
  expect(assetSettings(spec, { color: 'original', finish: 'original' })).toBeUndefined();
  expect(assetSettings(spec, { color: 'original', finish: 'matte' })).toEqual({ finish: 'matte' });
  expect(assetFinishes(spec, { finish: 'gloss', color: 'jade' })).toEqual({
    fabric: { color: '#47c8a5', roughness: 0.16, metallic: 0.26 },
  });
  expect(assetFinishes(towerSpec, { color: 'blue', frame: 'jade' })).toEqual({
    shell: { color: '#4286d9' },
    frame: { color: '#47c8a5' },
  });
});

it('round-trips independent settings in a tower and a dome and rejects unsupported finishes', () => {
  const chair: Item = { kind: 'seat', turn: 1, ...domeSlots[0], settings: { color: 'blue' } };
  const dome = { blueprintId: 'habitat_dome_01', domeFurniture: [chair] };
  const cloned = domeItems(dome);
  expect(cloned).toEqual([chair]);
  expect(cloned[0].settings).not.toBe(chair.settings);
  expect(domeIssue(dome, [{ ...chair, settings: { light: 'warm' } }])).toBeTruthy();
  const plan = presetPlan();
  plan.settings = { color: 'coral', frame: 'blue' };
  const layout = firstInterior(plan.floors[1]);
  layout.items[0].settings = { color: 'jade' };
  plan.interiors = { 1: layout };
  const loaded = copyPlan(JSON.parse(JSON.stringify(plan)));
  expect(loaded).toEqual(plan);
  expect(loaded?.interiors?.[1].items[0].settings).not.toBe(layout.items[0].settings);
  expect(planIssue({ ...plan, settings: { light: 'warm' } })).toBeTruthy();
  layout.items[0].settings = { color: 'unknown' };
  expect(copyPlan(plan)).toBeUndefined();
});

function custom(root: TransformNode) {
  const materials = new Set(root.getChildMeshes().map((mesh) => mesh.material));
  return [...materials].filter(
    (m): m is PBRMaterial => m instanceof PBRMaterial && m.name.includes('_custom_')
  );
}
it('maps both color and secondary controls to real material batches for every catalog model', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    for (const kind of Object.keys(furniture) as Furnishing[]) {
      const lit = furnitureSpec[kind].some((field) => field.id === 'light');
      const model = createFurnishing(
        scene,
        kind,
        undefined,
        lit ? { color: 'jade', light: 'warm' } : { color: 'jade', finish: 'gloss' }
      );
      const finishes = custom(model);
      const paint = finishes.find((m) =>
        m.albedoColor.equalsWithEpsilon(Color3.FromHexString('#47c8a5').toLinearSpace())
      );
      expect(paint, kind).toBeDefined();
      if (lit)
        expect(
          finishes.some((m) => m.emissiveColor.r > 1),
          kind
        ).toBe(true);
      else expect(paint?.roughness, kind).toBe(0.16);
      model.dispose();
      expect(scene.materials.some((m) => finishes.includes(m as PBRMaterial))).toBe(false);
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
it('shares equal furniture finishes within a tower and keeps untouched floors and other buildings isolated', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const plan = presetPlan();
    const deck = firstInterior(plan.floors[0]);
    for (const item of deck.items) if (item.kind === 'seat') item.settings = { color: 'blue' };
    plan.interiors = { 0: deck };
    const root = modularTower(scene, 'placed_blue', plan);
    const other = modularTower(scene, 'placed_plain', presetPlan());
    expect(custom(root)).toHaveLength(1);
    expect(custom(other)).toHaveLength(0);
    root.dispose();
    expect(other.getChildMeshes().some((m) => m.material)).toBe(true);
    other.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
