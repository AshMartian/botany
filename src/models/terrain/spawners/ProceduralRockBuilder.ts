import {
  Color3,
  CreateIcoSphereVertexData,
  Mesh,
  PBRMaterial,
  RawTexture,
  Scene,
  Texture,
  VertexData,
} from '@babylonjs/core';
import { detailSurface } from '@/models/scene/SurfaceMaterials';
import alea from 'alea';
import { createNoise3D } from 'simplex-noise';

export interface IronOreGeometryOptions {
  /** Base radius/scale of the ore boulder or chunk */
  size: number;
  /** Deterministic seed string (e.g., resource nodeId) */
  seed: string;
  /** Icosphere subdivision level (3 for deposits, 2 for loose chunks) */
  subdivisions?: number;
  /** Whether to flatten and slightly flare the bottom so deposits sit naturally on terrain */
  flattenBottom?: boolean;
}

export interface IceVentGeometryOptions {
  /** Base radius/scale of the frosted ice-vent mound */
  size: number;
  /** Deterministic seed string (e.g., resource nodeId) */
  seed: string;
  /** Icosphere subdivision level (defaults to 4 for a crisp crater rim) */
  subdivisions?: number;
}

export interface ProceduralTextureBuffers {
  size: number;
  albedo: Uint8Array;
  metallicRoughness: Uint8Array;
  normal: Uint8Array;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Computes welded normals for triangle meshes (such as Babylon's CreateIcoSphereVertexData,
 * which emits unshared vertices per triangle). Blends between crisp face normals and
 * smooth shared-position normals so rocks look angular yet naturally shaded without seam cracks.
 */
export function computeBlendedRockNormals(
  positions: Float32Array | number[],
  indices: ArrayLike<number>,
  smoothFactor = 0.7
): Float32Array {
  const vertexCount = positions.length / 3;
  const faceNormals = new Float32Array(positions.length);
  const smoothAccum = new Map<string, [number, number, number]>();
  const vertexKeys = new Array<string>(vertexCount);

  const quantize = (v: number) => Math.round(v * 10000);

  for (let i = 0; i < vertexCount; i++) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    const key = `${quantize(px)},${quantize(py)},${quantize(pz)}`;
    vertexKeys[i] = key;
  }

  for (let i = 0; i < indices.length; i += 3) {
    const i0 = indices[i];
    const i1 = indices[i + 1];
    const i2 = indices[i + 2];

    const ax = positions[i0 * 3];
    const ay = positions[i0 * 3 + 1];
    const az = positions[i0 * 3 + 2];

    const bx = positions[i1 * 3];
    const by = positions[i1 * 3 + 1];
    const bz = positions[i1 * 3 + 2];

    const cx = positions[i2 * 3];
    const cy = positions[i2 * 3 + 1];
    const cz = positions[i2 * 3 + 2];

    // Babylon uses left-handed winding; (c - a) x (b - a) produces outward normals for icosphere
    const e1x = cx - ax;
    const e1y = cy - ay;
    const e1z = cz - az;

    const e2x = bx - ax;
    const e2y = by - ay;
    const e2z = bz - az;

    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;

    // Ensure outward orientation relative to triangle centroid if degenerate winding occurs
    const len = Math.hypot(nx, ny, nz);
    if (len > 1e-8) {
      const invLen = 1 / len;
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;
    } else {
      nx = 0;
      ny = 1;
      nz = 0;
    }

    for (const idx of [i0, i1, i2]) {
      faceNormals[idx * 3] = nx;
      faceNormals[idx * 3 + 1] = ny;
      faceNormals[idx * 3 + 2] = nz;

      const key = vertexKeys[idx];
      const acc = smoothAccum.get(key);
      if (acc) {
        acc[0] += nx;
        acc[1] += ny;
        acc[2] += nz;
      } else {
        smoothAccum.set(key, [nx, ny, nz]);
      }
    }
  }

  const outNormals = new Float32Array(positions.length);
  const clampedSmooth = clamp(smoothFactor, 0, 1);
  const flatWeight = 1 - clampedSmooth;

