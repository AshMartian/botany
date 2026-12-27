import { RawTexture, Texture, type Scene, type Mesh, PBRMaterial } from '@babylonjs/core';
import alea from 'alea';
import { budAngles, ramp } from './DomeProfile';
import { gardenBeds } from './Garden';
import { flowerBeds } from './FlowerGenes';
import { grassBatch } from './Grass';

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
      const flake = rand() ** 16;
      const grain = Math.max(
        12,
        Math.min(230, 149 + 117 * height[i] + 72 * (rand() - 0.5) + 55 * flake)
      );
      pigment[j] = grain * (1 + 0.1 * flake);
      pigment[j + 1] = grain;
      pigment[j + 2] = grain * (0.91 - 0.3 * flake);
      pigment[j + 3] = 255;
    }
  return {
    color: texture(scene, pigment, n, 'Granular loam', 0.43),
    normal: texture(scene, normal, n, 'Loam relief', 0.43),
  };
}

export function forestFloor(mesh: Mesh) {
  const scene = mesh.getScene();
  if (!(mesh.material instanceof PBRMaterial)) return;
  const bank = tiles.get(scene) ?? makeLoam(scene);
  tiles.set(scene, bank);
  const m = mesh.material;
  m.albedoTexture = bank.color;
  m.bumpTexture = bank.normal;
  m.roughness = 0.97;
  m.specularIntensity = 0.14;
  m.albedoColor.set(1.5, 1.4, 1.55);
}

function ray(angle: number, width: number, length = 13) {
  return { sn: Math.sin(angle), cs: Math.cos(angle), width, length };
}

// One field describes the boundaries for both dirt and raised blades.
// Distances are evaluated in the local metre frame before dome growth.
export function groundField(angles: readonly number[], trunks: readonly Point[]) {
  const paths = [
    ray(0, 1),
    ...angles.map((a) => ray(a, 0.91)),
    ...gardenBeds.map((p) => ray(Math.atan2(p.x, p.z), 0.44, Math.hypot(p.x, p.z))),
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
    trail = Math.min(trail, Math.max(Math.abs(x) - 1.62, 4.05 - z));
    let contact = 2;
    for (const p of trunks) {
      const dx = x - p.x,
        dz = z - p.z;
      if (Math.abs(dx) < 2 && Math.abs(dz) < 2)
        contact = Math.min(contact, Math.sqrt(dx * dx + dz * dz) - 0.38);
    }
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
    const shade = 0.43 + 0.57 * ramp(-0.16, 0.77, contact);
    return { path, shade, patch, clear: Math.min(trail - 0.02, contact) };
  };
}

// Use the floor's changing XZ projection so that tracks reach new seams
// and keep their real width when the pressure envelope is deformed.
function tint(scene: Scene, field: ReturnType<typeof groundField>) {
  const n = 192,
    bytes = new Uint8Array(n * n * 4),
    rand = alea('leaf litter');
  for (let i = 0; i < n * n; i++) {
    const { path, shade, patch } = field(
      (((i % n) + 0.5) / n - 0.5) * 24,
      ((Math.floor(i / n) + 0.5) / n - 0.5) * 24
    );
    const moss = path * (0.7 + 0.27 * patch);
    const value = shade * (0.83 + 0.15 * rand() + 0.12 * patch);
    bytes[4 * i] = Math.min(255, (251 - 183 * moss) * value);
    bytes[4 * i + 1] = Math.min(255, (183 + 14 * moss) * value);
    bytes[4 * i + 2] = Math.min(255, (139 - 91 * moss) * value);
    bytes[4 * i + 3] = 255;
  }
  const map = texture(scene, bytes, n, 'Forest paths and root shade', 1 / (24 * 0.64));
  map.uOffset = map.vOffset = 0.5;
  map.wrapU = map.wrapV = Texture.CLAMP_ADDRESSMODE;
  return map;
}

export function understory(floor: Mesh, trunks: readonly Point[]) {
  const m = floor.material;
  if (!(m instanceof PBRMaterial)) return;
  floor.useVertexColors = false;
  m.albedoColor.set(0.41, 0.335, 0.202);
  m.ambientTextureImpactOnAnalyticalLights = 1;
  let routes: readonly number[] | undefined,
    map: RawTexture | undefined,
    grass: ReturnType<typeof grassBatch> | undefined;
  let field: ReturnType<typeof groundField> | undefined;
  floor.onDisposeObservable.addOnce(() => map?.dispose());
  return (angles: readonly number[], distance: number, forest: number, alive: boolean) => {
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
