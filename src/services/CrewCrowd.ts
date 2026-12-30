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

// Two shared meshes plus a lazy unhelmeted variant. There are no
// per-resident transform nodes, animation groups, skeletons or shadow casters.
function suit(scene: Scene, legs: boolean, name: string, open = false) {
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
  function sleeve(
    color: string,
    y: number,
    height: number,
    top: number,
    bottom: number,
    x = 0,
    z = 0,
    depth = 1
  ) {
    const mesh = MeshBuilder.CreateCylinder(
      'suit',
      { height, diameterTop: top, diameterBottom: bottom, tessellation: 8 },
      scene
    );
    mesh.scaling.z = depth;
    part(mesh, color, x, y, z);
  }
  if (legs) {
    // Origin on the hip. Each leg uses a separate transform in the same buffer.
    sleeve(seal, -0.154, 0.39, 0.184, 0.145);
    sleeve(orange, -0.315, 0.074, 0.159, 0.166);
    sleeve(seal, -0.523, 0.375, 0.164, 0.122);
    sleeve(white, -0.681, 0.102, 0.155, 0.143);
    sleeve(seal, -0.76, 0.13, 0.15, 0.18, 0, 0.04, 1.49);
  } else {
    sleeve(seal, 0.936, 0.29, 0.296, 0.345, 0, 0, 0.79);
    sleeve(orange, 0.973, 0.048, 0.322, 0.336, 0, 0, 0.81);
    sleeve(white, 1.165, 0.26, 0.417, 0.313, 0, 0, 0.759);
    sleeve(seal, 1.347, 0.132, 0.339, 0.432, 0, 0, 0.76);
    sleeve(white, 1.42, 0.05, 0.22, 0.315);
    sleeve(seal, 1.463, 0.083, 0.184, 0.202);
    box(seal, 0.267, 0.31, 0.102, 0, 1.235, -0.17);
    for (const side of [-1, 1]) {
      sleeve(orange, 1.259, 0.27, 0.14, 0.109, side * 0.216);
      sleeve(seal, 1.021, 0.263, 0.117, 0.1, side * 0.228, 0.03);
      sleeve(white, 0.95, 0.054, 0.123, 0.117, side * 0.228, 0.03);
      sleeve(seal, 0.854, 0.106, 0.106, 0.073, side * 0.228, 0.056);
    }
    if (open) {
      // Tinted wraparound glasses read even at a distance of 20–120 m.
      part(
        MeshBuilder.CreateSphere(
          'lenses',
          { diameterX: 0.252, diameterY: 0.069, diameterZ: 0.146, segments: 3 },
          scene
        ),
        '#213643',
        0,
        1.58,
        0.081
      );
      box('#653b35', 0.062, 0.011, 0.026, 0, 1.522, 0.124);
      part(
        MeshBuilder.CreateSphere('head', { diameter: 0.252, segments: 4 }, scene),
        '#b98062',
        0,
        1.58,
        0.016
      );
      part(
        MeshBuilder.CreateSphere(
          'hair',
          { diameterX: 0.263, diameterY: 0.174, diameterZ: 0.26, segments: 4 },
          scene
        ),
        '#3b2823',
        0,
        1.653,
        -0.013
      );
    } else {
      part(
        MeshBuilder.CreateSphere('helmet', { diameter: 0.37, segments: 3 }, scene),
        white,
        0,
        1.59,
        0
      );
      box('#12354e', 0.293, 0.166, 0.135, 0, 1.59, 0.093);
    }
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
  let open: ReturnType<typeof batch> | undefined;
  return (samples: CrewSample[], rosterCount: number, detailedCount: number, time: number) => {
    if (!open && samples.some((s) => !s.route.sealed)) {
      const unsealed = suit(scene, false, name + ' unsealed', true);
      unsealed.material = material;
      open = batch(unsealed);
    }
    let closedCount = 0,
      openCount = 0;
    open?.reserve(samples.length);
    upper.reserve(samples.length);
    lower.reserve(samples.length * 2);
    const residents = samples.map(({ person, x, y, z, route }, i) => {
      const sin = Math.sin(route.facing),
        cos = Math.cos(route.facing);
      const pitch = Math.sin(time * 8 + person.id) * Math.min(0.35, route.speed * 0.32);
      const lift = 0.825 * (Math.cos(pitch) - 1);
      if (route.sealed) upper.write(closedCount++, x, y + lift, z, sin, cos, 0);
      else open?.write(openCount++, x, y + lift, z, sin, cos, 0);
      lower.write(i * 2, x - 0.104 * cos, y + 0.825 + lift, z + 0.104 * sin, sin, cos, pitch);
      lower.write(i * 2 + 1, x + 0.104 * cos, y + 0.825 + lift, z - 0.104 * sin, sin, cos, -pitch);
      return {
        id: person.id,
        resident: person.name,
        bed: person.bed,
        job: route.job,
        sealed: route.sealed,
        x,
        y,
        z,
      };
    });
    upper.commit(closedCount);
    open?.commit(openCount);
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