  for (let i = 0; i < vertexCount; i++) {
    const fnx = faceNormals[i * 3];
    const fny = faceNormals[i * 3 + 1];
    const fnz = faceNormals[i * 3 + 2];

    const acc = smoothAccum.get(vertexKeys[i]) ?? [fnx, fny, fnz];
    const accLen = Math.hypot(acc[0], acc[1], acc[2]) || 1;
    const snx = acc[0] / accLen;
    const sny = acc[1] / accLen;
    const snz = acc[2] / accLen;

    let bx = fnx * flatWeight + snx * clampedSmooth;
    let by = fny * flatWeight + sny * clampedSmooth;
    let bz = fnz * flatWeight + snz * clampedSmooth;

    const bLen = Math.hypot(bx, by, bz);
    if (bLen > 1e-8) {
      bx /= bLen;
      by /= bLen;
      bz /= bLen;
    } else {
      bx = 0;
      by = 1;
      bz = 0;
    }

    outNormals[i * 3] = bx;
    outNormals[i * 3 + 1] = by;
    outNormals[i * 3 + 2] = bz;
  }

  return outNormals;
}

/**
 * Generates deterministic VertexData for a jagged Martian iron meteorite / ore boulder.
 * Uses multi-octave 3D Simplex noise + ridged crag noise + optional flattened base.
 */
export function buildIronOreVertexData(options: IronOreGeometryOptions): VertexData {
  const { size, seed, subdivisions = 3, flattenBottom = true } = options;
  const safeSize = Math.max(0.05, size);

  const rng = alea(`${seed}_iron_geo`);
  const noise3D = createNoise3D(alea(`${seed}_iron_noise`));

  const baseData = CreateIcoSphereVertexData({
    radius: 1,
    subdivisions,
    flat: false,
  });

  const positions = new Float32Array(baseData.positions as ArrayLike<number>);
  const indices = new Uint32Array(baseData.indices as ArrayLike<number>);
  const uvs = new Float32Array((positions.length / 3) * 2);

  // Subtle boulder proportions
  const scaleX = safeSize * (0.88 + rng() * 0.34);
  const scaleY = safeSize * (flattenBottom ? 0.68 + rng() * 0.28 : 0.78 + rng() * 0.38);
  const scaleZ = safeSize * (0.88 + rng() * 0.34);

  // Domain offsets so each seed carves a distinct region of 3D noise space
  const ox = rng() * 100;
  const oy = rng() * 100;
  const oz = rng() * 100;

  for (let i = 0; i < positions.length; i += 3) {
    const vx = positions[i];
    const vy = positions[i + 1];
    const vz = positions[i + 2];

    const len = Math.hypot(vx, vy, vz) || 1;
    const dx = vx / len;
    const dy = vy / len;
    const dz = vz / len;

    // Multi-octave 3D Simplex noise for natural boulder silhouettes
    const n1 = noise3D(dx * 1.35 + ox, dy * 1.35 + oy, dz * 1.35 + oz);
    const n2 = noise3D(dx * 2.8 + ox + 13.7, dy * 2.8 + oy + 5.1, dz * 2.8 + oz + 9.3);
    const n3 = noise3D(dx * 5.6 + ox + 31.4, dy * 5.6 + oy + 19.2, dz * 5.6 + oz + 27.8);

    // Ridged crag noise for sharp fractured ore veins & meteorite ledges
    const ridgeRaw =
      1 - Math.abs(noise3D(dx * 2.15 + ox + 53.1, dy * 2.15 + oy + 41.7, dz * 2.15 + oz + 61.3));
    const ridge = ridgeRaw * ridgeRaw;

    // Combine displacement and clamp to prevent inverted/degenerate triangles
    const radialFactor = clamp(
      0.92 + n1 * 0.22 + n2 * 0.11 + n3 * 0.045 + (ridge - 0.35) * 0.22,
      0.56,
      1.42
    );

    let px = dx * radialFactor * scaleX;
    let py = dy * radialFactor * scaleY;
    let pz = dz * radialFactor * scaleZ;

    if (flattenBottom) {
      // Gently flare the skirt and flatten the underside so deposits seat firmly into terrain
      const bottomMask = smoothstep(-0.08, -0.78, dy);
      const flare = 1 + bottomMask * 0.14;
      px *= flare;
      pz *= flare;

      const minBaseY = -0.44 * scaleY;
      if (py < minBaseY) {
        py = minBaseY + (py - minBaseY) * 0.22;
      }
    }

    positions[i] = px;
    positions[i + 1] = py;
    positions[i + 2] = pz;

    // Spherical UV projection scaled cleanly for seamless procedural textures
    const uvIdx = (i / 3) * 2;
    uvs[uvIdx] = Math.atan2(dz, dx) / (Math.PI * 2) + 0.5;
    uvs[uvIdx + 1] = Math.acos(clamp(dy, -1, 1)) / Math.PI;
  }

  const normals = computeBlendedRockNormals(positions, indices, 0.65);

  const vertexData = new VertexData();
  vertexData.positions = positions;
  vertexData.indices = indices;
  vertexData.normals = normals;
  vertexData.uvs = uvs;
  return vertexData;
}

