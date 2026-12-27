import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { LoadAssetContainerAsync, NullEngine, Scene } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { exportRobot, readRobot } from '@/models/common/character/TerrAExport';
import {
  fittedFrame,
  fabricate,
  type Surface,
  type Frame,
} from '@/models/common/character/TerrAShell';
import {
  equipment,
  frames,
  readFrame,
  favoriteName,
  paints,
} from '@/models/common/character/Workshop';

const rig = readFileSync('public/resources/graphics/characters/Terr-A.rig');
test('the robot export contains only unlocked appearance fields', () => {
  const state = { ...frames.Atlas, pack: 'Jets', left: 'Auger', width: 999, food: 42 };
  const frame = fittedFrame(state, equipment(1, false, false, false));
  expect(frame).toMatchObject({ pack: 'Cell', left: 'Bare', width: 130 });
  expect(frame).not.toHaveProperty('food');
  expect(fittedFrame(state, equipment(4, true, true, true))).toMatchObject({
    pack: 'Jets',
    left: 'Auger',
  });
});

test.each([
  frames.Pioneer,
  frames.Atlas,
  { ...frames.Kestrel, left: 'Scanner', right: 'Clamp', pack: 'Relay' },
  { ...frames.Pioneer, pack: 'Jets', left: 'Auger', optics: 'Beacon', finish: 'Lichen' },
])('Terr-A skinned GLB round trip for $pack / $left / $right', async (frame) => {
  const bytes = exportRobot(rig, frame);
  expect(readRobot(bytes, equipment(5, true, true, true))).toEqual(frame);
  expect(readRobot(bytes, equipment(1, false, false, false)).pack).toBe('Cell');
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const asset = await LoadAssetContainerAsync(bytes, scene, { pluginExtension: '.glb' });
    expect(asset.skeletons[0].bones.filter((b) => b.getIndex() >= 0)).toHaveLength(52);
    expect(asset.animationGroups.map((g) => g.name)).toEqual(
      expect.arrayContaining([
        'Idle',
        'Run',
        'Walk',
        'Sprint',
        'JumpStart',
        'JumpMiddle',
        'JumpFinish',
      ])
    );
    const shell = asset.meshes.filter((m) => m.skeleton);
    expect(shell).toHaveLength(6);
    for (const mesh of shell) {
      expect(mesh.getVerticesData('position')?.every(Number.isFinite)).toBe(true);
      expect(mesh.getVerticesData('matricesIndices')?.every((i) => i >= 0 && i < 52)).toBe(true);
    }
    asset.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('both socket pairs follow the selected proportions through every exported clip', async () => {
  const original = Buffer.from(rig);
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const spans: number[][][] = [];
    for (const size of [80, 130, 80]) {
      const frame = {
        ...frames.Pioneer,
        width: size,
        depth: size,
        head: size,
        arms: size,
        legs: size,
        hips: size,
        boots: size,
      };
      const bytes = exportRobot(rig, frame);
      const asset = await LoadAssetContainerAsync(bytes, scene, { pluginExtension: '.glb' });
      const positions = ['LeftShoulder', 'RightShoulder', 'LeftUpLeg', 'RightUpLeg'].map((name) => {
        const bone = asset.skeletons[0].bones.find((b) => b.name.endsWith(name));
        const node = bone?.getTransformNode();
        if (!node) throw Error('Missing socket ' + name);
        const samples = [node.position.x];
        for (const group of asset.animationGroups) {
          const track = group.targetedAnimations.find(
            (a) => a.target === node && a.animation.targetProperty === 'position'
          );
          if (!track) throw Error(group.name + ' lacks ' + name);
          for (const key of track.animation.getKeys()) samples.push(key.value.x);
        }
        return samples;
      });
      spans.push(positions);
      asset.dispose();
    }
    for (const [index, sign] of [1, -1, 1, -1].entries()) {
      const delta = spans[1][index][0] - spans[0][index][0];
      expect(delta * sign).toBeGreaterThan(index < 2 ? 10 : 3);
      // Preserve the slight motion in the original clips relative to rest.
      spans[1][index].forEach((x, i) => expect(x - spans[0][index][i]).toBeCloseTo(delta, 4));
    }
    expect(spans[2]).toEqual(spans[0]);
    expect(rig.equals(original)).toBe(true);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test.each([
  ['Chevron', 4],
  ['Honeycomb', 5],
] as const)('%s unlocks at level %i and embeds its relief in the GLB', (finish, level) => {
  const frame = { ...frames.Pioneer, finish };
  const bytes = exportRobot(rig, frame);
  expect(readRobot(bytes, equipment(level - 1, true, true, true)).finish).toBe('Satin');
  expect(readRobot(bytes, equipment(level, false, false, false))).toEqual(frame);
  const size = new DataView(bytes.buffer).getUint32(12, true);
  const model = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + size)));
  const primitive = model.meshes[0].primitives.find(
    (p: { material: number }) => model.materials[p.material].name === 'paint'
  );
  const tex = model.materials[primitive.material].normalTexture.index;
  const png = model.images[model.textures[tex].source];
  const view = model.bufferViews[png.bufferView];
  const start = 28 + size + view.byteOffset;
  expect(bytes.subarray(start, start + view.byteLength)).toEqual(
    new Uint8Array(readFileSync('src/assets/terr-a/' + finish + '.png'))
  );
  const uv = model.accessors[primitive.attributes.TEXCOORD_0];
  expect(uv.count).toBe(model.accessors[primitive.attributes.POSITION].count);
  const coords = new Float32Array(
    bytes.buffer,
    28 + size + model.bufferViews[uv.bufferView].byteOffset,
    uv.count * 2
  );
  expect(coords.every(Number.isFinite)).toBe(true);
  const indices = model.accessors[primitive.indices];
  const triangles = new Uint16Array(
    bytes.buffer,
    28 + size + model.bufferViews[indices.bufferView].byteOffset,
    indices.count
  );
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i] * 2,
      b = triangles[i + 1] * 2,
      c = triangles[i + 2] * 2;
    const area =
      (coords[b] - coords[a]) * (coords[c + 1] - coords[a + 1]) -
      (coords[c] - coords[a]) * (coords[b + 1] - coords[a + 1]);
    expect(Math.abs(area)).toBeGreaterThan(1e-8);
  }
});

