// @vitest-environment node
import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resident, inspect, dress, eclipse, catalog } from '@/models/common/character/wardrobe.mjs';

const source = readFileSync(
  'public/resources/graphics/characters/settlers/' + resident('42', 0).profile + '.glb'
);

test('resident identity is stable when extending a roster or assigning a new job', () => {
  const group = Array.from({ length: 24 }, (_, i) => resident('42', i));
  expect(new Set(group.map((r) => r.id)).size).toBe(24);
  expect(group[0]).toEqual(resident('42', 0));
  expect(group[2].id).toBe(resident('42', 2, 'engineer').id);
  expect(group[2].face).toEqual(resident('42', 2, 'engineer').face);
  expect(group[2].face).not.toEqual(resident('43', 2).face);
  expect(() => resident('42', 0, '../engineer')).toThrow();
});
test('GLB variants preserve embedded clips and leave the source untouched', () => {
  const copy = Buffer.from(source);
  const r = resident('42', 0);
  const glb = dress(source, r);
  expect(Buffer.from(glb).equals(Buffer.from(dress(source, r)))).toBe(true);
  expect(
    Buffer.from(glb).equals(Buffer.from(dress(source, { ...r, pack: 'none', hairStyle: 'shaved' })))
  ).toBe(false);
  expect(glb.length).toBeLessThan(source.length);
  expect(source.equals(copy)).toBe(true);
  const { model } = inspect(glb);
  expect(model.animations.map((a) => a.name)).toEqual(
    expect.arrayContaining(['Idle', 'Walk', 'Run'])
  );
  expect(() => inspect(glb.subarray(0, 200))).toThrow();
});

test.each(catalog.profile)('Eclipse on %s exports one yoke and its satin finish', (profile) => {
  const r = { ...resident('42', 0), ...eclipse, profile };
  const bytes = dress(
    readFileSync('public/resources/graphics/characters/settlers/' + profile + '.glb'),
    r
  );
  const { end } = inspect(bytes);
  const doc = JSON.parse(new TextDecoder().decode(bytes.subarray(20, end)));
  expect(doc.asset.extras.colonist).toEqual(r);
  const pieces = doc.meshes[0].primitives.map((p: { extras: { part: string } }) => p.extras.part);
  expect(new Set(pieces.filter((part: string) => part.startsWith('torso:')))).toEqual(
    new Set(['torso:eclipse'])
  );
  const finish = doc.materials.find(
    (m: { name: string }) => m.name === 'satin'
  ).pbrMetallicRoughness;
  expect(doc.textures[finish.baseColorTexture.index].name).toBe('satin');
  expect(doc.textures[finish.metallicRoughnessTexture.index].name).toBe('grain');
});