/**
 * Generates deterministic VertexData for a frosted ice-crusted Martian vent mound / crater rim.
 * Replaces the bare sphere in WaterSpawner with a sculpted cryovolcanic rim that frames the vapor plume.
 */
export function buildIceVentVertexData(options: IceVentGeometryOptions): VertexData {
  const { size, seed, subdivisions = 4 } = options;
  const safeSize = Math.max(0.1, size);

  // A waterline, broken pressure ridge, then regolith-stained apron. Each
  // ring shares its angular distortion with its neighbours. In particular,
  // the disc edge at r=.43 must stay buried even with the spawner's tilt.
  const noise = createNoise3D(alea(seed + '/rime'));
  const segments = Math.max(20, Math.min(64, Math.round(subdivisions * 10)));
  const positions: number[] = [];
  const indices: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  // Radius, elevation, roughness of the edge, and linear scattering colour.
  const rings = [
    [0.19, 0.114, 0.022, 0.09, 0.31, 0.37],
    [0.31, 0.226, 0.046, 0.26, 0.57, 0.68],
    [0.37, 0.353, 0.026, 0.64, 0.88, 0.98],
    [0.385, 0.403, 0.023, 0.82, 1, 1],
    [0.45, 0.453, 0.062, 1, 1, 1],
    [0.54, 0.475, 0.134, 0.79, 0.88, 0.96],
    [0.586, 0.388, 0.115, 0.45, 0.61, 0.73],
    [0.657, 0.379, 0.105, 0.83, 0.89, 0.89],
    [0.728, 0.254, 0.096, 0.54, 0.55, 0.55],
    [0.817, 0.223, 0.069, 0.88, 0.76, 0.61],
    [1.084, -0.04, 0.064, 0.38, 0.23, 0.15],
    [1.16, -0.24, 0.036, 0.26, 0.15, 0.1],
  ];
  positions.push(0, 0.081 * safeSize, 0);
  colors.push(0.04, 0.22, 0.27, 1);
  uvs.push(0.5, 0.5);
  for (const [radius, y, rough, r, g, b] of rings) {
    const first = positions.length / 3;
    for (let i = 0; i < segments; i++) {
      const a = (2 * Math.PI * i) / segments;
      const x = Math.cos(a),
        z = Math.sin(a);
      const ridge = noise(1.97 * x, 1.97 * z, 0);
      const flake = noise(6.5 * x, 6.5 * z, 2.7 * radius);
      const scale = radius * (1 + (0.151 * ridge + 0.063 * flake) * Math.min(1, radius * 1.6));
      const h = y + rough * (0.87 * ridge + 0.59 * flake);
      positions.push(x * safeSize * scale, h * safeSize, z * safeSize * scale);
      uvs.push((x * scale) / 2.4 + 0.5, (z * scale) / 2.4 + 0.5);
      const value = 1 + 0.22 * flake;
      colors.push(r * value, g * value, b * value, 1);
      const here = first + i,
        next = first + ((i + 1) % segments);
      if (first === 1) indices.push(0, here, next);
      else indices.push(here - segments, here, next, next, next - segments, here - segments);
    }
  }
  const normals: number[] = [];
  VertexData.ComputeNormals(positions, indices, normals);
  const data = new VertexData();
  Object.assign(data, { positions, indices, colors, normals, uvs });
  return data;
}

