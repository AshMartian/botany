import {
  Color3,
  Matrix,
  Mesh,
  PBRMaterial,
  Quaternion,
  Vector3,
  VertexData,
  type Scene,
} from '@babylonjs/core';
import alea from 'alea';
import { brushHitsColumn } from './ExcavationSupport';
import type { VolumeBrush } from './VolumeTypes';
import { samplePolarBiome } from './PolarBiome';
import TerrainMaterial from './TerrainMaterial';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import { detailSurface } from '@/models/scene/SurfaceMaterials';
import { buildIronOreVertexData } from './spawners/ProceduralRockBuilder';

// Non-interactive fragments, kept separate from the finite resource ledger.
// Sample the actual vertices so a stone cannot hover above a dug triangle.
// Consume the same seed sequence even when a candidate is rejected.
export function screeTransforms(
  key: string,
  positions: Float32Array,
  resolution: number,
  splat: Uint8Array,
  splatSize: number,
  clearances: readonly RockClearance[] = [],
  colors?: number[],
  chips = false
): Float32Array {
  const [col, row] = key.split('_').map(Number);
  const span = (resolution - 1) * (positions[3] - positions[0]);
  const random = alea('scree-v1-' + key);
  const transforms: number[] = [];
  const stride = 3 * resolution;
  for (let patch = 0; patch < 136; patch++) {
    const cx = 3 + Math.floor(random() * (resolution - 6));
    const cz = 3 + Math.floor(random() * (resolution - 6));
    const size = 0.09 + random() ** 2 * 0.39;
    // A broken parent rock surrounded by smaller chips.
    for (let part = 0; part < 3; part++) {
      const x = cx + part * (random() > 0.5 ? 1 : -1);
      const z = cz + Math.round((random() * 2 - 1) * part);
      const i = (z * resolution + x) * 3;
      const y = positions[i + 1];
      const slope =
        Math.max(
          Math.abs(positions[i + 4] - positions[i - 2]),
          Math.abs(positions[i + 1 + stride] - positions[i + 1 - stride])
        ) * 0.5;
      const radius =
        size * (0.74 + Math.min(0.62, slope * 0.7)) * (part ? 0.21 + 0.37 * random() : 1);
      const yaw = random() * Math.PI * 2;
      const width = radius * (0.61 + random() * 0.61);
      const relief = 0.29 + Math.min(0.35, slope * 0.35) + random() * 0.51;
      const u = Math.floor((x / (resolution - 1)) * splatSize);
      const v = Math.floor((z / (resolution - 1)) * splatSize);
      // Wind exposure varies with local relief. Keep cleared pads and freshly
      // dug ground free of props and avoid vertical cliffs.
      const chance = random();
      if (slope > 1.2 || chance > 0.64 + slope || splat[4 * (v * splatSize + u) + 1] > 50) continue;
      if (blocked(clearances, positions[i], y, positions[i + 2], radius * 1.5)) continue;
      const ice = frostAt(
        (col || 0) * span + positions[i],
        (row || 0) * span + positions[i + 2],
        y,
        Math.min(1, slope)
      );
      const height = radius * relief * (0.45 + 0.55 * Math.min(1, slope * 4) + ice * 0.52);
      if (colors) {
        const dark = Math.min(1, slope * 0.77);
        const tone = 0.78 + (0.52 * yaw) / (2 * Math.PI);
        colors.push(...mineralTint(ice, dark, 0.92 + 0.14 * Math.sin(y * 0.36), tone));
      }
      const c = Math.cos(yaw),
        s = Math.sin(yaw);
      transforms.push(
        radius * c,
        0,
        -radius * s,
        0,
        0,
        height,
        0,
        0,
        width * s,
        0,
        width * c,
        0,
        positions[i],
        y,
        positions[i + 2],
        1
      );
    }
  }
  // Windrows of thin, fractured flakes. Keep the first stream (and all
  // solid obstacles) identical across detail levels. Sample true grid
  // vertices to keep every exposed flake grounded on modified terrain.
  if (chips) {
    // Small fans of excavated fines collect just beyond pad edges. Sample
    // actual vertices, skip access lanes, and reuse the gravel draw. Each site
    // owns its stream, independent of placement order and streaming history.
    const spacing = positions[3] - positions[0];
    for (const site of clearances) {
      if (!site.apron) continue;
      const rng = alea(
        'berm/' + key + '/' + Math.round(site.x * 100) + '/' + Math.round(site.z * 100)
      );
      for (let n = 0; n < Math.ceil(site.radius * 2); n++) {
        const angle = rng() * 2 * Math.PI;
        for (let k = 0; k < 3; k++) {
          const a = angle + ((k - 1) * 1.1) / site.radius;
          const d = site.radius + 0.35 + rng() ** 2 * 2.3;
          const x = Math.round((site.x + Math.cos(a) * d) / spacing);
          const z = Math.round((site.z + Math.sin(a) * d) / spacing);
          const r = (0.09 + 0.32 * rng()) * (k === 1 ? 1 : 0.59);
          const yaw = a + 1.2 + rng() * 0.75;
          if (x < 1 || z < 1 || x >= resolution - 1 || z >= resolution - 1) continue;
          const i = 3 * (z * resolution + x),
            px = positions[i],
            py = positions[i + 1],
            pz = positions[i + 2];
          if (
            site.bay !== undefined &&
            Math.abs((px - site.x) * Math.cos(site.bay) - (pz - site.z) * Math.sin(site.bay)) < 2.4
          )
            continue;
          const u = Math.round((x * (splatSize - 1)) / (resolution - 1)),
            v = Math.round((z * (splatSize - 1)) / (resolution - 1));
          if (
            splat[4 * (u + v * splatSize) + 1] > 20 ||
            Math.abs(positions[i + 4] - positions[i - 2]) +
              Math.abs(positions[i + 1 + stride] - positions[i + 1 - stride]) >
              1.1 ||
            blocked(clearances, px, py, pz, r * 1.5)
          )
            continue;
          const sin = Math.sin(yaw),
            cos = Math.cos(yaw);
          transforms.push(
            r * cos,
            0,
            -r * sin,
            0,
            0,
            r * 0.28,
            0,
            0,
            r * 0.64 * sin,
            0,
            r * 0.64 * cos,
            0,
            px,
            py,
            pz,
            1
          );
          if (colors)
            colors.push(
              ...mineralTint(
                frostAt(col * span + px, row * span + pz, py, 0),
                0.24,
                1.04,
                0.65 + r * 0.85
              )
            );
        }
      }
    }
    const shard = alea('windrow/' + key);
    for (let j = 0; j < 315; j++) {
      const x0 = Math.floor(shard() * resolution);
      const z0 = Math.floor(shard() * resolution);
      const yaw = shard() * Math.PI;
      const r = 0.23 + 0.52 * shard() ** 2;
      for (let k = 0; k < 5; k++) {
        const angle = yaw + (shard() - 0.5) * 1.42;
        const x = x0 + Math.round(Math.cos(angle) * k);
        const z = z0 + Math.round(Math.sin(angle) * k);
        const radius = r * (k ? 0.09 + 0.64 * shard() ** 2 : 1);
        const value = 0.38 + shard() * 0.53;
        const width = radius * (0.59 + shard() * 0.42),
          height = radius * (0.23 + 0.42 * shard());
        if (x < 1 || x >= resolution - 1 || z < 1 || z >= resolution - 1) continue;
        const i = (x + z * resolution) * 3,
          px = positions[i],
          y = positions[i + 1],
          pz = positions[i + 2];
        if (
          Math.abs(positions[i + 4] - positions[i - 2]) +
            Math.abs(positions[i + 1 + stride] - positions[i + 1 - stride]) >
          1.3
        )
          continue;
        const u = Math.round((x / (resolution - 1)) * (splatSize - 1)),
          v = Math.round((z / (resolution - 1)) * (splatSize - 1));
        if (splat[4 * (u + v * splatSize) + 1] > 50 || blocked(clearances, px, y, pz, radius))
          continue;
        const sin = Math.sin(angle),
          cos = Math.cos(angle);
        transforms.push(
          radius * cos,
          0,
          -radius * sin,
          0,
          0,
          height,
          0,
          0,
          width * sin,
          0,
          width * cos,
          0,
          px,
          y,
          pz,
          1
        );
        if (colors)
          colors.push(
            ...mineralTint(frostAt(col * span + px, row * span + pz, y, 0), 0.54, 1, value)
          );
      }
    }
  }
  return new Float32Array(transforms);
}

