import {
  RawTexture,
  Texture,
  type Scene,
  Mesh,
  PBRMaterial,
  VertexData,
  type TransformNode,
} from '@babylonjs/core';
import alea from 'alea';
import { budAngles, ramp } from './DomeProfile';
import { gardenBeds } from './Garden';
import { flowerBeds } from './FlowerGenes';
import { grassBatch } from './Grass';
import { irrigationMirror } from './IrrigationMirror';

const plantingBeds = [...gardenBeds, ...flowerBeds];

type Point = { x: number; z: number };
const tiles = new WeakMap<Scene, ReturnType<typeof makeLoam>>();
function texture(scene: Scene, bytes: Uint8Array, size: number, name: string, scale: number) {
  const tile = RawTexture.CreateRGBATexture(
    bytes,
    size,
    size,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE
  );
  tile.name = name;
  tile.wrapU = tile.wrapV = Texture.WRAP_ADDRESSMODE;
  tile.gammaSpace = false;
  tile.uScale = tile.vScale = scale;
  tile.anisotropicFilteringLevel = 4;
  return tile;
}

// The high frequencies tile across every soil disk and living passage.
// The broad tint and contact shadows below are unique to each forest.
function makeLoam(scene: Scene) {
  const n = 256,
    rand = alea('forest-loam');
  const height = new Float32Array(n * n);
  for (let k = 4; k <= n; k *= 2) {
    const grid = Float32Array.from({ length: k * k }, () => rand() - 0.5);
    const gain = (4 / k) ** 0.38;
    for (let y = 0; y < n; y++) {
      const j = (y * k) / n,
        b = Math.floor(j),
        v = ramp(0, 1, j - b);
      for (let x = 0; x < n; x++) {
        const i = (x * k) / n,
          a = Math.floor(i),
          u = ramp(0, 1, i - a);
        const l = b * k,
          r = ((b + 1) % k) * k,
          next = (a + 1) % k;
        height[y * n + x] +=
          gain *
          ((1 - v) * ((1 - u) * grid[l + a] + u * grid[l + next]) +
            v * ((1 - u) * grid[r + a] + u * grid[r + next]));
      }
    }
  }
  const pigment = new Uint8Array(n * n * 4),
    normal = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const i = y * n + x,
        j = i * 4;
      const dx = (height[y * n + ((x + 1) % n)] - height[y * n + ((x + n - 1) % n)]) * 3;
      const dz = (height[((y + 1) % n) * n + x] - height[((y + n - 1) % n) * n + x]) * 3;
      const inv = 127 / Math.hypot(dx, dz, 1);
      normal[j] = 128 - dx * inv;
      normal[j + 1] = 128 - dz * inv;
      normal[j + 2] = 128 + inv;
      normal[j + 3] = 255;
      // Darken the pockets between grains and scatter ochre flakes through
      // the crust. The same relief defines the ragged waterline in the shader.
      const flake = rand() ** 11;
      const pocket = Math.max(
        0,
        (height[y * n + ((x + 2) % n)] +
          height[y * n + ((x + n - 2) % n)] +
          height[((y + 2) % n) * n + x] +
          height[((y + n - 2) % n) * n + x]) *
          0.25 -
          height[i]
      );
      const grain = Math.max(
        12,
        Math.min(222, 154 + 130 * height[i] - 173 * pocket + 75 * (rand() - 0.5) + 58 * flake)
      );
      pigment[j] = grain * (1 + 0.14 * flake);
      pigment[j + 1] = grain;
      pigment[j + 2] = grain * (0.91 - 0.3 * flake);
      pigment[j + 3] = Math.min(255, Math.max(0, 128 + 228 * height[i]));
    }
  return {
    color: texture(scene, pigment, n, 'Granular loam', 0.79),
    normal: texture(scene, normal, n, 'Loam relief', 0.79),
  };
}

export function forestFloor(mesh: Mesh) {
  const scene = mesh.getScene();
  if (!(mesh.material instanceof PBRMaterial)) return;
  const bank = tiles.get(scene) ?? makeLoam(scene);
  tiles.set(scene, bank);
  const m = mesh.material;
  // A building may dispose its materials and textures together. Retain the
  // scene's shared GPU tiles independently of any individual forest.
  const color = bank.color.clone(),
    relief = bank.normal.clone();
  m.albedoTexture = color;
  m.bumpTexture = relief;
  m.onDisposeObservable.addOnce(() => {
    if (color.getInternalTexture()) color.dispose();
    if (relief.getInternalTexture()) relief.dispose();
  });
  mesh.receiveShadows = true;
  m.roughness = 0.97;
  m.specularIntensity = 0.14;
  m.albedoColor.set(1.5, 1.4, 1.55);
}

