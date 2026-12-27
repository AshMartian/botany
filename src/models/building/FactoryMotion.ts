import {
  AbstractMesh,
  Color3,
  CreateBoxVertexData,
  CreateCylinderVertexData,
  Matrix,
  Mesh,
  PBRMaterial,
  Quaternion,
  Scene,
  TransformNode,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import type { BayKind } from '@/models/machines/FactoryBays';
import { detailSurface } from '@/models/scene/SurfaceMaterials';
import { elbow } from './FactoryMachines';
import type { Point } from './MachineParts';

const materials = new WeakMap<Scene, PBRMaterial>();
const one = Vector3.One();
const up = Vector3.Up();

/** One UV and vertex-colour batch per rigid body, including trim and fasteners. */
export class CargoParts {
  private parts: VertexData[] = [];

  private add(
    data: VertexData,
    tint: string,
    at: Point,
    rotation: Quaternion,
    drum?: { diameter: number; height: number }
  ) {
    const { positions: v, normals: n, uvs: uv } = data;
    if (!v || !n || !uv) throw Error('Cargo geometry needs positions, normals and UVs.');
    // Preserve cylindrical seams. Projecting a tangent from the radial normal
    // independently at every vertex would collapse U around a centred shaft.
    if (drum) {
      for (let i = 0, j = 0; i < n.length; i += 3, j += 2) {
        const end = Math.abs(n[i + 1]) > 0.999;
        uv[j] *= (drum.diameter * (end ? 1 : Math.PI)) / 3;
        uv[j + 1] *= (end ? drum.diameter : drum.height) / 3;
      }
    }
    data.transform(Matrix.Compose(one, rotation, Vector3.FromArray(at)));
    const rgb = Color3.FromHexString(tint).toLinearSpace();
    const colors = new Float32Array((4 * v.length) / 3);
    for (let i = 0, j = 0; i < v.length; i += 3, j += 4) {
      const shade = 0.93 + n[i + 1] * 0.07;
      colors[j] = rgb.r * shade;
      colors[j + 1] = rgb.g * shade;
      colors[j + 2] = rgb.b * shade;
      colors[j + 3] = 1;
      if (drum) continue;
      const vertical = Math.abs(n[i + 1]) < 0.707;
      uv[j / 2] = (vertical ? v[i] * n[i + 2] - v[i + 2] * n[i] : v[i]) / 3;
      uv[j / 2 + 1] = (vertical ? v[i + 1] : -v[i + 2] * Math.sign(n[i + 1])) / 3;
    }
    data.colors = colors;
    this.parts.push(data);
  }

  box(tint: string, at: Point, [width, height, depth]: Point, rotation: Point = [0, 0, 0]) {
    this.add(
      CreateBoxVertexData({ width, height, depth }),
      tint,
      at,
      Quaternion.FromEulerAngles(...rotation)
    );
  }

  drum(
    tint: string,
    at: Point,
    diameter: number,
    height: number,
    top = diameter,
    sides = 12,
    rotation: Point = [0, 0, 0]
  ) {
    this.add(
      CreateCylinderVertexData({
        diameterBottom: diameter,
        diameterTop: top,
        height,
        tessellation: sides,
      }),
      tint,
      at,
      Quaternion.FromEulerAngles(...rotation),
      { diameter: (diameter + top) / 2, height }
    );
  }

  link(tint: string, start: Point, end: Point, width: number, depth: number) {
    const span = Vector3.FromArray(end).subtractInPlace(Vector3.FromArray(start));
    const height = span.length();
    const pivot = Quaternion.FromUnitVectorsToRef(up, span.normalize(), Quaternion.Identity());
    this.add(
      CreateBoxVertexData({ width, height, depth }),
      tint,
      [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2, (start[2] + end[2]) / 2],
      pivot
    );
  }

  finish(name: string, scene: Scene) {
    let material = materials.get(scene);
    if (!material) {
      material = new PBRMaterial('industrial_trim', scene);
      material.metallic = 0.42;
      material.roughness = 0.48;
      detailSurface(material, 'casting');
      materials.set(scene, material);
    }
    const mesh = new Mesh(name, scene);
    const [first, ...rest] = this.parts;
    first.merge(rest).applyToMesh(mesh);
    mesh.material = material;
    mesh.receiveShadows = true;
    return mesh;
  }
}

const steel = '#b0c3ca',
  frame = '#344453',
  hazard = '#f59636';
function spindle(p: CargoParts) {
  p.drum(steel, [0, 3.105, 0], 0.39, 0.54);
  p.drum(frame, [0, 2.805, 0], 0.232, 0.58, 0.612);
  p.drum(hazard, [0, 2.99, 0], 0.62, 0.112);
  for (let i = 0; i < 5; i++) {
    const a = i * Math.PI * 0.4;
    p.link(
      i === 0 ? hazard : steel,
      [Math.sin(a) * 0.103, 2.51, Math.cos(a) * 0.103],
      [Math.sin(a + 0.52) * 0.273, 2.956, Math.cos(a + 0.52) * 0.273],
      0.074,
      0.089
    );
    p.box(
      frame,
      [0.308 * Math.sin(a), 2.99, 0.308 * Math.cos(a)],
      [0.104, 0.111, 0.029],
      [0, a, -0.4]
    );
  }
}

function crosshead(p: CargoParts) {
  p.box(hazard, [0, 2.29, 0], [2.098, 0.224, 1.48]);
  for (let i = -3; i <= 3; i++)
    p.box(frame, [i * 0.244, 2.29, 0.75], [0.108, 0.197, 0.022], [0, 0, -0.49]);
  for (const x of [-0.88, 0.88])
    for (const z of [-0.51, 0.51]) {
      p.drum(frame, [x, 2.36, z], 0.315, 0.277, undefined, 8);
      p.drum(steel, [x, 2.484, z], 0.28, 0.078, undefined, 8);
    }
  p.drum(steel, [0, 2.88, 0], 0.584, 1.03, undefined, 16);
  p.drum(frame, [0, 2.416, 0], 0.727, 0.111);
  p.drum(frame, [0, 2.056, 0], 0.958, 0.259, 1.095);
  p.drum(steel, [0, 1.956, 0], 0.984, 0.046);
}

function arm(p: CargoParts, side: number) {
  // Elbow-local tool centre line. In contact pose the jaws end 14.5 mm above the jig.
  const x = -side * 0.591,
    y = -0.804,
    z = 0.906;
  p.link('#dce3dc', [0, 0, 0], [x, y, z], 0.252, 0.287);
  p.link(hazard, [0, 0.084, 0.112], [x, y + 0.099, z + 0.126], 0.08, 0.083);
  p.drum(frame, [x, y, z], 0.402, 0.34, undefined, 12, [Math.PI / 2, 0, 0]);
  p.drum(hazard, [x, y, z + 0.173], 0.315, 0.076, undefined, 12, [Math.PI / 2, 0, 0]);
  p.drum(steel, [x, y, z + 0.212], 0.154, 0.039, undefined, 8, [Math.PI / 2, 0, 0]);
  p.drum(steel, [x, y - 0.27, z], 0.189, 0.384);
  p.drum('#6de5ed', [x, y - 0.422, z], 0.221, 0.065);
  p.box(frame, [x, y - 0.46, z], [0.141, 0.081, 0.278]);
  for (const dz of [-0.106, 0.106]) p.box(steel, [x, y - 0.55, z + dz], [0.101, 0.161, 0.061]);
}

const sources = new WeakMap<Scene, Map<string, Mesh>>();
const rigs = new WeakMap<TransformNode, AbstractMesh[]>();

export function setupFactoryMotion(cell: TransformNode, kind: BayKind, meshes: AbstractMesh[]) {
  if (rigs.has(cell) || cell.isDisposed()) return;
  const scene = cell.getScene();
  const templates = sources.get(scene) ?? new Map<string, Mesh>();
  sources.set(scene, templates);
  const moving: AbstractMesh[] = [];
  for (const side of kind === 'assembler' ? [-1, 1] : [0]) {
    const name =
      kind === 'assembler' ? 'gripper_' + side : kind === 'press' ? 'crosshead' : 'spindle';
    let master = templates.get(name);
    if (!master) {
      const parts = new CargoParts();
      if (kind === 'mill') spindle(parts);
      else if (kind === 'press') crosshead(parts);
      else arm(parts, side);
      master = parts.finish('source_' + name, scene);
      master.isVisible = master.isPickable = false;
      templates.set(name, master);
    }
    const instance = master.createInstance(cell.name + '_' + name);
    instance.isVisible = instance.isPickable = true;
    instance.parent = cell;
    if (side) instance.position.set(...elbow(side));
    meshes.push(instance);
    moving.push(instance);
  }
  rigs.set(cell, moving);
  updateFactoryMotion(cell, kind, 0);
}

function stroke(phase: number) {
  const t = Math.min(1, 2.55 * Math.max(0, Math.min(phase, 1 - phase)));
  return t * t * (3 - 2 * t);
}

/** Absolute pose from production progress. No clock, allocations or accumulated drift. */
export function updateFactoryMotion(cell: TransformNode, kind: BayKind, phase: number) {
  const moving = rigs.get(cell);
  if (!moving || cell.isDisposed()) return;
  if (kind === 'press') moving[0].position.y = -0.343 * stroke(phase);
  else if (kind === 'mill') {
    moving[0].rotation.y = phase === 1 ? 0 : phase * 6 * Math.PI;
    moving[0].position.y = -0.189 * stroke(phase);
  } else {
    moving[0].rotation.x = 0.36 * (stroke(phase * 2) - 1);
    moving[1].rotation.x = 0.36 * (stroke(phase * 2 - 1) - 1);
  }
}
