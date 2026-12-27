import { detailSurface } from '@/models/scene/SurfaceMaterials';
import { Color3, Mesh, MeshBuilder, Scene, PBRMaterial, VertexBuffer } from '@babylonjs/core';
import type { CrewPose } from './CrewRoute';
import type { Resident } from './Residents';

export interface CrewSample {
  index: number;
  person: Resident;
  x: number;
  y: number;
  z: number;
  distance2: number;
  route: CrewPose;
}

// Keep equipped berths close up, then fill unused rig slots by distance. A small
// retention band prevents re-instantiation when walking along a boundary.
export function rigSlots(
  samples: CrewSample[],
  active: ReadonlyMap<number, unknown>,
  limit: number
) {
  const score = (s: CrewSample) =>
    (s.index < limit ? 0 : 1000) + s.distance2 - (active.has(s.index) ? 48 : 0);
  return samples
    .filter((s) => s.distance2 <= (active.has(s.index) ? 24 * 24 : 21 * 21))
    .sort((a, b) => score(a) - score(b))
    .slice(0, limit);
}

// Two vertex-coloured meshes serve the whole middle distance. There are no
// per-resident transform nodes, animation groups, skeletons or shadow casters.
function suit(scene: Scene, legs: boolean, name: string) {
  const parts: Mesh[] = [];
  const white = '#d0d6da',
    seal = '#26384e',
    orange = '#f07930';
  function part(mesh: Mesh, color: string, x: number, y: number, z: number) {
    mesh.position.set(x, y, z);
    const tint = Color3.FromHexString(color).toLinearSpace();
    const data = new Float32Array(mesh.getTotalVertices() * 4);
    for (let i = 0; i < data.length; i += 4) data.set([tint.r, tint.g, tint.b, 1], i);
    mesh.setVerticesData(VertexBuffer.ColorKind, data);
    parts.push(mesh);
  }
  function box(color: string, w: number, h: number, d: number, x: number, y: number, z: number) {
    part(MeshBuilder.CreateBox('panel', { width: w, height: h, depth: d }, scene), color, x, y, z);
  }
  if (legs) {
    // Origin on the hip. Each leg uses a separate transform in the same buffer.
    box(white, 0.155, 0.38, 0.18, 0, -0.16, 0);
    box(seal, 0.146, 0.39, 0.161, 0, -0.52, 0);
    box(white, 0.167, 0.19, 0.23, 0, -0.73, 0.031);
  } else {
    box(seal, 0.35, 0.23, 0.23, 0, 0.87, 0);
    part(
      MeshBuilder.CreateCylinder(
        'jacket',
        { height: 0.5, diameterTop: 0.47, diameterBottom: 0.35, tessellation: 8 },
        scene
      ),
      white,
      0,
      1.19,
      0
    );
    box(seal, 0.32, 0.51, 0.19, 0, 1.2, -0.237);
    box(orange, 0.285, 0.17, 0.065, 0, 1.28, 0.185);
    for (const side of [-1, 1]) {
      box(white, 0.123, 0.45, 0.164, side * 0.243, 1.194, 0);
      box(seal, 0.12, 0.166, 0.15, side * 0.241, 0.913, 0.05);
      box(orange, 0.136, 0.086, 0.17, side * 0.24, 1.3, 0);
    }
    part(
      MeshBuilder.CreateSphere('helmet', { diameter: 0.37, segments: 3 }, scene),
      white,
      0,
      1.59,
      0
    );
    box('#12354e', 0.293, 0.166, 0.135, 0, 1.59, 0.093);
  }
  const mesh = Mesh.MergeMeshes(parts, true);
  if (!mesh) throw Error('Could not assemble the crew silhouette.');
  mesh.name = name + (legs ? ' strides' : ' silhouettes');
  mesh.isPickable = false;
  mesh.doNotSyncBoundingInfo = true;
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.setEnabled(false);
  return mesh;
}

function batch(mesh: Mesh) {
  let matrices = new Float32Array(0);
  return {
    reserve(count: number) {
      if (count * 16 <= matrices.length) return;
      matrices = new Float32Array(16 * 2 ** Math.ceil(Math.log2(Math.max(16, count))));
      mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
    },
    write(index: number, x: number, y: number, z: number, sin: number, cos: number, pitch: number) {
      const start = index * 16;
      const c = Math.cos(pitch),
        s = Math.sin(pitch);
      // Yaw about the person's up axis, then stride about local X.
      matrices[start] = cos;
      matrices[start + 2] = -sin;
      matrices[start + 4] = sin * s;
      matrices[start + 5] = c;
      matrices[start + 6] = cos * s;
      matrices[start + 8] = sin * c;
      matrices[start + 9] = -s;
      matrices[start + 10] = cos * c;
      matrices[start + 12] = x;
      matrices[start + 13] = y;
      matrices[start + 14] = z;
      matrices[start + 15] = 1;
    },
    commit(count: number) {
      mesh.thinInstanceCount = count;
      mesh.setEnabled(count > 0);
      if (count) mesh.thinInstanceBufferUpdated('matrix');
    },
  };
}
export function crewCrowd(scene: Scene, name = 'Crew') {
  const body = suit(scene, false, name),
    legs = suit(scene, true, name);
  const material = new PBRMaterial('Crew suit colours', scene);
  material.roughness = 0.68;
  material.metallic = 0.13;
  detailSurface(material, 'cloth');
  body.material = legs.material = material;
  const upper = batch(body),
    lower = batch(legs);
  return (samples: CrewSample[], rosterCount: number, detailedCount: number, time: number) => {
    upper.reserve(samples.length);
    lower.reserve(samples.length * 2);
    const residents = samples.map(({ person, x, y, z, route }, i) => {
      const sin = Math.sin(route.facing),
        cos = Math.cos(route.facing);
      const pitch = Math.sin(time * 8 + person.id) * Math.min(0.35, route.speed * 0.32);
      const lift = 0.825 * (Math.cos(pitch) - 1);
      upper.write(i, x, y + lift, z, sin, cos, 0);
      lower.write(i * 2, x - 0.104 * cos, y + 0.825 + lift, z + 0.104 * sin, sin, cos, pitch);
      lower.write(i * 2 + 1, x + 0.104 * cos, y + 0.825 + lift, z - 0.104 * sin, sin, cos, -pitch);
      return { id: person.id, resident: person.name, bed: person.bed, job: route.job, x, y, z };
    });
    upper.commit(samples.length);
    lower.commit(samples.length * 2);
    body.metadata = {
      rosterCount,
      detailedCount,
      proxyCount: samples.length,
      hiddenCount: rosterCount - detailedCount - samples.length,
      residents,
    };
  };
}