const basalt = new WeakMap<Scene, PBRMaterial>();
const waterFrost = new WeakMap<Scene, PBRMaterial>();
const dryFrost = new WeakMap<Scene, PBRMaterial>();

/** One instanced draw per rock profile in each nearby chunk, only the large outcrops cast shadows. */
const forms = ['bed', 'slab', 'crag'] as const;
type Form = (typeof forms)[number];
export function createScree(parent: Mesh, key: string, large = false, form: Form = 'bed'): Mesh {
  const scene = parent.getScene();
  // A single finish per geographic tile keeps the existing draw budget.
  // Per-fragment frost, dust and oxide still come from the instance colors.
  const [column, row] = key.split('_').map(Number);
  const cap = samplePolarBiome({ x: (column + 0.5) * 128, z: (row + 0.5) * 128 });
  const co2 = cap.co2Ice > 0.55;
  const materials = co2 ? dryFrost : cap.waterIce > 0.55 ? waterFrost : basalt;
  let material = materials.get(scene);
  if (!material) {
    const frost = materials !== basalt && TerrainMaterial.polarStone(scene, co2);
    material = new PBRMaterial(
      frost ? (co2 ? 'Dry ice scree' : 'Water ice scree') : 'Basalt scree',
      scene
    );
    const stone = TerrainMaterial.cliffAlbedo(scene);
    if (frost) {
      material.albedoTexture = frost.color;
      // Compensate for the blue gain used on dark iron-rich cliff albedo.
      material.albedoColor.set(0.31, 0.208, 0.166);
      material.metallicTexture = frost.detail;
      material.useRoughnessFromMetallicTextureAlpha = true;
      material.useRoughnessFromMetallicTextureGreen = false;
    } else if (stone) {
      material.albedoTexture = stone;
      material.albedoColor.set(0.55, 0.68, 0.85);
    } else material.albedoColor = Color3.FromHexString('#815343').toLinearSpace();
    material.metallic = 0;
    material.roughness = frost ? 1 : 0.85;
    detailSurface(material, 'stone');
    materials.set(scene, material);
  }
  const mesh = new Mesh(
    (large ? 'outcrop_' : 'scree_') + key + (form === 'bed' ? '' : '_' + form),
    scene
  );
  const geometry = large
    ? basaltGeometry(key, form)
    : buildIronOreVertexData({ size: 1, seed: 'basalt-' + key, subdivisions: 1 });
  geometry.applyToMesh(mesh);
  mesh.material = material;
  mesh.receiveShadows = true;
  mesh.isPickable = false;
  mesh.parent = parent;
  if (large) registerObjectShadow(mesh);
  return mesh;
}