test('favorite names use preset or hull paint and never overwrite an existing title', () => {
  expect(favoriteName(frames.Atlas.paint, ['terr-a ATLAS', 'Terr-A Atlas 2'])).toBe(
    'Terr-A Atlas 3'
  );
  expect(favoriteName(paints.Glacier, [])).toBe('Terr-A Glacier');
  expect(favoriteName('#345abb', [])).toBe('Terr-A #345ABB');
});

test('legacy favorites inherit clean standard parts and reject damaged recipes', () => {
  const allowed = equipment(1, false, false, false);
  const legacy: Partial<Frame> = { ...frames.Kestrel };
  for (const field of ['shoulders', 'core', 'visor', 'dust', 'wear'] as const) delete legacy[field];
  expect(readFrame(legacy, allowed)).toEqual(frames.Kestrel);
  expect(() => readFrame({ ...legacy, core: 'Corrupt' }, allowed)).toThrow('Unknown module');
  expect(() => readFrame({ ...legacy, wear: 'high' }, allowed)).toThrow('Invalid measurement');
  expect(readFrame({ ...legacy, dust: 130, wear: -10 }, allowed)).toMatchObject({
    dust: 100,
    wear: 0,
  });
});

test.each([
  ['Seismic', true, false, false],
  ['Nursery', false, true, false],
  ['Orbital', false, false, true],
] as const)('%s is earned only by its own milestone', (core, dug, green, landed) => {
  const favorite = {
    ...frames.Atlas,
    shoulders: 'Bastion',
    visor: 'Eclipse',
    core,
    dust: 46,
    wear: 27,
  };
  expect(readFrame(favorite, equipment(1, dug, green, landed))).toMatchObject({
    core,
    shoulders: dug ? 'Bastion' : 'Round',
    visor: 'Classic',
    dust: 46,
    wear: 27,
  });
  expect(readFrame(favorite, equipment(5, !dug, !green, !landed))).toMatchObject({
    core: 'Standard',
    visor: 'Eclipse',
  });
  expect(readFrame(favorite, equipment(3, true, true, true))).toEqual(favorite);
});

test.each([80, 100, 130])(
  'the %i%% thigh has a single shared ceramic / paint seam and a recessed bearing',
  (legs) => {
    const bones = new Map<string, number>();
    const model = JSON.parse(rig.toString('utf8', 4, 4 + rig.readUInt32LE(0)));
    model.skins[0].joints.forEach((id: number, index: number) =>
      bones.set(model.nodes[id].name.replace(/^mixamorig/, ''), index)
    );
    const batches = fabricate(
      { ...frames.Atlas, legs, wear: 70, shoulders: 'Bastion', visor: 'Eclipse', core: 'Orbital' },
      bones
    );
    const paint = batches.get('paint');
    const trim = batches.get('trim');
    const frame = batches.get('frame');
    if (!paint || !trim || !frame) throw Error('Missing thigh layer');
    expect(paint.rim).toHaveLength(paint.positions.length / 3);
    for (const side of ['Left', 'Right']) {
      const joint = bones.get(side + 'UpLeg');
      const vertices = (batch: Surface) =>
        batch.positions.flatMap((_, i) =>
          i % 3 === 0 && batch.joints[(i / 3) * 4] === joint
            ? [batch.positions.slice(i, i + 3)]
            : []
        );
      const sleeve = vertices(trim);
      const band = vertices(paint);
      const seam = Math.max(...sleeve.map((point) => point[1]));
      expect(Math.min(...band.map((point) => point[1]))).toBe(seam);
      const ring = (points: number[][]) =>
        new Set(points.filter((point) => point[1] === seam).map(String));
      expect(ring(band).size).toBe(16);
      expect(ring(band)).toEqual(ring(sleeve));
      for (const layer of [paint, trim]) {
        const atSeam = (id: number) =>
          layer.joints[id * 4] === joint && layer.positions[id * 3 + 1] === seam;
        const triangles = layer.indices.filter(
          (_, i, ids) => i % 3 === 0 && atSeam(ids[i]) && atSeam(ids[i + 1]) && atSeam(ids[i + 2])
        );
        expect(triangles).toEqual([]);
      }
      const center = side === 'Left' ? 0.101 : -0.101;
      const bearing = vertices(frame).filter((point) => point[1] > seam);
      expect(bearing.length).toBeGreaterThan(0);
      expect(
        Math.max(...bearing.map(([x, , z]) => Math.hypot(x - center, z + 0.003)))
      ).toBeLessThan((0.072 * legs) / 100);
    }
  }
);
