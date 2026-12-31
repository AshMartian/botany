import {
  MaterialDefines,
  NullEngine,
  Scene,
  TransformNode,
  Vector3,
  PBRMaterial,
} from '@babylonjs/core';
import { it, expect } from 'vitest';
import { climbingPath, hostTrees, vineTip } from '@/models/biology/ClimbingVines';
import { newHabitat } from '@/models/biology/Biosphere';
import { flowerView } from '@/models/biology/FlowerView';
import { wallRadius } from '@/models/biology/DomeProfile';
import { addPlant } from '@/models/biology/GrovePlants';
import { wildPlant, crossFlower } from '@/models/biology/FlowerGenes';
import { buildSpecimen } from '@/models/biology/Specimen';
import { plantReliefPixels } from '@/models/biology/PlantRelief';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import type { GroundPlan } from '@/models/biology/GroundPlan';

const vine = wildPlant('iris', 4, 'vine');
const plan: GroundPlan = {
  radius: wallRadius(0.11),
  glass: false,
  trunks: [],
  passages: [],
  fixtures: [],
};
function required<T>(value: T): NonNullable<T> {
  if (value == null) throw Error('Missing test fixture');
  return value;
}
function inGrove(test: (root: TransformNode, scene: Scene) => void) {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    test(new TransformNode('grove', scene), scene);
  } finally {
    scene.dispose();
    engine.dispose();
  }
}
it('winds along an actual sapling to the tip of a fork and preserves prior contact points', () => {
  inGrove((root) => {
    const node = buildSpecimen(root, wildPlant('iris', 0, 'tree'), 1);
    const axis = required(hostTrees.get(node))[0];
    const base = { x: 1.3, z: 0 };
    const path = required(
      climbingPath({ x: 0, z: 0 }, vine, plan, [{ axis, base, key: 'tree', scaleY: 1 }])
    );
    expect(path.kind).toBe('tree');
    const fork = axis.branches[vine.shapeSeed % 3];
    const target = fork.points[fork.points.length - 1].add(new Vector3(base.x, 0, 0));
    expect(Vector3.Distance(path.nodes[path.nodes.length - 1], target)).toBeLessThan(0.065);
    const mid = vineTip(path, 0.53),
      late = vineTip(path, 0.84);
    expect(mid.length).toBeLessThan(late.length);
    expect(mid.points.slice(0, -1)).toEqual(late.points.slice(0, mid.end));
    expect(vineTip(path, 0).points).toHaveLength(0);
    expect(vineTip(path, 1).points).toHaveLength(path.nodes.length);
    expect(
      path.normals.filter((n, i) => i > 10 && n.x * path.normals[i - 1].x < 0).length
    ).toBeGreaterThan(3);
  });
});

it('stays on the bark as a thin horizontal limb emerges through a thick trunk', () => {
  const axis = {
    points: [Vector3.Zero(), new Vector3(0, 3, 0)],
    radii: [0.34, 0.34],
    branches: [
      {
        points: [new Vector3(0, 2, 0), new Vector3(0.24, 2.05, 0), new Vector3(1.5, 2.38, 0)],
        radii: [0.095, 0.074, 0.021],
      },
    ],
  };
  for (let shapeSeed = 0; shapeSeed < 2; shapeSeed++) {
    const path = required(
      climbingPath({ x: 0, z: 1.4 }, { ...vine, shapeSeed }, plan, [
        { base: { x: 0, z: 0 }, key: 'thick', axis, scaleY: 1 },
      ])
    );
    for (const p of path.nodes.slice(10)) expect(Math.hypot(p.x, p.z + 1.4)).toBeGreaterThan(0.36);
  }
});

it('hugs the inner shell up to its crown, avoiding airlocks and joined passages', () => {
  const at = { x: 0, z: -6.6 };
  const g = { ...vine, size: 1.45 };
  const wall = required(climbingPath(at, g, plan, []));
  expect(wall.kind).toBe('membrane');
  expect(wall.nodes[wall.nodes.length - 1].y).toBeGreaterThan(11);
  for (const p of wall.nodes.slice(10)) {
    const gap = wallRadius(0.11 + p.y) - Math.hypot(p.x, p.z + at.z);
    expect(gap).toBeGreaterThan(0.09);
  }
  expect(climbingPath(at, g, plan, [], [], false)).toBeUndefined();
  expect(climbingPath(at, g, plan, [], [Math.PI])).toBeUndefined();
  expect(
    climbingPath(at, g, { ...plan, passages: [{ angle: Math.PI, depth: 6 }] }, [])
  ).toBeUndefined();
  expect(
    climbingPath(at, g, { ...plan, passages: [{ angle: Math.PI - 0.57, depth: 6 }] }, [])
  ).toBeUndefined();
  expect(climbingPath(at, g, { ...plan, glass: true }, [])).toBeUndefined();
  expect(climbingPath({ x: 0, z: 6.6 }, g, plan, [])).toBeUndefined();
});