// Jagged ring cross sections share a fracture pattern. Narrow recesses form
// bedding planes. Wind-exposed ledges are dusty and hollows retain dark basalt.
export function basaltGeometry(key: string, form: Form = 'bed'): VertexData {
  const random = alea('basalt-beds-v1-' + key + form);
  const sides = form === 'slab' ? 8 : form === 'crag' ? 7 : 9;
  const profile =
    form === 'slab'
      ? [
          [-1.12, 0.68, 0.37],
          [-0.05, 0.94, 0.59],
          [0.25, 1, 0.87],
          [0.48, 0.99, 1.08],
          [0.58, 0.83, 0.55],
          [0.68, 0.93, 0.96],
          [0.88, 0.86, 1.13],
          [0.96, 0.69, 1.22],
        ]
      : form === 'crag'
        ? [
            [-1.12, 0.64, 0.3],
            [-0.06, 1, 0.55],
            [0.35, 0.83, 0.82],
            [0.43, 0.76, 0.55],
            [0.51, 0.8, 0.98],
            [0.72, 0.58, 0.9],
            [0.91, 0.33, 1.05],
          ]
        : [
            // local height, radius, lightness
            [-1.12, 0.77, 0.3],
            [-0.04, 1, 0.52],
            [0.27, 0.96, 0.89],
            [0.32, 0.89, 0.49],
            [0.37, 0.96, 1.12],
            [0.69, 0.83, 0.74],
            [0.76, 0.84, 1.07],
            [0.94, 0.59, 1.2],
          ];
  const edges = Array.from({ length: sides }, (_, i) => {
    const a = ((i + 0.5 * random()) * 2 * Math.PI) / sides;
    const r = 0.66 + random() * 0.43;
    return {
      x: r * Math.sin(a),
      z: r * Math.cos(a),
      lift: (random() - 0.5) * 0.31,
      patina: 0.67 + random() * 0.58,
    };
  });
  const positions: number[] = [],
    indices: number[] = [],
    colors: number[] = [],
    uvs: number[] = [],
    normals: number[] = [];
  function vertex(x: number, y: number, z: number, tone: number) {
    positions.push(x, y, z);
    // Unroll the sides. A single oblique projection smears grain on steep faces.
    uvs.push((4 * ((positions.length / 3 - 1) % sides)) / sides, y);
    colors.push(tone, tone * (0.86 + 0.1 * y), tone * (0.82 + 0.15 * y), 1);
  }
  const lean = form === 'crag' ? 0.32 : form === 'slab' ? -0.08 : 0.1;
  for (const [height, radius, shade] of profile) {
    for (const edge of edges) {
      const scale = radius + (random() - 0.5) * 0.055;
      vertex(
        edge.x * scale + height * lean,
        height + edge.lift * (form === 'slab' ? 0.48 : 1),
        edge.z * scale,
        shade * edge.patina
      );
    }
  }
  const skirt = positions.length / 3;
  // Duplicate the cylindrical seam and the flat cap rims for independent UVs.
  function copy(i: number, u: number, v: number) {
    positions.push(...positions.slice(3 * i, 3 * i + 3));
    colors.push(...colors.slice(4 * i, 4 * i + 4));
    uvs.push(u, v);
  }
  for (let i = 0; i < skirt; i += sides) copy(i, 4, uvs[2 * i + 1]);
  const top = positions.length / 3;
  const bottom = top + sides;
  for (const rim of [skirt - sides, 0])
    for (let i = rim; i < rim + sides; i++) copy(i, positions[3 * i], positions[3 * i + 2]);
  const cap = positions.length / 3;
  vertex(lean, 1.01, 0, 1.28);
  vertex(0, -1.16, 0, 0.3);
  uvs.splice(-4, 4, lean, 0, 0, 0);
  for (let side = 0; side < sides; side++) {
    const next = (side + 1) % sides;
    for (let layer = 0; layer < profile.length - 1; layer++) {
      const a = layer * sides + side,
        b = next ? layer * sides + next : skirt + layer;
      indices.push(a, a + sides, b, b, a + sides, b + (next ? sides : 1));
    }
    indices.push(top + side, cap, top + next, bottom + side, bottom + next, cap + 1);
  }
  VertexData.ComputeNormals(positions, indices, normals);
  // Keep lighting continuous along the UV seam, and the cap edges sharp.
  for (let j = 0; j < profile.length; j++) {
    const a = j * sides * 3,
      b = (skirt + j) * 3;
    const smooth = Vector3.FromArray(normals, a)
      .addInPlace(Vector3.FromArray(normals, b))
      .normalize();
    smooth.toArray(normals, a);
    smooth.toArray(normals, b);
  }
  const data = new VertexData();
  Object.assign(data, { positions, normals, indices, colors, uvs });
  return data;
}