export interface ChipRockParams {
  positions: Float32Array;
  indices: ArrayLike<number>;
  localHitPoint: { x: number; y: number; z: number };
  chipRadius: number;
  chipDepth: number;
  seed: string;
  minBaseY?: number;
}

export interface ChipRockResult {
  modifiedCount: number;
  normals: Float32Array;
}

/**
 * Deterministically carves a localized jagged chip inward from `localHitPoint` on a procedural rock.
 * Mutates `positions` in place, preserves grounded base vertices (`y <= minBaseY + 0.08`) so the
 * deposit never floats, and recomputes blended rock normals for crisp lighting inside the chip.
 */
export function chipRockPositionsAtPoint(params: ChipRockParams): ChipRockResult {
  const { positions, indices, localHitPoint, chipRadius, chipDepth, seed, minBaseY } = params;

  const vertexCount = positions.length / 3;
  if (vertexCount === 0 || chipRadius <= 0 || chipDepth <= 0) {
    return {
      modifiedCount: 0,
      normals: computeBlendedRockNormals(positions, indices, 0.55),
    };
  }

  // Compute rock centroid and natural base Y in a single pass
  let sumX = 0;
  let sumY = 0;
  let sumZ = 0;
  let computedMinY = Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const px = positions[i];
    const py = positions[i + 1];
    const pz = positions[i + 2];
    sumX += px;
    sumY += py;
    sumZ += pz;
    if (py < computedMinY) computedMinY = py;
  }

  const cx = sumX / vertexCount;
  const cy = sumY / vertexCount;
  const cz = sumZ / vertexCount;

  const effectiveMinBaseY = minBaseY ?? computedMinY;
  const baseLockY = effectiveMinBaseY + 0.08;
  const baseFadeTopY = baseLockY + 0.12;

  const noise3D = createNoise3D(alea(`${seed}_chip_noise`));
  const radiusSq = chipRadius * chipRadius;
  let modifiedCount = 0;

  for (let i = 0; i < positions.length; i += 3) {
    const px = positions[i];
    const py = positions[i + 1];
    const pz = positions[i + 2];

    // Keep grounded base vertices anchored so the deposit never lifts or floats
    if (py <= baseLockY) {
      continue;
    }

    const dxHit = px - localHitPoint.x;
    const dyHit = py - localHitPoint.y;
    const dzHit = pz - localHitPoint.z;
    const distSq = dxHit * dxHit + dyHit * dyHit + dzHit * dzHit;

    if (distSq >= radiusSq) {
      continue;
    }

    const dist = Math.sqrt(distSq);
    const radialFalloff = 1 - smoothstep(0, chipRadius, dist);
    if (radialFalloff <= 0) {
      continue;
    }

    // Quantized spatial noise keeps coincident unshared triangle vertices watertight
    const qx = Math.round(px * 1000) * 0.001;
    const qy = Math.round(py * 1000) * 0.001;
    const qz = Math.round(pz * 1000) * 0.001;
    const jaggedNoise = noise3D(qx * 6.5, qy * 6.5, qz * 6.5);
    const jaggedFactor = clamp(0.85 + jaggedNoise * 0.35, 0.45, 1.25);

    // Smoothly taper indentation near the grounded base skirt
    const baseFade = smoothstep(baseLockY, baseFadeTopY, py);

    // Move inward toward rock interior/center
    const toCenterX = cx - px;
    const toCenterY = cy - py;
    const toCenterZ = cz - pz;
    const distToCenter = Math.hypot(toCenterX, toCenterY, toCenterZ);
    if (distToCenter <= 1e-5) {
      continue;
    }

    const maxSafeIndent = Math.max(0, distToCenter * 0.65);
    const indent = Math.min(chipDepth * radialFalloff * jaggedFactor * baseFade, maxSafeIndent);
    if (indent <= 1e-6) {
      continue;
    }

    const invDist = 1 / distToCenter;
    const nx = px + toCenterX * invDist * indent;
    let ny = py + toCenterY * invDist * indent;
    const nz = pz + toCenterZ * invDist * indent;

    // Never push chipped upper vertices below the grounded base floor
    if (ny < effectiveMinBaseY) {
      ny = effectiveMinBaseY;
    }

    positions[i] = nx;
    positions[i + 1] = ny;
    positions[i + 2] = nz;
    modifiedCount++;
  }

  const normals = computeBlendedRockNormals(positions, indices, 0.55);
  return { modifiedCount, normals };
}