it('follows the circumference and height of a grounded post and ignores low or suspended fixtures', () => {
  const post = { x: 1, z: -0.5, radius: 0.26, top: 2.35 };
  const route = (f: typeof post & { bottom?: number }) =>
    climbingPath({ x: 0, z: 0 }, vine, { ...plan, fixtures: [f] }, []);
  const path = required(route(post));
  expect(path.kind).toBe('fixture');
  for (const p of path.nodes.slice(10)) {
    expect(Math.hypot(p.x - post.x, p.z - post.z) - post.radius).toBeCloseTo(
      0.024 + 0.005 * vine.size,
      5
    );
    expect(p.y).toBeLessThan(post.top);
  }
  const short = required(route({ ...post, radius: 0.14, top: 0.67 }));
  const normal = short.normals[10];
  expect(
    short.normals
      .slice(10)
      .filter(
        (n, i) => i > 0 && Vector3.Dot(normal, n) * Vector3.Dot(normal, short.normals[i + 9]) < 0
      ).length
  ).toBeGreaterThanOrEqual(2);
  expect(route({ ...post, top: 0.08 })).toBeUndefined();
  expect(route({ ...post, bottom: 1 })).toBeUndefined();
});

it('rebuilds a vine planted first on host growth, clearing, death and streaming', () => {
  inGrove((root) => {
    const h = newHabitat('iris');
    h.growth = h.forest = 1;
    addPlant(h, crossFlower(vine, wildPlant('iris', 1, 'flower')), { x: 0, z: 0 }, 'sown');
    addPlant(h, wildPlant('iris', 0, 'tree'), { x: 1.2, z: 0 }, 'sown');
    const plants = required(h.plants);
    plants[0].growth = 1;
    const show = flowerView(root, false, () => plan);
    const mesh = () =>
      required(root.getChildMeshes().find((m) => m.metadata.speciesKey === plants[0].genes.key));
    show(h, 1);
    expect(mesh().metadata.climbing).toBeUndefined();
    plants[1].growth = 1;
    show(h, 1);
    expect(mesh().metadata.climbing).toBe('tree');
    const same = mesh();
    show(h, 1, undefined, 5);
    expect(mesh()).toBe(same);
    show(h, 20 ** 2);
    expect(mesh().metadata.climbing).toBe('tree');
    show(h, 40 ** 2);
    expect(root.getChildMeshes()).toHaveLength(0);
    show(h, 1);
    expect(mesh().metadata.climbing).toBe('tree');
    plants.pop();
    show(h, 1);
    expect(mesh().metadata.climbing).toBeUndefined();
    h.health = 0;
    show(h, 1);
    expect(root.getChildMeshes()).toHaveLength(0);
  });
});

it('shares one repeatable relief texture, respects quality and leaves unrelated tissue neutral', () => {
  const bytes = plantReliefPixels();
  const again = plantReliefPixels();
  expect(bytes.every((b, i) => b === again[i])).toBe(true);
  // Untagged tissue always samples the lower right quadrant. The two
  // new strips to its left must retain their own independent relief.
  for (let row = 256; row < 512; row++)
    expect(
      bytes.subarray(4 * (row * 512 + 256), 4 * ((row + 1) * 512)).every((b) => b === 128)
    ).toBe(true);
  for (const row of [312, 446]) {
    const band = bytes.subarray(4 * 512 * row, 4 * (512 * row + 256));
    expect(new Set(band.filter((_, i) => i % 4 === 0)).size).toBeGreaterThan(28);
  }
  for (let i = 0; i < 4; i++)
    expect(
      new Set(bytes.subarray(0, 1024 * 16).filter((_, k) => k % 4 === i)).size
    ).toBeGreaterThan(20);
  inGrove((root, scene) => {
    setSurfaceQuality(scene, 'low');
    const plant = (kind: 'tree' | 'mushroom') =>
      buildSpecimen(root, wildPlant('iris', 2, kind), 1).getChildMeshes()[0]
        .material as PBRMaterial;
    const tree = plant('tree'),
      cap = plant('mushroom');
    expect(tree.detailMap.texture).toBeFalsy();
    const defines = new MaterialDefines();
    const plugin = required(tree.pluginManager?.getPlugin('TissueUVs'));
    const mesh = required(root.getChildMeshes()[0]);
    plugin.prepareDefinesBeforeAttributes(defines, scene, mesh);
    expect(defines._needUVs).toBeFalsy();
    setSurfaceQuality(scene, 'high');
    plugin.prepareDefinesBeforeAttributes(defines, scene, mesh);
    expect(defines._needUVs).toBe(true);
    expect(required(tree.detailMap.texture).getInternalTexture()).toBeTruthy();
    expect(required(tree.detailMap.texture).getInternalTexture()).toBe(
      required(cap.detailMap.texture).getInternalTexture()
    );
    tree.dispose(false, true);
    expect(required(cap.detailMap.texture).getInternalTexture()).toBeTruthy();
    setSurfaceQuality(scene, 'low');
    expect(cap.detailMap.isEnabled).toBe(false);
  });
});
