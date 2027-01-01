import { FoundryFinish, LensTint, pigment } from '@/models/common/character/FoundryFinish';
import { bankIntegral } from '@/models/scene/FogBanks';
import { socketFace } from '@/models/common/character/Hardpoints';
import { shellKit } from '@/models/common/character/ShellKit';
import {
  contours,
  contourKeys,
  shapeChoices,
  shapeKeys,
  partKeys,
  mount,
  fittings,
  scaleKey,
  partColor,
  shiftKey,
  slideKey,
  tintKeys,
  tintKey,
  shellDefaults,
} from '@/models/common/character/BodyParts';
import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  LoadAssetContainerAsync,
  NullEngine,
  PBRMaterial,
  Scene,
  MaterialDefines,
  type UniformBuffer,
} from '@babylonjs/core';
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
  factoryBody,
  readFrame,
  favoriteName,
  signalLamp,
  paints,
} from '@/models/common/character/Workshop';

// Pre-workshop recipes remain fixtures for save compatibility.
const frames = {
  Pioneer: factoryBody(),
  Kestrel: {
    ...factoryBody(),
    width: 86,
    depth: 88,
    legs: 92,
    arms: 84,
    head: 92,
    paint: '#54c9c6',
    trim: '#eef6fb',
    optics: 'Twin',
    finish: 'Carbon',
  },
  Atlas: {
    ...factoryBody(),
    width: 120,
    depth: 125,
    legs: 124,
    arms: 126,
    boots: 115,
    hips: 115,
    paint: '#de573a',
    trim: '#fdc874',
    light: '#ffb940',
    finish: 'Hazard',
  },
};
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