/**
 * Helper to create a Babylon Mesh directly from procedural iron ore VertexData.
 * Applies vertex buffers as updatable so iron deposits can be chipped in place at runtime.
 */
export function createProceduralIronOreMesh(
  name: string,
  scene: Scene,
  options: IronOreGeometryOptions
): Mesh {
  const mesh = new Mesh(name, scene);
  const vertexData = buildIronOreVertexData(options);
  vertexData.applyToMesh(mesh, true);
  return mesh;
}

/**
 * Helper to create a Babylon Mesh directly from procedural ice vent VertexData.
 */
export function createProceduralIceVentMesh(
  name: string,
  scene: Scene,
  options: IceVentGeometryOptions
): Mesh {
  const mesh = new Mesh(name, scene);
  const vertexData = buildIceVentVertexData(options);
  vertexData.applyToMesh(mesh);
  return mesh;
}

/**
 * Computes a tangent-space normal map RGBA buffer from a scalar heightfield using Sobel gradients.
 */
export function buildNormalMapFromHeightfield(
  heights: Float32Array,
  size: number,
  strength: number
): Uint8Array {
  const normal = new Uint8Array(size * size * 4);
  const sample = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return heights[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len;
      ny /= len;
      nz /= len;

      const idx = (y * size + x) * 4;
      normal[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      normal[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      normal[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      normal[idx + 3] = 255;
    }
  }

  return normal;
}

/**
 * Generates deterministic, seamlessly tileable RGBA buffers (albedo, metallic-roughness-AO,
 * and tangent-space normal map) for weathered Martian iron ore with exposed metallic veins.
 */
export function generateIronOreTextureBuffers(
  size = 256,
  seed = 'mars_iron_ore_v1'
): ProceduralTextureBuffers {
  const noiseA = createNoise3D(alea(`${seed}_a`));
  const noiseB = createNoise3D(alea(`${seed}_b`));

  const albedo = new Uint8Array(size * size * 4);
  const metallicRoughness = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);

  const twoPi = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const cv = Math.cos(v * twoPi);
    const sv = Math.sin(v * twoPi);

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const cu = Math.cos(u * twoPi);
      const su = Math.sin(u * twoPi);

      // Tileable periodic 3D noise sampling
      const n1 = noiseA(cu * 1.6 + 2.1, su * 1.6 + 0.7, cv * 1.6 + sv * 1.2) * 0.5 + 0.5;
      const n2 = noiseA(cu * 3.8 + sv * 1.4, su * 3.8 + cv * 1.4, (cv - sv) * 2.6) * 0.5 + 0.5;
      const n3 = noiseB(cu * 8.2, su * 8.2, cv * 8.2 + sv * 4.1) * 0.5 + 0.5;

      // Ridged metallic iron veins cutting across oxidized Martian hematite rock
      const veinField = 1 - Math.abs(noiseB(cu * 2.4 + 5.3, su * 2.4 + cv * 1.8, sv * 2.4 + 3.7));
      const veinMask = smoothstep(0.66, 0.9, veinField + (n2 - 0.5) * 0.16);

      // Dust accumulation in dark crevices
      const baseHeight = n1 * 0.45 + n2 * 0.32 + n3 * 0.13 + veinMask * 0.25;
      heights[y * size + x] = clamp(baseHeight, 0, 1);

      const creviceMask = smoothstep(0.45, 0.2, baseHeight);

      // Oxidized hematite/rust rock color
      let r = 98 + n1 * 48 + n2 * 24 - creviceMask * 32;
      let g = 46 + n1 * 24 + n2 * 14 - creviceMask * 18;
      let b = 32 + n1 * 14 + n2 * 10 - creviceMask * 12;

      // Blend exposed burnished iron-nickel veins
      const metalR = 112 + n3 * 46;
      const metalG = 120 + n3 * 48;
      const metalB = 132 + n3 * 52;

      r = r * (1 - veinMask) + metalR * veinMask;
      g = g * (1 - veinMask) + metalG * veinMask;
      b = b * (1 - veinMask) + metalB * veinMask;

      const idx = (y * size + x) * 4;
      albedo[idx] = Math.round(clamp(r, 0, 255));
      albedo[idx + 1] = Math.round(clamp(g, 0, 255));
      albedo[idx + 2] = Math.round(clamp(b, 0, 255));
      albedo[idx + 3] = 255;

      // Babylon PBR metallicTexture convention: R = AO, G = Roughness, B = Metallic
      const ao = clamp(0.6 + baseHeight * 0.4, 0.45, 1.0);
      const roughness = clamp(0.86 - veinMask * 0.56 + (n3 - 0.5) * 0.12, 0.18, 0.95);
      const metallic = clamp(0.18 + veinMask * 0.76, 0.1, 0.96);

      metallicRoughness[idx] = Math.round(ao * 255);
      metallicRoughness[idx + 1] = Math.round(roughness * 255);
      metallicRoughness[idx + 2] = Math.round(metallic * 255);
      metallicRoughness[idx + 3] = 255;
    }
  }

  const normal = buildNormalMapFromHeightfield(heights, size, 3.2);
  return { size, albedo, metallicRoughness, normal };
}

