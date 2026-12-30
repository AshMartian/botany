// npx vite-node scripts/build-replicator.ts [output.glb]
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { NullEngine, PBRMaterial, Scene, VertexBuffer } from '@babylonjs/core';
import { createProceduralBuilding } from '../src/models/building/ProceduralBuildingBuilder';

// Rasterize workshop markings once at export time. No font or canvas work at runtime.
async function nameplate() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const data = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 512;
      c.height = 128;
      const g = c.getContext('2d');
      if (!g) throw Error('Canvas unavailable for the Terr-B nameplate');
      g.fillStyle = '#182735';
      g.fillRect(0, 0, 512, 128);
      g.fillStyle = '#F29336';
      g.fillRect(0, 0, 11, 128);
      g.fillStyle = '#f0f4eb';
      g.font = 'bold 69px sans-serif';
      g.fillText('TERR–B', 28, 76);
      g.font = 'bold 23px monospace';
      g.fillText('FABRICATION    /    05 KW', 31, 111);
      g.fillStyle = '#f88c34';
      for (let i = 0; i < 4; i++) {
        g.beginPath();
        const x = 352 + i * 35;
        g.moveTo(x, 20);
        g.lineTo(x + 21, 20);
        g.lineTo(x + 3, 76);
        g.lineTo(x - 18, 76);
        g.fill();
      }
      return c.toDataURL().split(',')[1];
    });
    return Buffer.from(data, 'base64');
  } finally {
    await browser.close();
  }
}

const engine = new NullEngine();
const scene = new Scene(engine);
const machine = createProceduralBuilding('replicator', 'Terr-B', scene);
const binary: Buffer[] = [];
const bufferViews: object[] = [],
  accessors: object[] = [],
  primitives: object[] = [],
  materials: object[] = [];
let byteLength = 0;
function view(bytes: Buffer) {
  const id =
    bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength }) - 1;
  const padding = Buffer.alloc(-bytes.byteLength & 3);
  binary.push(bytes, padding);
  byteLength += bytes.byteLength + padding.length;
  return id;
}
function accessor(source: ArrayLike<number>, size: number, position = false) {
  const array = size === 1 ? Uint16Array.from(source) : Float32Array.from(source);
  const bounds: { min?: number[]; max?: number[] } = {};
  if (position) {
    bounds.min = [Infinity, Infinity, Infinity];
    bounds.max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < array.length; i++) {
      bounds.min[i % 3] = Math.min(bounds.min[i % 3], array[i]);
      bounds.max[i % 3] = Math.max(bounds.max[i % 3], array[i]);
    }
  }
  return (
    accessors.push({
      bufferView: view(Buffer.from(array.buffer)),
      componentType: size === 1 ? 5123 : 5126,
      count: array.length / size,
      type: size === 1 ? 'SCALAR' : 'VEC' + size,
      ...bounds,
    }) - 1
  );
}
function primitive(
  pos: number[],
  normals: number[],
  uv: number[],
  indices: ArrayLike<number>,
  colors?: ArrayLike<number>
) {
  if (pos.length / 3 >= 65536) throw Error('16-bit index budget exceeded');
  // Convert the engine's left handed mesh basis to glTF.
  for (let i = 0; i < pos.length; i += 3) {
    pos[i + 2] *= -1;
    normals[i + 2] *= -1;
  }
  primitives.push({
    attributes: {
      POSITION: accessor(pos, 3, true),
      NORMAL: accessor(normals, 3),
      TEXCOORD_0: accessor(uv, 2),
      ...(colors ? { COLOR_0: accessor(colors, 4) } : {}),
    },
    indices: accessor(
      Array.from(indices).reduce<number[]>((out, _, i, a) => {
        if (i % 3 === 0) out.push(a[i], a[i + 2], a[i + 1]);
        return out;
      }, []),
      1
    ),
    material: materials.length - 1,
  });
}
const meshes: { primitives: object[] }[] = [];
const nodes: {
  name: string;
  mesh?: number;
  children?: number[];
  translation?: number[];
  rotation?: number[];
  scale?: number[];
}[] = [];
const sources = [machine, ...machine.getDescendants(false)].filter(
  (n) => !n.name.endsWith('_print_sparks')
);
for (const source of sources) {
  const n = source as import('@babylonjs/core').TransformNode;
  const q =
    n.rotationQuaternion ??
    (await import('@babylonjs/core')).Quaternion.FromEulerVector(n.rotation);
  nodes.push({
    name: n.name,
    translation: [n.position.x, n.position.y, -n.position.z],
    rotation: [-q.x, -q.y, q.z, q.w],
    scale: n.scaling.asArray(),
    children: sources.map((child, i) => (child.parent === n ? i : -1)).filter((i) => i >= 0),
  });
}
for (const mesh of machine.getChildMeshes().filter((m) => !m.name.endsWith('_print_sparks'))) {
  const m = mesh.material as PBRMaterial;
  materials.push({
    name: m.name,
    pbrMetallicRoughness: {
      baseColorFactor: [...m.albedoColor.asArray(), 1],
      metallicFactor: m.metallic,
      roughnessFactor: m.roughness,
    },
    emissiveFactor: m.emissiveColor.asArray(),
  });
  const channel = (kind: string) => Array.from(mesh.getVerticesData(kind) ?? []);
  const triangles = mesh.getIndices();
  if (!triangles) throw Error('Missing indices for ' + mesh.name);
  primitive(
    channel(VertexBuffer.PositionKind),
    channel(VertexBuffer.NormalKind),
    channel(VertexBuffer.UVKind),
    triangles,
    mesh.getVerticesData(VertexBuffer.ColorKind) ?? undefined
  );
  nodes[sources.indexOf(mesh)].mesh = meshes.length;
  meshes.push({ primitives: [primitives.pop()!] });
}
materials.push({
  name: 'Terr-B identification',
  pbrMetallicRoughness: {
    baseColorTexture: { index: 0 },
    metallicFactor: 0.2,
    roughnessFactor: 0.66,
  },
});
const pos: number[] = [],
  normals: number[] = [],
  uv: number[] = [],
  indices: number[] = [];
for (const s of [1, -1]) {
  const i = pos.length / 3;
  for (const [x, y] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ]) {
    pos.push(0.31 - x * s * 0.257, 0.398 + 0.06425 * y, s * 0.543);
    normals.push(0, 0, s);
    uv.push((x + 1) / 2, (1 - y) / 2);
  }
  indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
}
primitive(pos, normals, uv, indices);
nodes.push({ name: 'Terr-B identification', mesh: meshes.length });
nodes[0].children!.push(nodes.length - 1);
meshes.push({ primitives: [primitives.pop()!] });
const image = view(await nameplate());
const model = {
  asset: { version: '2.0', generator: 'Terraform Together / build-replicator.ts' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes,
  meshes,
  materials,
  textures: [{ source: 0 }],
  images: [{ mimeType: 'image/png', bufferView: image }],
  accessors,
  bufferViews,
  buffers: [{ byteLength }],
};
const json = Buffer.from(JSON.stringify(model));
const padded = Buffer.concat([json, Buffer.alloc(-json.length & 3, 32)]);
function uint(...values: number[]) {
  const result = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => result.writeUInt32LE(v, i * 4));
  return result;
}
writeFileSync(
  process.argv[2] ?? 'public/resources/graphics/prefabs/building/replicator.glb',
  Buffer.concat([
    uint(0x46546c67, 2, 28 + padded.length + byteLength, padded.length, 0x4e4f534a),
    padded,
    uint(byteLength, 0x004e4942),
    ...binary,
  ])
);
scene.dispose();
engine.dispose();