export interface RockClearance {
  x: number;
  z: number;
  radius: number;
  /** Rocks can remain below a bridge if they clear the underside. */
  bottom?: number;
  /** Local excavation under a potential surface rock. */
  cut?: VolumeBrush;
  /** Built footprints alone accumulate a rim of disturbed regolith. */
  apron?: boolean;
  bay?: number;
}

// Keyed by scene so the streaming tick sees one stable snapshot between
// construction edits, independent of production and vehicle updates.
export const roadExclusions = new WeakMap<Scene, readonly RockClearance[]>();

function blocked(sites: readonly RockClearance[], x: number, y: number, z: number, extent: number) {
  return sites.some(
    (site) =>
      (site.bottom === undefined || y + extent >= site.bottom) &&
      (site.x - x) ** 2 + (site.z - z) ** 2 < (site.radius + extent) ** 2 &&
      (!site.cut ||
        brushHitsColumn(site.cut, { x, z, radius: extent, bottom: y - 0.08, top: y + 0.08 }))
  );
}
export interface Outcrop {
  x: number;
  z: number;
  radius: number;
  matrix: Float32Array;
  form: Form;
  tint: [number, number, number, number];
}

function frostAt(x: number, z: number, y: number, exposure: number) {
  const frost = samplePolarBiome({ x, z });
  return Math.max(
    frost.waterIce,
    frost.co2Ice,
    Math.min(1, Math.max(0, (y - 368) / 112)) * (1 - exposure * 0.64)
  );
}
function mineralTint(ice: number, dark: number, oxide: number, value: number): Outcrop['tint'] {
  return [
    (1.85 - 0.82 * dark) * oxide * value * (1 - ice) + ice * 1.4,
    (1.38 - 0.19 * dark) * value * (1 - ice) + ice * 3.55,
    (1.04 + 0.52 * dark) * value * (1 - ice) + ice * 5.8,
    1,
  ];
}