/**
 * Generates deterministic, seamlessly tileable RGBA buffers for a frosted Martian ice-vent crust.
 */
export function generateIceVentTextureBuffers(
  size = 256,
  seed = 'mars_ice_vent_v1'
): ProceduralTextureBuffers {
  const noiseA = createNoise3D(alea(`${seed}_a`));
  const noiseB = createNoise3D(alea(`${seed}_b`));

  const albedo = new Uint8Array(size * size * 4);
  const metallicRoughness = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);

  const twoPi = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const cv = Math.cos(v * twoPi);
    const sv = Math.sin(v * twoPi);

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const cu = Math.cos(u * twoPi);
      const su = Math.sin(u * twoPi);

      const n1 = noiseA(cu * 1.8 + 1.1, su * 1.8 + 3.2, cv * 1.8 + sv * 1.1) * 0.5 + 0.5;
      const n2 = noiseA(cu * 4.4 + sv * 1.2, su * 4.4 + cv * 1.2, (cv + sv) * 2.4) * 0.5 + 0.5;
      const n3 = noiseB(cu * 9.0, su * 9.0, cv * 9.0 - sv * 3.5) * 0.5 + 0.5;

      // Crystalline frost veins & dark frozen basalt patches
      const frostMask = smoothstep(0.32, 0.72, n1 * 0.65 + n2 * 0.35);
      const crystalCrack = 1 - Math.abs(noiseB(cu * 3.2 + 4.1, su * 3.2, cv * 3.2 + sv * 2.1));
      const iceGlaze = smoothstep(0.62, 0.88, crystalCrack);

      const heightVal = clamp(n1 * 0.4 + n2 * 0.35 + n3 * 0.15 + iceGlaze * 0.2, 0, 1);
      heights[y * size + x] = heightVal;

      // Dark wet basalt base -> glacial blue ice -> bright white-cyan frost rime
      const r = 124 + frostMask * 88 + iceGlaze * 33 + (n3 - 0.5) * 18;
      const g = 154 + frostMask * 78 + iceGlaze * 19 + (n3 - 0.5) * 18;
      const b = 177 + frostMask * 61 + iceGlaze * 15 + (n3 - 0.5) * 14;

      const idx = (y * size + x) * 4;
      albedo[idx] = Math.round(clamp(r, 0, 255));
      albedo[idx + 1] = Math.round(clamp(g, 0, 255));
      albedo[idx + 2] = Math.round(clamp(b, 0, 255));
      albedo[idx + 3] = 255;

      const ao = clamp(0.68 + heightVal * 0.32, 0.55, 1.0);
      const roughness = clamp(
        0.79 - iceGlaze * 0.26 - frostMask * 0.085 + (n3 - 0.5) * 0.1,
        0.14,
        0.85
      );
      const metallic = clamp(0.04 + iceGlaze * 0.08, 0.02, 0.15);

      metallicRoughness[idx] = Math.round(ao * 255);
      metallicRoughness[idx + 1] = Math.round(roughness * 255);
      metallicRoughness[idx + 2] = Math.round(metallic * 255);
      metallicRoughness[idx + 3] = 255;
    }
  }

  const normal = buildNormalMapFromHeightfield(heights, size, 2.6);
  return { size, albedo, metallicRoughness, normal };
}

