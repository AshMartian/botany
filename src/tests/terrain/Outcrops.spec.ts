import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';
import { Matrix, Mesh, NullEngine, Ray, Scene, Vector3 } from '@babylonjs/core';
import { expect, it } from 'vitest';
import {
  BASALT_GROUP,
  basaltGeometry,
  outcropTransforms,
  OutcropField,
  type RockClearance,
} from '@/models/terrain/Scree';

function ground(grade: number) {
  const positions = new Float32Array(128 * 128 * 3);
  for (let z = 0; z < 128; z++)
    for (let x = 0; x < 128; x++) positions.set([x, 64 + grade * z, z], (x + 128 * z) * 3);
  return positions;
}

const empty = new Uint8Array(64 * 64 * 4);
const build = (grade: number, key = '91_46', exclusions: RockClearance[] = []) =>
  outcropTransforms(key, ground(grade), 128, empty, 64, exclusions);

it.each(['bed', 'slab', 'crag'] as const)(
  'uses a closed, weathered %s shell with seeded geometry and outward normals',
  (form) => {
    const mesh = basaltGeometry('4_8', form);
    expect(mesh.positions).toEqual(basaltGeometry('4_8', form).positions);
    expect(mesh.positions).not.toEqual(basaltGeometry('5_8', form).positions);
    if (!mesh.positions || !mesh.indices || !mesh.normals || !mesh.colors || !mesh.uvs)
      throw Error('incomplete mesh');
    expect(mesh.indices.length / 3).toBeLessThanOrEqual(150);
    expect(mesh.normals.length).toBe(mesh.positions.length);
    expect(mesh.colors.length).toBe((mesh.positions.length / 3) * 4);
    expect(mesh.uvs.length).toBe((mesh.positions.length / 3) * 2);
    expect(mesh.normals[mesh.normals.length - 5]).toBeGreaterThan(0.9);
    expect(mesh.normals[mesh.normals.length - 2]).toBeLessThan(-0.9);
    // Weld positions across the texture seam before checking topology.
    const welded: number[] = [];
    const ids = new Map<string, number>();
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const key = mesh.positions.slice(i, i + 3).join(',');
      const id = ids.get(key) ?? ids.size;
      ids.set(key, id);
      welded.push(id);
    }
    const edges = new Map<string, number>();
    const directed = new Set<string>();
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const uv = mesh.uvs;
      const u = mesh.indices[i] * 2,
        v = mesh.indices[i + 1] * 2,
        w = mesh.indices[i + 2] * 2;
      const area =
        (uv[v] - uv[u]) * (uv[w + 1] - uv[u + 1]) - (uv[w] - uv[u]) * (uv[v + 1] - uv[u + 1]);
      expect(Math.abs(area)).toBeGreaterThan(0.001);
      for (let j = 0; j < 3; j++) {
        const a = welded[mesh.indices[i + j]],
          b = welded[mesh.indices[i + ((j + 1) % 3)]];
        // A reversed triangle leaves a hole with back-face culling enabled.
        expect(directed.has(a + '_' + b)).toBe(false);
        directed.add(a + '_' + b);
        const edge = Math.min(a, b) + '_' + Math.max(a, b);
        edges.set(edge, (edges.get(edge) ?? 0) + 1);
      }
    }
    expect(new Set(edges.values())).toEqual(new Set([2]));
  }
);

it('clusters larger ledges on steep ground and keeps weighted bases embedded', () => {
  const flat = build(0),
    steep = build(0.8);
  expect(steep).toEqual(build(0.8));
  expect(steep).not.toEqual(build(0.8, '91_45'));
  expect(steep.length).toBeGreaterThan(flat.length * 2);
  expect(steep.length).toBeLessThanOrEqual(147);
  expect(Math.max(...steep.map((r) => r.radius))).toBeGreaterThan(2.65);
  expect(Math.max(...flat.map((r) => r.radius))).toBeLessThan(2.1);
  for (const rock of steep) {
    const m = rock.matrix;
    expect(m[13]).toBeLessThan(64 + 0.8 * m[14]);
    expect(m[13] + m[5]).toBeGreaterThan(64 + 0.8 * m[14]);
    expect(m.every(Number.isFinite)).toBe(true);
    expect(Math.hypot(m[0], m[1], m[2])).toBeGreaterThan(Math.hypot(m[8], m[9], m[10]));
  }
});

it('reserves buildings and resource nodes without rerolling adjacent formations', () => {
  const original = build(0.45);
  const exclusion = { x: original[1].x, z: original[1].z, radius: 4.8 };
  const expected = original.filter(
    (r) => Math.hypot(r.x - exclusion.x, r.z - exclusion.z) >= r.radius + exclusion.radius
  );
  expect(expected.length).toBeLessThan(original.length);
  expect(build(0.45, '91_46', [exclusion])).toEqual(expected);
  expect(outcropTransforms('91_46', ground(0.45), 128, empty.slice().fill(255), 64)).toHaveLength(
    0
  );
});

it('varies silhouettes and tints with grade, altitude and polar exposure', () => {
  const scarps = build(0.8);
  expect(new Set(scarps.map((s) => s.form)).size).toBe(3);
  expect(new Set(scarps.map((s) => s.tint[0])).size).toBeGreaterThan(10);
  const high = ground(0);
  for (let i = 1; i < high.length; i += 3) high[i] = 491;
  const plain = build(0);
  const ice = outcropTransforms('91_46', high, 128, empty, 64);
  expect(ice[0].tint[2]).toBeGreaterThan(plain[0].tint[2]);
  expect(build(0, '91_0')[0].tint[2]).toBeGreaterThan(plain[0].tint[2]);
});