/** Stratified, contour-aligned exposures. Each cluster has its own random
 * stream, so clearing a site never moves or re-rolls the rest of a chunk. */
export function outcropTransforms(
  key: string,
  positions: Float32Array,
  resolution: number,
  splat: Uint8Array,
  splatSize: number,
  clearances: readonly RockClearance[] = []
): Outcrop[] {
  const output: Outcrop[] = [];
  const stride = resolution * 3;
  const spacing = positions[3] - positions[0];
  const axis = new Vector3(),
    anchor = new Vector3(),
    rotation = new Quaternion(),
    transform = new Matrix();
  const cells = 7;
  const [col, row] = key.split('_').map(Number);
  const span = (resolution - 1) * spacing;
  // A cut can undercut one side of a large ledge while missing its centre.
  function excavated(x: number, z: number, extent: number) {
    const scale = (splatSize - 1) / (resolution - 1);
    const u = Math.round(x * scale),
      v = Math.round(z * scale);
    const pad = Math.round((extent * scale) / spacing);
    for (let row = Math.max(0, v - pad); row <= Math.min(splatSize - 1, v + pad); row++)
      for (let col = Math.max(0, u - pad); col <= Math.min(splatSize - 1, u + pad); col++)
        if (splat[(row * splatSize + col) * 4 + 1] > 20) return true;
    return false;
  }
  function gradient(i: number, step: number) {
    return (positions[i + 1 + step] - positions[i + 1 - step]) / (2 * spacing);
  }
  for (let cell = 0; cell < cells * cells; cell++) {
    const random = alea('outcrop-v1-' + key + '-' + cell);
    const coordinate = (n: number) =>
      5 + Math.floor(((n + 0.08 + random() * 0.84) * (resolution - 10)) / cells);
    const cx = coordinate(cell % cells),
      cz = coordinate(Math.floor(cell / cells));
    const center = 3 * (cz * resolution + cx);
    const gx = gradient(center, 3),
      gz = gradient(center, stride);
    const slope = Math.hypot(gx, gz);
    // Frost wedges break the surface into more clusters even on level ground.
    const exposure = Math.min(1, slope * 1.85);
    const heightAtSite = positions[center + 1];
    const ice = frostAt(
      (col || 0) * span + positions[center],
      (row || 0) * span + positions[center + 2],
      heightAtSite,
      exposure
    );
    if (random() > 0.2 + 0.66 * exposure + 0.12 * (1 - exposure) + ice * 0.32) continue;
    const yaw = Math.atan2(gx, gz) + (random() - 0.5) * (1.9 - exposure);
    const radius = 0.58 + 0.92 * random() + 1.28 * exposure;
    // A separate stream keeps the candidate positions independent of material
    // choice. Fragments inherit the parent deposit with small tonal differences.
    const mineral = alea('mineral-v1-' + key + '-' + cell);
    const dark = Math.min(1, exposure * 0.58 + mineral() * 0.37);
    const oxide = 0.65 + 0.44 * mineral() + 0.13 * Math.sin(heightAtSite * 0.36);
    const fragments = 1 + Math.floor(random() * (1.6 + 1.35 * exposure));
    for (let j = 0; j < fragments; j++) {
      const offset = j === 0 ? 0 : (j === 1 ? 1 : -1) * radius * (0.91 + 0.48 * random());
      const x = cx + Math.round(Math.cos(yaw) * offset);
      const z = cz - Math.round(Math.sin(yaw) * offset);
      const i = 3 * (z * resolution + x);
      const r = radius * (j === 0 ? 1 : 0.34 + random() * 0.38);
      const shape = mineral() + exposure * 0.42;
      const plain = Math.max(0, 1 - 2.8 * exposure) * (1 - ice);
      const form: Form =
        shape < 0.49 + 0.39 * plain - ice * 0.21
          ? 'slab'
          : shape > 0.98 - ice * 0.32
            ? 'crag'
            : 'bed';
      const value = (0.71 + mineral() * 0.59) * (1 - 0.47 * dark);
      const tint = mineralTint(ice, dark, oxide, value);
      const height =
        r *
        ((form === 'slab' ? 0.21 : form === 'crag' ? 0.78 : 0.41) +
          exposure * 0.21 +
          random() * 0.23) *
        (1 - 0.38 * plain + 0.22 * ice);
      const width = r * ((form === 'crag' ? 0.36 : 0.49) + random() * 0.4);
      const angle = yaw + (random() - 0.5) * 0.48;
      const roll = (random() - 0.5) * 0.29;
      const reach = r * 1.35;
      const px = positions[i],
        pz = positions[i + 2];
      if (excavated(x, z, reach) || blocked(clearances, px, positions[i + 1], pz, reach)) continue;
      // Embed the skirt at an exact surface vertex. A partial tilt keeps beds
      // readable while following the local slope, even on steep escarpments.
      const reverse = roll < 0;
      const pitch = Math.atan(slope) * (reverse ? 0.5 : -0.5);
      Quaternion.RotationYawPitchRollToRef(
        reverse ? angle + Math.PI : angle,
        pitch,
        roll,
        rotation
      );
      axis.set(r, height, width);
      anchor.set(px, positions[i + 1] - 0.1 * height, pz);
      Matrix.ComposeToRef(axis, rotation, anchor, transform);
      output.push({
        x: px,
        z: pz,
        radius: reach,
        form,
        tint,
        matrix: new Float32Array(transform.m),
      });
    }
  }
  return output;
}