test('favorite names use hull paint and never overwrite an existing title', () => {
  expect(favoriteName(frames.Atlas.paint, ['terr-a VERMILION', 'Terr-A Vermilion 2'])).toBe(
    'Terr-A Vermilion 3'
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

function rigJoints() {
  const model = JSON.parse(rig.toString('utf8', 4, 4 + rig.readUInt32LE(0)));
  const bones = new Map<string, number>();
  model.skins[0].joints.forEach((id: number, i: number) =>
    bones.set(model.nodes[id].name.replace(/^mixamorig/, ''), i)
  );
  return bones;
}

test('appearance data round-trips every independent control and rejects damaged favorites', () => {
  const frame = factoryBody();
  const allowed = equipment(6, true, true, true);
  for (const key of shapeKeys) frame[key] = shapeChoices[key][shapeChoices[key].length - 1];
  for (const key of contourKeys) frame[key] = contours[key][2];
  partKeys.forEach((p, i) => {
    frame[partColor(p)] = '#85c2aa';
    for (const tint of tintKeys) frame[tintKey(p, tint)] = '#db90f1';
    frame[shiftKey(p)] = i % 2 ? -100 : 100;
    frame[slideKey(p)] = i * 8;

    frame[mount(p)] = fittings[(i % (fittings.length - 1)) + 1];
    frame[scaleKey(p)] = 65 + i * 6;
  });
  expect(readFrame(JSON.parse(JSON.stringify(frame)), allowed)).toEqual(frame);
  const old = Object.fromEntries(
    Object.entries(frame).filter(([key]) => !(key in shellDefaults()))
  );
  expect(readFrame(old, allowed)).toEqual(factoryBody());
  for (const invalid of [
    { quad: 'Bad' },
    { footMount: 'bad' },
    { crown: NaN },
    { handColor: 'red' },
    { armScale: Infinity },
    { head_glass: 'orange' },
    { chestShift: NaN },
    { forearmSlide: '2' },
  ]) {
    expect(() => readFrame({ ...frame, ...invalid }, allowed)).toThrow('Invalid Terr-A setting');
  }
  expect(
    fittedFrame({ ...frame, headScale: 0, waistWidth: 999, armColor: 'var(--unknown)' }, allowed)
  ).toMatchObject({ headScale: 65, waistWidth: 132, armColor: '' });
});

test('mirrored regions have usable coating and attachment sockets across profile extremes', () => {
  const bones = rigJoints();
  const keys = Object.keys(equipment(6, true, true, true).shoulders);
  for (let i = 0; i < fittings.length - 1; i++) {
    const d = factoryBody();
    d.shoulders = keys[i % keys.length];
    for (const key of shapeKeys) d[key] = shapeChoices[key][i % shapeChoices[key].length];
    for (const key of contourKeys) d[key] = contours[key][i % 2 ? 1 : 2];
    d.head = d.width = d.arms = i % 2 ? 80 : 130;
    d.legs = d.hips = d.boots = i % 2 ? 130 : 80;
    const bare = fabricate(d, bones);
    for (const p of partKeys) {
      d[mount(p)] = fittings[1 + (i % (fittings.length - 1))];
      d[scaleKey(p)] = i % 2 ? 65 : 135;
      d[shiftKey(p)] = i % 2 ? 100 : -100;
      d[slideKey(p)] = i % 3 ? -100 : 100;
    }
    const fitted = fabricate(d, bones);
    expect(fitted.size).toBe(6);
    const regions = new Set([
      ...(bare.get('trim')?.parts ?? []),
      ...(bare.get('paint')?.parts ?? []),
    ]);
    expect(regions).toEqual(new Set(partKeys));
    const totals = (mesh: typeof fitted) => {
      const count = new Map<string, number>();
      for (const batch of mesh.values())
        batch.parts.forEach((part, i) => {
          const x = batch.positions[i * 3];
          const key = part + (partKeys.indexOf(part) < 5 ? '' : x > 0 ? 'Left' : 'Right');
          count.set(key, (count.get(key) ?? 0) + 1);
        });
      return count;
    };
    const next = totals(fitted);
    for (const [key, count] of totals(bare))
      expect(next.get(key), key + ' fitting ' + i).toBeGreaterThan(count);
    for (const [layer, batch] of fitted) {
      const vertices = batch.parts.length;
      expect(vertices).toBeLessThan(65536);
      expect(batch.positions).toHaveLength(vertices * 3);
      expect(batch.joints).toHaveLength(vertices * 4);
      expect(batch.normals.every(Number.isFinite)).toBe(true);
      expect(batch.positions.every(Number.isFinite)).toBe(true);
      const { indices: ids, parts, positions: v } = batch;
      for (let j = 0; j < ids.length; j += 3) {
        const a = ids[j],
          b = ids[j + 1],
          c = ids[j + 2];
        if (!parts[a] || parts[a] !== parts[b] || parts[b] !== parts[c])
          throw Error('Ambiguous triangle pick');
        const u = v[b * 3] - v[a * 3],
          y = v[b * 3 + 1] - v[a * 3 + 1],
          w = v[b * 3 + 2] - v[a * 3 + 2];
        const e = v[c * 3] - v[a * 3],
          f = v[c * 3 + 1] - v[a * 3 + 1],
          g = v[c * 3 + 2] - v[a * 3 + 2];
        if (Math.hypot(y * g - w * f, w * e - u * g, u * f - y * e) < 1e-12)
          throw Error('Degenerate ' + layer + ' ' + parts[a] + ' ' + i);
      }
    }
  }
});

test('both tube feet engage the tapered shin even when the ends sit at different heights', () => {
  const bones = rigJoints();
  for (const greave of ['Taper', 'Bulwark', 'Collar']) {
    for (const calf of [65, 142]) {
      const d = {
        ...factoryBody(),
        greave,
        calf,
        legs: calf === 65 ? 80 : 130,
        ankle: calf === 65 ? 128 : 65,
        shinScale: 135,
      };
      const base = fabricate(d, bones);
      const fitted = fabricate({ ...d, shinMount: 'Tube' }, bones);
      const metal = fitted.get('titanium');
      const first = base.get('titanium')?.parts.length;
      if (!metal || !first) throw Error('Missing rail metal');
      // Both metal collars must span the surface of the undecorated hull.
      for (const sign of [-1, 1]) {
        const joint = bones.get(sign > 0 ? 'LeftLeg' : 'RightLeg');
        if (joint === undefined) throw Error('Missing shin');
        const x = 0.101 * sign;
        const face = socketFace({ batches: base }, 'shin', joint, [x, 0.327, -0.014], 'x', sign);
        const posts = [-1, 1].map(() => ({ bottom: Infinity, top: -Infinity, y: 0, count: 0 }));
        for (let j = first; j < metal.parts.length; j++) {
          if (metal.joints[j * 4] !== joint) continue;
          const pos = metal.positions;
          const y = pos[3 * j + 1];
          const post = posts[y > 0.327 ? 1 : 0];
          post.bottom = Math.min(post.bottom, pos[3 * j] * sign);
          post.top = Math.max(post.top, pos[3 * j] * sign);
          post.y += y;
          post.count++;
        }
        for (const post of posts) {
          const shell = face(0, post.y / post.count - 0.327);
          expect(post.bottom).toBeLessThan(shell);
          expect(post.top).toBeGreaterThan(shell);
        }
      }
    }
  }
});

test('equipped tools stow cosmetic hand fittings without editing the saved measurements', () => {
  const d = { ...factoryBody(), handMount: 'Spike', handScale: 135, arms: 130, cuff: 142 };
  const bones = rigJoints();
  for (const hand of ['pickaxe', 'shovel'] as const) {
    const withTool = fabricate(d, bones, { hand });
    const withoutMount = fabricate({ ...d, handMount: 'None' }, bones, { hand });
    expect(withTool.get('trim')?.positions).toEqual(withoutMount.get('trim')?.positions);
  }
  expect(d).toMatchObject({ handMount: 'Spike', handScale: 135, cuff: 142 });
  expect(fabricate(d, bones).get('trim')?.parts.length).toBeGreaterThan(
    fabricate({ ...d, handMount: 'None' }, bones).get('trim')?.parts.length ?? Infinity
  );
});

test('opaque caps keep planar normals and every metal layer has independent UVs', () => {
  const kit = shellKit(factoryBody(), new Map([['Head', 0]]));
  for (const layer of ['paint', 'trim', 'frame', 'titanium'] as const)
    kit.plate('Head', layer, 0, 0, 0, 0.13, 0.11, 0.04);
  for (const batch of kit.finish().values()) {
    expect(batch.uvs).toHaveLength(batch.parts.length * 2);
    const top = batch.parts.flatMap((_, i) =>
      batch.positions[3 * i + 1] === 0.055 ? [batch.normals[3 * i + 1]] : []
    );
    expect(top.filter((n) => n > 0.99999)).toHaveLength(12);
    expect(top.some((n) => n < 0.95)).toBe(true);
  }
});

test('chest emission follows the fitted signal override without changing hull or visor tints', () => {
  const d = {
    ...factoryBody(),
    paint: '#0000ff',
    chest_light: '#00ff00',
    light: '#ff0000',
    brightness: 80,
  };
  const mesh = fabricate(d, rigJoints()).get('light');
  if (!mesh) throw Error('Missing emitter');
  const first = mesh.parts.indexOf('chest') * 4;
  const color = () => Array.from(pigment(mesh, 'light', d).slice(first, first + 3));
  expect(signalLamp(d)).toEqual({ hex: '#00ff00', strength: 0.8 });
  expect(color()).toEqual([0, 1, 0]);
  d.chest_light = '';
  expect(signalLamp(d).hex).toEqual('#ff0000');
  expect(color()).toEqual([1, 0, 0]);
  expect(signalLamp({ brightness: 999, chest_light: 'bad' })).toEqual({
    hex: factoryBody().light,
    strength: 1.6,
  });
  expect(signalLamp({ brightness: NaN }).strength).toBe(1);
});

test('applies refraction only to covered lenses and tracks sunlight through the existing suit uniforms', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const visor = new LensTint(new PBRMaterial('glass', scene), true);
    const diode = new LensTint(new PBRMaterial('light', scene), false);
    const defines = Object.assign(new MaterialDefines(), { TT_VISOR: false });
    visor.prepareDefines(defines);
    expect(defines.TT_VISOR).toBe(true);
    diode.prepareDefines(defines);
    expect(defines.TT_VISOR).toBe(false);
    const coating = new FoundryFinish(new PBRMaterial('paint', scene));
    const writes: number[][] = [];
    const buffer = { updateFloat4: (_key: string, ...values: number[]) => writes.push(values) };
    coating.dust = 0.25;
    coating.wear = 0.7;
    coating.signal = 0.8;
    scene.metadata = { toSun: { y: 1 }, climate: { dust: 0 } };
    coating.bindForSubMesh(buffer as unknown as UniformBuffer, scene);
    scene.metadata.climate.dust = 0.5;
    coating.bindForSubMesh(buffer as unknown as UniformBuffer, scene);
    scene.metadata.toSun.y = 0;
    coating.bindForSubMesh(buffer as unknown as UniformBuffer, scene);
    expect(writes).toEqual([
      [0.25, 0.7, 0.8, 1],
      [0.25, 0.7, 0.8, 0.55],
      [0.25, 0.7, 0.8, 0],
    ]);
    expect(scene.lights).toHaveLength(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('visor and fog bank shader injections compose without redeclaring fragment locals', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const visor = new LensTint(new PBRMaterial('fogged visor', scene), true);
    const finish = new FoundryFinish(new PBRMaterial('fogged coating', scene));
    const hook = 'CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION';
    const blocks = [
      finish.getCustomCode('fragment')[hook],
      visor.getCustomCode('fragment')?.[hook],
      bankIntegral,
    ];
    // With VERTEXCOLOR, TT_VISOR and TT_FOG_BANKS enabled, all three
    // injections share Babylon's main() scope. Preprocessor guards do not
    // provide GLSL lexical scope, so declarations must remain distinct.
    const declarations = (code: string) =>
      [...code.matchAll(/\b(?:float|int|bool|[biu]?vec[234]|mat[234])\s+(\w+)\s*(?:=|;)/g)].map(
        (match) => match[1]
      );
    for (const block of blocks) {
      expect(block).toBeTypeOf('string');
      expect(declarations(block!)).not.toHaveLength(0);
    }
    const locals = declarations(blocks.join('\n'));
    expect(new Set(locals).size, 'duplicate locals in the composed fragment shader').toBe(
      locals.length
    );
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

test('legacy paint, individual finishes and accessory tint stay independent', () => {
  const allowed = equipment(6, true, true, true);
  const legacy: Partial<Frame> = { ...factoryBody(), headColor: '#ff0000' };
  delete legacy.glass;
  delete legacy.titanium;
  const d = readFrame(legacy, allowed);
  expect(d.glass).toBe('#0c1929');
  d.headMount = 'Loop';
  const shell = fabricate(d, rigJoints());
  const paint = shell.get('paint'),
    trim = shell.get('trim'),
    signal = shell.get('light');
  if (!paint || !trim || !signal || !paint.fittingStart) throw Error('Missing layers');
  const at = (layer: Surface, key: 'paint' | 'trim' | 'light', i = layer.parts.indexOf('head')) =>
    Array.from(pigment(layer, key, d).slice(4 * i, 4 * i + 3));
  expect(at(trim, 'trim')).toEqual([1, 0, 0]);
  Object.assign(d, { head_trim: '#0000ff', head_light: '#00ff00', head_fitting: '#ffff00' });
  expect(at(trim, 'trim')).toEqual([0, 0, 1]);
  expect(at(paint, 'paint')).toEqual([1, 0, 0]);
  expect(at(signal, 'light')).toEqual([0, 1, 0]);
  expect(at(paint, 'paint', paint.fittingStart)).toEqual([1, 1, 0]);
});

test('fittings slide over their local face without dragging the base plate or its rig', () => {
  const d = { ...factoryBody(), backMount: 'Loop', dorsal: 'Fairing' };
  const coords = (frame: Frame) => {
    const layer = fabricate(frame, rigJoints()).get('paint');
    if (!layer?.fittingStart) throw Error('Missing accessory');
    const at = layer.fittingStart * 3;
    // The footprint shrinks near a boundary. Measure the center, not the first edge.
    const xs = layer.positions.slice(at).filter((_, i) => i % 3 === 0);
    const ys = layer.positions.slice(at).filter((_, i) => i % 3 === 1);
    return {
      panel: layer.positions.slice(0, at),
      x: (Math.max(...xs) + Math.min(...xs)) / 2,
      y: (Math.max(...ys) + Math.min(...ys)) / 2,
    };
  };
  const a = coords(d),
    b = coords({ ...d, backShift: 60, backSlide: -55 });
  expect(b.panel).toEqual(a.panel);
  expect(b.x - a.x).toBeCloseTo(0.04485, 4);
  expect(b.y).toBeLessThan(a.y);
});

test.each([80, 100, 130])(
  'Smooth hips at %i%% retain a lifted socket arch and recessed rear seam',
  (hips) => {
    const bones = rigJoints();
    const shell = fabricate(
      { ...factoryBody(), basin: 'Smooth', quad: 'Seamless', hips, legs: hips },
      bones
    );
    const paint = shell.get('paint');
    if (!paint) throw Error('Missing fairing');
    const vertices = paint.parts.flatMap((part, i) =>
      part === 'pelvis' ? [paint.positions.slice(3 * i, 3 * i + 3)] : []
    );
    const width = hips / 100;
    const low = (lo: number, hi: number) =>
      Math.min(
        ...vertices
          .filter(([x, , z]) => z >= -0.01 && Math.abs(x) >= lo * width && Math.abs(x) < hi * width)
          .map(([, y]) => y)
      );
    expect(Number.isFinite(low(0.13, 0.16))).toBe(true);
    expect(low(0.13, 0.16)).toBeGreaterThan(low(0, 0.01) + 0.096);
    const rear = (lo: number, hi: number) =>
      Math.min(...vertices.filter(([x]) => x >= lo * width && x <= hi * width).map(([, , z]) => z));
    const center = rear(-0.001, 0.001),
      left = rear(0.04, 0.09),
      right = rear(-0.09, -0.04);
    expect(left).toBeCloseTo(right, 5);
    expect(center - left).toBeGreaterThan(0.025);
    const metal = shell.get('titanium');
    if (!metal) throw Error('Missing journals');
    for (const side of ['Left', 'Right']) {
      for (const [part, proximal, distal] of [
        ['shin', 'UpLeg', 'Leg'],
        ['forearm', 'Arm', 'ForeArm'],
      ] as const) {
        const owners = new Set(
          metal.parts.flatMap((key, i) => (key === part ? [metal.joints[4 * i]] : []))
        );
        expect(owners.has(bones.get(side + proximal) as number)).toBe(true);
        expect(owners.has(bones.get(side + distal) as number)).toBe(true);
      }
    }
  }
);

test('edge rounding reshapes armor while the enclosed axle stays round', () => {
  const shape = (bevel: number) => {
    const kit = shellKit({ ...factoryBody(), bevel }, new Map([['joint', 0]]));
    kit.plate('joint', 'paint', 0, 0, 0, 0.2, 0.2, 0.1);
    kit.pivot('joint', 'frame', 0, 0, 0, 0.05, 0.2);
    return kit.batches;
  };
  const sharp = shape(45),
    round = shape(165);
  expect(sharp.get('paint')!.positions).not.toEqual(round.get('paint')!.positions);
  expect(sharp.get('frame')!.positions).toEqual(round.get('frame')!.positions);
});