export function createTiledRawTexture(
  data: Uint8Array,
  size: number,
  scene: Scene,
  name: string,
  uvScale: number
): RawTexture {
  const tex = RawTexture.CreateRGBATexture(
    data,
    size,
    size,
    scene,
    true,
    false,
    Texture.TRILINEAR_SAMPLINGMODE
  );
  tex.name = name;
  tex.wrapU = Texture.WRAP_ADDRESSMODE;
  tex.wrapV = Texture.WRAP_ADDRESSMODE;
  tex.uScale = uvScale;
  tex.vScale = uvScale;
  return tex;
}

/**
 * Creates a rich, cached-ready PBRMaterial for procedural Martian iron ore deposits & chunks.
 */
export function createProceduralIronOreMaterial(
  scene: Scene,
  name = 'iron_ore_procedural_pbr',
  uvScale = 2.0
): PBRMaterial {
  const buffers = generateIronOreTextureBuffers(256, `${name}_tex`);
  const material = new PBRMaterial(name, scene);

  const albedoTex = createTiledRawTexture(
    buffers.albedo,
    buffers.size,
    scene,
    `${name}_albedo`,
    uvScale
  );
  const mrTex = createTiledRawTexture(
    buffers.metallicRoughness,
    buffers.size,
    scene,
    `${name}_mr`,
    uvScale
  );
  const normalTex = createTiledRawTexture(
    buffers.normal,
    buffers.size,
    scene,
    `${name}_normal`,
    uvScale
  );

  material.albedoTexture = albedoTex;
  material.metallicTexture = mrTex;
  material.useRoughnessFromMetallicTextureAlpha = false;
  material.useRoughnessFromMetallicTextureGreen = true;
  material.useMetallnessFromMetallicTextureBlue = true;
  material.useAmbientOcclusionFromMetallicTextureRed = true;

  material.bumpTexture = normalTex;
  material.bumpTexture.level = 0.85;

  // Base multipliers (modulated by metallicTexture channels)
  material.metallic = 1.0;
  material.roughness = 1.0;
  material.environmentIntensity = 0.9;

  return material;
}

/**
 * Creates a crisp, frosted translucent PBRMaterial for Martian water/ice vent mounds.
 */
export function createProceduralIceVentMaterial(
  scene: Scene,
  name = 'water_ice_vent_procedural_pbr',
  uvScale = 1.8
): PBRMaterial {
  const buffers = generateIceVentTextureBuffers(256, `${name}_tex`);
  const material = new PBRMaterial(name, scene);

  const albedoTex = createTiledRawTexture(
    buffers.albedo,
    buffers.size,
    scene,
    `${name}_albedo`,
    uvScale
  );
  const mrTex = createTiledRawTexture(
    buffers.metallicRoughness,
    buffers.size,
    scene,
    `${name}_mr`,
    uvScale
  );
  const normalTex = createTiledRawTexture(
    buffers.normal,
    buffers.size,
    scene,
    `${name}_normal`,
    uvScale
  );

  material.albedoTexture = albedoTex;
  material.metallicTexture = mrTex;
  material.useRoughnessFromMetallicTextureAlpha = false;
  material.useRoughnessFromMetallicTextureGreen = true;
  material.useMetallnessFromMetallicTextureBlue = true;
  material.useAmbientOcclusionFromMetallicTextureRed = true;

  material.bumpTexture = normalTex;
  material.bumpTexture.level = 0.26;

  material.metallic = 1.0;
  material.roughness = 1.0;
  material.alpha = 0.92;
  material.emissiveColor = new Color3(0.013, 0.028, 0.033);

  material.subSurface.isTranslucencyEnabled = true;
  material.subSurface.translucencyIntensity = 0.2;
  material.subSurface.tintColor = new Color3(0.55, 0.85, 1.0);
  detailSurface(material, 'ice');

  return material;
}
