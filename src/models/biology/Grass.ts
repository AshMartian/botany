import { lightGrowth } from './GroveLight';
import {
  MaterialPluginBase,
  Mesh,
  PBRMaterial,
  type UniformBuffer,
  VertexData,
} from '@babylonjs/core';
import alea from 'alea';
import type { groundField } from './ForestFloor';
import { ramp } from './DomeProfile';

export const grassLimit = 5400;
const vertices = 7,
  indices = 15;

class Draft extends MaterialPluginBase {
  constructor(m: PBRMaterial) {
    super(m, 'GrassDraft', 166, {}, true, true);
    this.doNotSerialize = true;
  }
  getClassName() {
    return 'GrassDraft';
  }
  getUniforms() {
    return {
      ubo: [{ name: 'grassTime', size: 1, type: 'float' }],
      vertex: 'uniform float grassTime;',
    };
  }
  bindForSubMesh(buffer: UniformBuffer) {
    buffer.updateFloat('grassTime', (performance.now() * 0.001) % (Math.PI * 20));
  }
  getCustomCode(stage: string) {
    if (stage !== 'vertex') return null;
    return {
      CUSTOM_VERTEX_UPDATE_POSITION: `
      float grassPhase=dot(positionUpdated.xz,vec2(1.5,.83));
      float lift=smoothstep(.01,.38,positionUpdated.y);
      positionUpdated.xz+=lift*vec2(.042*sin(1.6*grassTime+grassPhase),
        .018*sin(3.4*grassTime+grassPhase*.8));
    `,
    };
  }
}

// One indexed batch. Each blade is a tapered quadratic ribbon, dark at
// the root with a rolled normal and a pale tip. The sequence is spatially
// shuffled so reducing the drawn prefix thins the whole bed uniformly.
export function grassBatch(floor: Mesh, field: ReturnType<typeof groundField>) {
  const rand = alea(floor.name + '/grass');
  const positions = new Float32Array(grassLimit * vertices * 3);
  const normals = new Float32Array(positions.length);
  const colors = new Float32Array(grassLimit * vertices * 4);
  const faces = new Uint16Array(grassLimit * indices);
  let count = 0;
  const ground = floor.getVerticesData('position');
  const tris = floor.getIndices();
  // Read the actual warped soil triangles once. Never raycast against other
  // plants, a different dome or the terrain below the pressure vessel.
  function surface(x: number, z: number) {
    if (!ground || !tris) return;
    for (let i = tris.length - 3; i >= 0; i -= 3) {
      const a = 3 * tris[i],
        b = 3 * tris[i + 1],
        c = 3 * tris[i + 2];
      const dx = ground[a] - ground[c],
        dz = ground[a + 2] - ground[c + 2];
      const ex = ground[b] - ground[c],
        ez = ground[b + 2] - ground[c + 2];
      const k = dx * ez - dz * ex;
      if (Math.abs(k) < 0.0001) continue;
      const u = ((x - ground[c]) * ez - (z - ground[c + 2]) * ex) / k;
      const v = ((z - ground[c + 2]) * dx - (x - ground[c]) * dz) / k;
      if (u >= 0 && v >= 0 && u + v <= 1)
        return u * ground[a + 1] + v * ground[b + 1] + (1 - u - v) * ground[c + 1];
    }
  }
  for (let j = 0; j < 4300 && count < grassLimit; j++) {
    const r = 6.47 * Math.sqrt(rand()),
      a = rand() * Math.PI * 2;
    const x = Math.sin(a) * r,
      z = Math.cos(a) * r;
    const { clear, shade, patch, wet } = field(x, z);
    if (wet > 0.12 || clear < 0.14 || rand() > 0.74 + 0.61 * patch) continue;
    const soil = surface(x, z);
    if (soil === undefined) continue;
    const size =
      (0.145 + 0.18 * rand()) * (1 + 0.37 * patch) * (0.63 + 0.37 * ramp(0.14, 0.75, clear));
    const warm = rand() ** 4;
    const n = 3 + Math.floor(rand() * 5);
    const start = 6.28 * rand();
    for (let k = 0; k < n && count < grassLimit; k++) {
      const heading = start + k * 2.4 + 0.3 * rand();
      const sn = Math.sin(heading),
        cs = Math.cos(heading);
      const h = size * (0.52 + rand() * 0.72);
      const bend = h * (0.18 + 0.56 * rand());
      const width = 0.009 + 0.013 * rand();
      const tint = 0.76 + 0.31 * rand();
      const offset = 0.008 + 0.078 * rand();
      const first = count * vertices;
      for (let i = 0; i < vertices; i++) {
        const t = Math.floor(i / 2) / 3;
        const side = i === 6 ? 0 : i % 2 ? 1 : -1;
        const w = side * width * (1 - 0.8 * t);
        const radius = offset + bend * t * t;
        const p = (first + i) * 3;
        positions[p] = x + sn * radius + cs * w;
        positions[p + 1] = soil - 0.125 + h * t * (1.18 - 0.18 * t);
        positions[p + 2] = z + cs * radius - sn * w;
        const roll = 0.44 * side;
        normals[p] = sn + cs * roll;
        normals[p + 1] = 0.63 + 0.57 * t;
        normals[p + 2] = cs - sn * roll;
        const c = (first + i) * 4;
        const value = shade * tint * (0.14 + 0.86 * t ** 0.79);
        colors[c] = value * (0.12 + 0.28 * warm + 0.085 * t);
        colors[c + 1] = value * (0.25 + 0.14 * t + 0.04 * warm);
        colors[c + 2] = value * (0.026 + 0.048 * t + 0.02 * warm);
        colors[c + 3] = 1;
      }
      for (let t = 0; t < 5; t++) {
        const f = count * indices + t * 3;
        faces[f] = first + t;
        faces[f + 1] = first + t + (t % 2 ? 2 : 1);
        faces[f + 2] = first + t + (t % 2 ? 1 : 2);
      }
      count++;
    }
  }
  const mesh = new Mesh(floor.name + '_grass', floor.getScene());
  const data = new VertexData();
  data.positions = positions.subarray(0, count * vertices * 3);
  data.normals = normals.subarray(0, count * vertices * 3);
  data.colors = colors.subarray(0, count * vertices * 4);
  data.indices = faces.subarray(0, count * indices);
  data.applyToMesh(mesh);
  mesh.parent = floor;
  mesh.position.y = 0.11;
  mesh.metadata = { decorative: true };
  mesh.isPickable = mesh.checkCollisions = false;
  mesh.receiveShadows = true;
  const m = new PBRMaterial(mesh.name + '_leaves', floor.getScene());
  mesh.material = m;
  lightGrowth(mesh, false);
  m.backFaceCulling = false;
  m.twoSidedLighting = true;
  m.roughness = 0.91;
  m.metallic = 0;
  m.specularIntensity = 0.11;
  if (!floor.getScene().getEngine().isWebGPU) new Draft(m);
  mesh.onDisposeObservable.addOnce(() => m.dispose(false, false));
  return {
    mesh,
    update(distance: number, forest: number) {
      const fade = 1 - ramp(11, 29, distance);
      const blades = Math.floor(count * fade * fade);
      mesh.setEnabled(blades > 0);
      if (!blades) return;
      mesh.subMeshes[0].indexCount = indices * blades;
      mesh.scaling.y = (0.09 + 0.91 * ramp(0, 0.44, forest)) * (0.56 + 0.44 * fade);
    },
  };
}