/** The player mask accepts all groups by default. Keep rock contacts independently filterable. */
export const BASALT_GROUP = 1 << 4;

/** A thin-instance draw has one transform from the collision coordinator's
 * perspective. Reuse its geometry on nearby, non-rendered collision meshes.
 * Each hull uses the exact transform of the corresponding rendered instance. */
export class OutcropField {
  private readonly batches = new Map<Form, Mesh>();
  private readonly contacts = new Map<Outcrop, Mesh>();
  private readonly transform = Matrix.Identity();
  private candidates: Outcrop[] = [];
  constructor(
    private parent: Mesh,
    private key: string,
    candidates: Outcrop[],
    private instanced = true
  ) {
    this.replace(candidates);
  }

  private clearContacts() {
    for (const mesh of this.contacts.values()) mesh.dispose();
    this.contacts.clear();
  }

  replace(candidates: Outcrop[]) {
    this.clearContacts();
    this.candidates = candidates;
    for (const form of forms) {
      const group = candidates.filter((r) => r.form === form);
      let mesh = this.batches.get(form);
      if (!group.length) {
        mesh?.dispose();
        this.batches.delete(form);
        continue;
      }
      if (!mesh) {
        mesh = createScree(this.parent, this.key, true, form);
        mesh.setEnabled(false);
        this.batches.set(form, mesh);
      }
      if (!this.instanced) continue;
      const transforms = new Float32Array(group.length * 16);
      const colors = new Float32Array(group.length * 4);
      group.forEach((r, i) => {
        transforms.set(r.matrix, i * 16);
        colors.set(r.tint, i * 4);
      });
      mesh.thinInstanceSetBuffer('matrix', transforms, 16, true);
      mesh.thinInstanceSetBuffer('color', colors, 4, true);
    }
  }