function ray(angle: number, width: number, length = 13) {
  return { sn: Math.sin(angle), cs: Math.cos(angle), width, length };
}

// Water collects in shallow depressions on both sides of the walkway.
// This field is also sampled by the grass generator to keep the pools open.
export function wetBank(x: number, z: number, glass: boolean) {
  if (Math.abs(x) > 3.4 || z < -4.3 || z > (glass ? 9 : 4)) return 0;
  const px = x + 0.077 * Math.sin(5.8 * z + 2.6 * x) + 0.035 * Math.sin(11 * x - 7.4 * z);
  const pz = z + 0.12 * Math.sin(5.9 * x - z) + 0.071 * Math.cos(6 * z + 8.1 * x);
  function pool(a: number, b: number, w: number, h: number) {
    return ((px - a) / w) ** 2 + ((pz - b) / h) ** 2;
  }
  const d = Math.min(
    pool(-1.67, 0.98, 0.62, 1.03),
    pool(-2.14, 0.46, 0.48, 0.46),
    pool(1.57, 2.24, 0.47, 1.17),
    pool(1.81, 1.46, 0.51, 0.58),
    pool(1.47, -2.28, 0.86, 0.41),
    pool(-1.82, -2.84, 0.54, 0.78),
    glass ? Math.min(pool(-1.71, 5.67, 0.64, 1.53), pool(1.53, 7.6, 0.48, 0.71)) : 2
  );
  return 1 - ramp(0.14, 1.33, d);
}

// One field describes the boundaries for both dirt and raised blades.
// Distances are evaluated in the local metre frame before dome growth.
export function groundField(angles: readonly number[], trunks: readonly Point[], glass = false) {
  const paths = [
    ray(0, 1),
    ...angles.map((a) => ray(a, 0.91)),
    ...(glass ? [] : gardenBeds.map((p) => ray(Math.atan2(p.x, p.z), 0.44, Math.hypot(p.x, p.z)))),
  ];
  return (x: number, z: number) => {
    let trail = Math.hypot(x, z) - 1.25;
    for (const route of paths) {
      const along = x * route.sn + z * route.cs;
      if (along < 0 || along > route.length) continue;
      const side = x * route.cs - z * route.sn;
      const wander = 0.13 * Math.sin(along * 1.31 + route.sn) * Math.min(1, along / 2);
      trail = Math.min(trail, Math.abs(side + wander) - route.width);
    }
    // Protect the full sweep of both airlock leaves.
    if (!glass) trail = Math.min(trail, Math.max(Math.abs(x) - 1.62, 4.05 - z));
    let contact = 2;
    for (const p of trunks) {
      const dx = x - p.x,
        dz = z - p.z;
      if (Math.abs(dx) < 2 && Math.abs(dz) < 2)
        contact = Math.min(contact, Math.sqrt(dx * dx + dz * dz) - 0.38);
    }
    if (glass) {
      // The raised viewing deck, sleepers and glasshouse curb are permanent.
      contact = Math.min(contact, Math.hypot(x, z - 0.463) - 1.21, 10.06 - Math.hypot(x, z));
      if (z > 1.38)
        contact = Math.min(contact, Math.abs(x - 0.105 * Math.sin((10.05 - z) * 1.095)) - 1.01);
    } else
      for (const p of plantingBeds) {
        const dx = x - p.x,
          dz = z - p.z;
        contact = Math.min(contact, Math.sqrt(dx * dx + dz * dz) - 0.94);
      }
    const patch =
      0.47 * Math.sin(2 * x + Math.sin(z * 3)) +
      0.32 * Math.cos(z * 1.56 - x * 1.1) +
      0.21 * Math.sin(x * 6.41 + z * 3.51);
    const path = ramp(-0.16, 0.43, trail + 0.23 * patch);
    const shade = 0.21 + 0.79 * ramp(-0.18, 0.75, contact);
    const wet = wetBank(x, z, glass) * ramp(-0.14, 0.18, contact);
    return { path, shade, patch, wet, clear: Math.min(trail - 0.02, contact) };
  };
}

