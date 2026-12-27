import { test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { catalog, resident, dress, eclipse } from '@/models/common/character/wardrobe.mjs';
import { actor } from '@/services/CrewActor';
import { crewRoute } from '@/services/CrewRoute';
import {
  NullEngine,
  Scene,
  Vector3,
  LoadAssetContainerAsync,
  TransformNode,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';

import { furnishHabitat } from '@/models/building/HabitatInterior';
import { allocateBeds, SOL, type Population } from '@/services/Residents';

// Uniform bins expanded by the largest probe allow cheap, exact point-to-triangle
// checks against the merged, rounded bay meshes, including armrest cups.
type Face = { a: Vector3; b: Vector3; c: Vector3; name: string };
function binKey(x: number, y: number, z: number) {
  return x * 10000 + y * 100 + z;
}
function fixtures() {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const root = new TransformNode('Audit', scene);
  furnishHabitat(root);
  const bins = new Map<number, Face[]>();
  for (const mesh of root.getChildMeshes()) {
    if (mesh.metadata?.bayIndex < 0 || /new growth|leaves/.test(mesh.name)) continue; // Foliage can be touched.
    const idx = mesh.getIndices(),
      v = mesh.getVerticesData('position'),
      m = mesh.computeWorldMatrix(true);
    if (!idx || !v) throw new Error('Missing fixture geometry ' + mesh.name);
    const vertices = Array.from({ length: v.length / 3 }, (_, i) =>
      Vector3.TransformCoordinates(Vector3.FromArray(v, i * 3), m)
    );
    for (let i = 0; i < idx.length; i += 3) {
      const a = vertices[idx[i]],
        b = vertices[idx[i + 1]],
        c = vertices[idx[i + 2]];
      const face = { a, b, c, name: mesh.name };
      const lo = Vector3.Minimize(a, Vector3.Minimize(b, c))
        .subtractFromFloats(0.05, 0.05, 0.05)
        .scale(8)
        .floor();
      const hi = Vector3.Maximize(a, Vector3.Maximize(b, c))
        .addInPlaceFromFloats(0.05, 0.05, 0.05)
        .scale(8)
        .floor();
      for (let x = lo.x; x <= hi.x; x++)
        for (let y = lo.y; y <= hi.y; y++)
          for (let z = lo.z; z <= hi.z; z++) {
            const k = binKey(x, y, z);
            const faces = bins.get(k);
            if (faces) faces.push(face);
            else bins.set(k, [face]);
          }
    }
  }
  engine.dispose();
  return bins;
}
const bins = fixtures();

test.each(catalog.profile)(
  'Eclipse %s keeps gloves clear of the body and rigid furniture',
  async (profile) => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    const r = { ...resident('42', 0), ...eclipse, profile };
    const bytes = dress(
      readFileSync('public/resources/graphics/characters/settlers/' + r.profile + '.glb'),
      r
    );
    const source = await LoadAssetContainerAsync(new Uint8Array(bytes), scene, {
      pluginExtension: '.glb',
      pluginOptions: { gltf: { skipMaterials: true } },
    });
    const crew = actor(scene, source, 'Audit', true, r);
    try {
      expect(crew.pose).toBeDefined();
      expect(bins.size).toBeGreaterThan(0);
      const nodes = new Map(
        crew.root.getChildTransformNodes().map((n) => [n.name.split(' / ').pop(), n])
      );

      const pos = (name: string) => {
        const node = nodes.get(name);
        if (!node) throw new Error('Missing joint ' + name);
        return node.computeWorldMatrix(true).getTranslation();
      };
      const minimum: Record<string, { distance: number; t: number; part: string }> = {};
      const sample = (k: string, d: number, t: number, part: string) => {
        if (!minimum[k] || minimum[k].distance > d) minimum[k] = { distance: d, t, part };
      };
      const sides = ['Left', 'Right'];
      // Metre-scale spheres sample wrist, thumb, palm and three fingertips.
      const probes = ['', 'Thumb3', 'Middle1', 'Middle3', 'Index3', 'Pinky3'];
      const distanceToSegment = (p: Vector3, a: Vector3, b: Vector3) => {
        const axis = b.subtract(a);
        const u = Math.max(0, Math.min(1, Vector3.Dot(p.subtract(a), axis) / axis.lengthSquared()));
        return Vector3.Distance(p, a.add(axis.scale(u)));
      };
      const d: Population = { residents: [], clock: 0, nextResident: 1, settlers: 2 };
      allocateBeds(d, ['home']);
      // Sample the airlock and each approach, interaction and departure in the
      // tour at 20 Hz. The final two windows cover both offset live sofa seats.
      // Walking and rig clips start independently of the route clock. Exercise
      // both leading feet and quarter-strides through the helmet lift.
      const offsets = [0, 0.25, 0.5, 0.75];
      const fullTour = 106 * 20;
      const airlock = 7 * 20;
      for (let frame = 0; frame < fullTour + (offsets.length - 1) * airlock; frame++) {
        const extra = frame - fullTour;
        const phase = extra < 0 ? 0 : offsets[1 + Math.floor(extra / airlock)];
        const t = (extra < 0 ? frame : extra % airlock) / 20;
        if (t < 96 && ((t > 7 && t % 24 < 7) || t % 24 > 17)) continue;
        const bed = t >= 101 ? 1 : 0;
        const route =
          t < 96
            ? crewRoute(t, 0, 0, true)
            : crewRoute(105.6 + ((t - 96) % 5) + 4 * bed, bed, 0, true, '0123', d.residents[bed]);
        scene.onBeforeAnimationsObservable.notifyObservers(scene);
        crew.move(route.speed);
        for (const group of scene.animationGroups)
          if (group.isPlaying)
            group.goToFrame(group.from + (group.to - group.from) * ((t + phase) % 1));
        crew.pose?.(route.speed, route.removal, route);
        const hands = sides.map((side) =>
          probes.map((p, i) => ({
            part: side + 'Hand' + p + ' phase ' + phase,
            radius: [0.034, 0.013, 0.035, 0.013, 0.013, 0.013][i],
            p: pos(side + 'Hand' + p),
          }))
        );
        const hips = pos('Hips'),
          neck = pos('Neck'),
          head = pos('Head').add(new Vector3(0, 0.08, 0));
        const thighs = sides.map((side) => ({ hip: pos(side + 'UpLeg'), knee: pos(side + 'Leg') }));
        const sin = Math.sin(route.facing),
          cos = Math.cos(route.facing);
        for (const { part, radius, p } of hands.flat()) {
          const key = (t < 7 ? 'helmet' : route.job) + ' ';
          sample(key + 'torso', distanceToSegment(p, hips, neck) - radius - 0.132, t, part);
          sample(key + 'head', Vector3.Distance(p, head) - radius - 0.113, t, part);
          for (const { hip, knee } of thighs)
            sample(key + 'thigh', distanceToSegment(p, hip, knee) - radius - 0.075, t, part);

          const point = new Vector3(
            route.x + p.x * cos + p.z * sin,
            p.y + 0.36 * route.floor,
            route.z - p.x * sin + p.z * cos
          );
          if (t >= 96) {
            const other = 1 - bed;
            const neighbor = crewRoute(114 + 4 * other, other, 0, true, '0123', d.residents[other]);
            const hip = new Vector3(neighbor.x, 0.96, neighbor.z);
            sample(
              'adjacent seated torso',
              distanceToSegment(point, hip, hip.add(new Vector3(0, 0.72, 0))) - radius - 0.16,
              t,
              part
            );
          }
          const cell = point.scale(8).floor();
          for (const { a, b, c, name } of bins.get(binKey(cell.x, cell.y, cell.z)) ?? []) {
            const distance = Vector3.ProjectOnTriangleToRef(point, a, b, c, Vector3.Zero());
            if (Number.isFinite(distance))
              sample(route.job + ' furniture', distance - radius, t, part + ' ' + name);
          }
        }
        for (const a of hands[0])
          for (const b of hands[1])
            sample(
              (t < 7 ? 'helmet' : route.job) + ' gloves',
              Vector3.Distance(a.p, b.p) - a.radius - b.radius,
              t,
              a.part + ' ' + b.part
            );
      }
      // Every station must exercise the body checks. Most contacts are positive
      // clearance. Empty spatial bins mean the hand was far from all furniture.
      for (const task of ['helmet', 'tend', 'operate', 'rest', 'gather'])
        for (const category of ['torso', 'head', 'thigh', 'gloves'])
          expect(minimum[task + ' ' + category]).toBeDefined();
      expect(minimum['operate furniture']).toBeDefined();
      for (const [k, { t, distance, part }] of Object.entries(minimum)) {
        expect(
          distance,
          k + ' at ' + t + 's (' + part + '), clearance in metres'
        ).toBeGreaterThanOrEqual(0);
      }
    } finally {
      crew.dispose();
      source.dispose();
      engine.dispose();
    }
  },
  15000
);

function permutations(s: string): string[] {
  return s.length
    ? Array.from(s, (c) => permutations(s.replace(c, '')).map((suffix) => c + suffix)).flat()
    : [''];
}
test('a four-person sol keeps separate body lanes in every layout', () => {
  const d: Population = { residents: [], clock: 0, nextResident: 1, settlers: 4 };
  allocateBeds(d, ['home']);
  for (const layout of permutations('0123')) {
    let closest = Infinity,
      diagnostic = '';
    for (let frame = 0; frame < 20 * SOL; frame++) {
      const time = frame / 20;
      const poses = d.residents.map((r) => crewRoute(time, r.bed, 0, true, layout, r));
      for (let i = 0; i < poses.length; i++)
        for (let j = 0; j < i; j++) {
          const a = poses[i],
            b = poses[j];
          const distance = Math.hypot(a.x - b.x, a.z - b.z);
          if (distance < closest) {
            closest = distance;
            diagnostic = layout + ' at ' + time + ' s, beds ' + (i + 1) + ' and ' + (j + 1);
          }
        }
    }
    expect(closest, diagnostic).toBeGreaterThanOrEqual(0.5);
  }
});

test.each(catalog.profile)(
  '%s retains the preview stance and opposite arm swing on level ground',
  async (profile) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const recipe = { ...resident('42', 0), ...eclipse, profile };
    const bytes = dress(
      readFileSync('public/resources/graphics/characters/settlers/' + profile + '.glb'),
      recipe
    );
    const source = await LoadAssetContainerAsync(new Uint8Array(bytes), scene, {
      pluginExtension: '.glb',
      pluginOptions: { gltf: { skipMaterials: true } },
    });
    const crew = actor(scene, source, 'Gait', true, recipe);
    try {
      const joints = new Map(
        crew.root.getChildTransformNodes().map((n) => [n.name.split(' / ').pop(), n])
      );
      const pos = (name: string) => {
        const node = joints.get(name);
        if (!node) throw Error('Missing joint ' + name);
        return node.computeWorldMatrix(true).getTranslation();
      };
      const sample = (speed: number, phase: number) => {
        scene.onBeforeAnimationsObservable.notifyObservers(scene);
        crew.move(speed);
        const clip = scene.animationGroups.find((g) => g.isPlaying);
        if (!clip || !crew.pose) throw Error('Missing crew animation');
        clip.goToFrame(clip.from + phase * (clip.to - clip.from));
        const ankle = pos('LeftFoot'),
          hips = pos('Hips');
        const forearm = joints.get('LeftForeArm');
        if (!forearm?.rotationQuaternion) throw Error('Missing forearm rotation');
        const elbow = forearm.rotationQuaternion.clone();
        crew.pose(speed, 0);
        expect(pos('Hips').equalsWithEpsilon(hips, 1e-5)).toBe(true);
        expect(pos('LeftFoot').equalsWithEpsilon(ankle, 1e-5)).toBe(true);
        expect(forearm.rotationQuaternion.equalsWithEpsilon(elbow, 1e-5)).toBe(true);
        return { hand: pos('LeftHand').z, foot: pos('LeftFoot').z };
      };
      sample(0, 0);
      const front = sample(1.25, 0);
      const back = sample(1.25, 0.5);
      expect(front.foot - back.foot).toBeGreaterThan(0.55);
      expect(back.hand - front.hand).toBeGreaterThan(0.25);
    } finally {
      crew.dispose();
      source.dispose();
      engine.dispose();
    }
  }
);