  update(player: Vector3 | null) {
    for (const mesh of this.batches.values()) mesh.setEnabled(!!player && this.instanced);
    if (!player || !this.candidates.length) {
      this.clearContacts();
      return;
    }
    const px = player.x - this.parent.position.x,
      pz = player.z - this.parent.position.z;
    for (const rock of this.candidates) {
      const existing = this.contacts.get(rock);
      // Generous margin beyond camera reach and travel during a streaming tick.
      const range = (existing ? 24 : 20) + rock.radius;
      if (this.instanced && (rock.x - px) ** 2 + (rock.z - pz) ** 2 > range * range) {
        if (existing) {
          existing.dispose();
          this.contacts.delete(rock);
        }
        continue;
      }
      if (existing) continue;
      const source = this.batches.get(rock.form);
      if (!source) continue;
      const collider = new Mesh('basalt_contact', this.parent.getScene());
      source.geometry?.applyToMesh(collider);
      collider.parent = this.parent;
      collider.rotationQuaternion = Quaternion.Identity();
      Matrix.FromArrayToRef(rock.matrix, 0, this.transform);
      this.transform.decompose(collider.scaling, collider.rotationQuaternion, collider.position);
      collider.collisionGroup = BASALT_GROUP;
      collider.checkCollisions = true;
      // The camera, footing probes and crosshair use explicit picking predicates.
      // A solid rock must also block the regolith prompt for ground behind it.
      collider.isPickable = true;
      collider.isVisible = !this.instanced;
      collider.material = source.material;
      collider.metadata = { basalt: true, form: rock.form };
      if (!this.instanced) {
        collider.makeGeometryUnique();
        const colors = collider.getVerticesData('color');
        if (colors) {
          for (let i = 0; i < colors.length; i++) colors[i] *= rock.tint[i % 4];
          collider.setVerticesData('color', colors);
        }
        collider.receiveShadows = true;
        registerObjectShadow(collider);
      }
      collider.computeWorldMatrix(true);
      this.contacts.set(rock, collider);
    }
  }

  dispose() {
    this.clearContacts();
    for (const mesh of this.batches.values()) mesh.dispose();
    this.batches.clear();
  }
}