// Use the floor's changing XZ projection so that tracks reach new seams
// and keep their real width when the pressure envelope is deformed.
function tint(scene: Scene, field: ReturnType<typeof groundField>) {
  const n = 192,
    bytes = new Uint8Array(n * n * 4),
    rand = alea('leaf litter');
  for (let i = 0; i < n * n; i++) {
    const { path, shade, patch, wet } = field(
      (((i % n) + 0.5) / n - 0.5) * 24,
      ((Math.floor(i / n) + 0.5) / n - 0.5) * 24
    );
    const moss = path * (0.76 + 0.24 * patch) * (1 - 0.94 * wet);
    const value = shade * (0.79 + 0.21 * rand() + 0.16 * patch) * (1 - 0.59 * wet);
    bytes[4 * i] = Math.min(255, (236 - 185 * moss) * value);
    bytes[4 * i + 1] = Math.min(255, (174 + 26 * moss) * value);
    bytes[4 * i + 2] = Math.min(255, (138 - 57 * moss) * value);
    bytes[4 * i + 3] = 255 * wet;
  }
  const map = texture(scene, bytes, n, 'Forest paths and root shade', 1 / (24 * 0.64));
  map.uOffset = map.vOffset = 0.5;
  map.wrapU = map.wrapV = Texture.CLAMP_ADDRESSMODE;
  return map;
}

// Soil needs a planar projection and a separate lighting response from
// the moving, alpha-tested leaves. Keep the same 64-triangle footprint.
export function glasshouseFloor(
  root: TransformNode,
  prefix: string,
  height: number,
  trunks: readonly Point[]
) {
  const scene = root.getScene();
  const floor = new Mesh(prefix + '_floor_tissue', scene);
  floor.parent = root;
  const data = new VertexData();
  const positions = [0, height, 0],
    normals = [0, 1, 0],
    indices = [],
    uvs = [0, 0];
  for (let i = 0; i < 64; i++) {
    const x = Math.sin((i * Math.PI) / 32) * 10.49,
      z = Math.cos((i * Math.PI) / 32) * 10.49;
    positions.push(x, height, z);
    uvs.push(x * 0.64, z * 0.64);
    normals.push(0, 1, 0);
    indices.push(i + 1, 0, ((i + 1) % 64) + 1);
  }
  data.positions = positions;
  data.normals = normals;
  data.indices = indices;
  data.uvs = uvs;
  data.applyToMesh(floor);
  const m = new PBRMaterial(floor.name + '_surface', scene);
  m.metallic = 0;
  floor.material = m;
  forestFloor(floor);
  m.albedoColor.set(0.39, 0.37, 0.223);
  m.ambientTextureImpactOnAnalyticalLights = 1;
  const map = tint(scene, groundField([], trunks, true));
  m.ambientTexture = map;
  floor.onDisposeObservable.addOnce(() => {
    if (map.getInternalTexture()) map.dispose();
    m.dispose();
  });
  irrigationMirror(floor, root, height);
  return floor;
}

export function understory(floor: Mesh, trunks: readonly Point[]) {
  const m = floor.material;
  if (!(m instanceof PBRMaterial)) return;
  floor.useVertexColors = false;
  m.albedoColor.set(0.39, 0.37, 0.223);
  const reflection = irrigationMirror(floor, floor.parent?.parent ?? floor, 0.11);
  m.ambientTextureImpactOnAnalyticalLights = 1;
  let routes: readonly number[] | undefined,
    map: RawTexture | undefined,
    grass: ReturnType<typeof grassBatch> | undefined;
  let field: ReturnType<typeof groundField> | undefined;
  floor.onDisposeObservable.addOnce(() => map?.dispose());
  return (angles: readonly number[], distance: number, forest: number, alive: boolean) => {
    reflection.enabled = alive && forest > 0.08 && distance < 20;
    if (distance > 44 || !alive) {
      grass?.mesh.dispose();
      grass = undefined;
      return;
    }
    // syncPores only replaces this array when a ground connection changes.
    if (angles !== routes) {
      routes = angles;
      const buds = budAngles.filter((a) => !angles.some((b) => Math.cos(a - b) > 0.7));
      field = groundField([...buds, ...angles], trunks);
      const previous = map;
      map = tint(floor.getScene(), field);
      m.ambientTexture = map;
      previous?.dispose();
      grass?.mesh.dispose();
      grass = undefined;
    }
    if (!field) return;
    if (forest <= 0.001) {
      grass?.mesh.dispose();
      grass = undefined;
      return;
    }
    if (!grass && distance < 28) grass = grassBatch(floor, field);
    grass?.update(distance, forest);
  };
}