it.each([true, false])(
  'keeps solid rocks visible and blocks motion, camera and ground picks (instancing %s)',
  (instanced) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    try {
      const parent = new Mesh('terrain', scene);
      parent.position.set(-64, 0, -64);
      const rocks = build(0.5);
      const rock = {
        ...rocks[0],
        x: 64,
        z: 64,
        matrix: new Float32Array(
          Matrix.Scaling(2.5, 2.2, 2.5).setTranslation(new Vector3(64, 0, 64)).m
        ),
      };
      const field = new OutcropField(parent, '91_46', [rock], instanced);
      const player = new Mesh('player', scene);
      player.ellipsoid.set(0.3, 0.89, 0.3);
      player.position.set(0, 0.9, -5);
      field.update(player.position);
      const contact = scene.getMeshByName('basalt_contact');
      if (!contact) throw Error('missing contact');
      expect(contact.isVisible).toBe(!instanced);
      expect(contact.collisionGroup).toBe(BASALT_GROUP);
      const batch = scene.meshes.find((m) => m.name.startsWith('outcrop_')) as Mesh;
      if (instanced) expect(batch.thinInstanceCount).toBe(1);
      const ray = new Ray(new Vector3(0, 1, -5), Vector3.Forward(), 10);
      expect(pickWorldRay(scene, ray, (m) => m.checkCollisions)?.pickedMesh).toBe(contact);
      expect(
        pickWorldRay(scene, ray, (m) => m.isPickable && m !== player && m !== parent)?.pickedMesh
      ).toBe(contact);
      for (let i = 0; i < 50; i++) {
        player.moveWithCollisions(new Vector3(0, 0, 0.1));
        player.computeWorldMatrix(true);
        field.update(player.position);
      }
      expect(player.position.z).toBeLessThan(-0.5);
      expect(player.position.z).toBeGreaterThan(-4);
      expect(contact.isDisposed()).toBe(false);
      if (instanced) expect(batch.thinInstanceCount).toBe(1);
      player.collisionMask = ~BASALT_GROUP;
      player.moveWithCollisions(new Vector3(0, 0, 6));
      expect(player.position.z).toBeGreaterThan(1);
      field.update(null);
      expect(contact.isDisposed()).toBe(true);
      field.update(Vector3.Zero());
      expect(scene.getMeshByName('basalt_contact')).toBeTruthy();
      field.replace([]);
      field.update(Vector3.Zero());
      expect(parent.getChildMeshes()).toHaveLength(0);
      field.replace(rocks);
      field.update(Vector3.Zero());
      if (instanced) {
        const draws = parent.getChildMeshes().filter((m) => m.isVisible) as Mesh[];
        expect(draws.length).toBeLessThanOrEqual(3);
        expect(draws.reduce((n, m) => n + m.thinInstanceCount, 0)).toBe(rocks.length);
        field.update(new Vector3(1000, 1, 1000));
        expect(scene.getMeshByName('basalt_contact')).toBeNull();
      }
      field.dispose();
      expect(parent.getChildMeshes()).toHaveLength(0);
    } finally {
      scene.dispose();
      engine.dispose();
    }
  }
);

it('favours broad low slabs on the plains and fractured rock fields on the ice cap', () => {
  const field = (row: number) =>
    Array.from({ length: 10 }, (_, i) => build(0, i + 10 + '_' + row)).flat();
  const plains = field(36),
    ice = field(0);
  expect(ice.length).toBeGreaterThan(plains.length * 1.5);
  expect(plains.filter((r) => r.form === 'slab').length).toBeGreaterThan(plains.length * 0.75);
  const tall = (rocks: typeof ice) => rocks.filter((r) => r.matrix[5] > r.radius * 0.48).length;
  expect(tall(ice)).toBeGreaterThan(tall(plains) + 20);
  expect(ice.filter((r) => r.tint[2] > r.tint[0]).length).toBeGreaterThan(ice.length * 0.9);
});

it('grounds the apron scatter outside both the footprint and road, leaving the bay clear', async () => {
  const { screeTransforms } = await import('@/models/terrain/Scree');
  const pad = { x: 64, z: 64, radius: 10, apron: true, bay: 0 };
  const road = { x: 76, z: 64, radius: 3 };
  const gravel = (apron: boolean, splat = empty) =>
    screeTransforms('0_36', ground(0), 128, splat, 64, [{ ...pad, apron }, road], [], true);
  const all = gravel(true),
    baseline = gravel(false);
  expect(all.length).toBeGreaterThan(baseline.length);
  expect(all).toEqual(gravel(true));
  const start = 408 * 16;
  const ordinary = screeTransforms('0_36', ground(0), 128, empty, 64, [pad, road]);
  expect(ordinary.length).toBeLessThanOrEqual(start);
  for (let i = ordinary.length; i < ordinary.length + all.length - baseline.length; i += 16) {
    const x = all[i + 12],
      z = all[i + 14];
    expect(Math.abs(x - pad.x)).toBeGreaterThanOrEqual(2.4);
    expect(Math.hypot(x - pad.x, z - pad.z)).toBeGreaterThan(10);
    expect(Math.hypot(x - road.x, z - road.z)).toBeGreaterThan(3);
    expect(all[i + 13]).toBe(64);
  }
  expect(gravel(true, empty.slice().fill(255))).toHaveLength(0);
});
