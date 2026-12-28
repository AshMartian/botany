import { terrainDropDistance } from './TerrainGravity';
import createManifold, { type ManifoldModule } from 'manifold-3d/manifold.js';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import type { Manifold } from 'manifold-3d';
import type {
  VolumeBrush,
  VolumeCutPreview,
  VolumeCutRegion,
  VolumeMeshData,
  VolumePatch,
  VolumeProtectedColumn,
  VolumeSettlement,
} from './VolumeTypes';

let module: ManifoldModule | undefined;
let initialization: Promise<void> | undefined;
const MAX_CACHED_SOLIDS = 16;
const solids = new Map<string, Manifold>();
const materialSolids = new Map<string, Manifold>();

/** Release native WASM allocations when a scene or isolated test session ends. */
export function clearVolumeKernelCache(): void {
  for (const solid of solids.values()) solid.delete();
  solids.clear();
  for (const solid of materialSolids.values()) solid.delete();
  materialSolids.clear();
}

function geometryKey(patch: VolumePatch): string {
  return JSON.stringify({
    key: patch.key,
    origin: patch.origin,
    width: patch.width,
    depth: patch.depth,
    nx: patch.nx,
    nz: patch.nz,
    heights: patch.heights,
    cuts: patch.cuts,
    settlements: patch.settlements,
  });
}

function rememberSolid(patch: VolumePatch, solid: Manifold): void {
  const key = geometryKey(patch);
  const copy = solid.translate([0, 0, 0]);
  solids.get(key)?.delete();
  solids.delete(key);
  solids.set(key, copy);
  while (solids.size > MAX_CACHED_SOLIDS) {
    const oldest = solids.keys().next().value as string;
    solids.get(oldest)!.delete();
    solids.delete(oldest);
  }
}

/** Browser uses the bundled local WASM. Tests can supply the same binary directly. */
export function initVolumeKernel(wasmBinary?: Uint8Array): Promise<void> {
  initialization ??= createManifold({
    wasmBinary,
    locateFile: (path) => (path.endsWith('.wasm') ? wasmUrl : path),
  })
    .then((loaded) => {
      loaded.setup();
      module = loaded;
    })
    .catch((error: unknown) => {
      initialization = undefined;
      throw error;
    });
  return initialization;
}

function runtime(): ManifoldModule {
  if (!module) throw new Error('Call initVolumeKernel() before building terrain volumes.');
  return module;
}

function assertFinite(values: number[], label: string): void {
  if (!values.every(Number.isFinite))
    throw new Error(`Invalid ${label}: coordinates must be finite.`);
}

function validatePatch(patch: VolumePatch): void {
  const { nx, nz, width, depth, origin, heights } = patch;
  assertFinite([width, depth, origin.x, origin.y, origin.z, ...heights], 'terrain patch');
  if (
    !Number.isInteger(nx) ||
    !Number.isInteger(nz) ||
    nx < 2 ||
    nz < 2 ||
    width <= 0 ||
    depth <= 0 ||
    heights.length !== nx * nz ||
    heights.some((h) => h <= origin.y)
  ) {
    throw new Error('Invalid terrain patch grid, dimensions, or floor.');
  }
}

function validateBrush(brush: VolumeBrush): void {
  assertFinite([brush.center.x, brush.center.y, brush.center.z, brush.radius], 'volume brush');
  if (brush.radius <= 0) throw new Error('Volume brush radius must be positive.');
  if (brush.axis) {
    const { x, y, z } = brush.axis;
    assertFinite([x, y, z], 'bore axis');
    if (Math.hypot(x, y, z) <= 0) throw new Error('Bore axis must be nonzero.');
  }
  for (const column of brush.protectedColumns ?? []) {
    assertFinite(
      [column.x, column.z, column.radius, column.top, column.bottom],
      'protected column'
    );
    if (column.radius <= 0 || column.top <= column.bottom)
      throw new Error('Invalid protected column dimensions.');
  }
}

function createColumn(patch: VolumePatch): Manifold {
  const { nx, nz, width, depth, heights, origin } = patch;
  const count = nx * nz;
  const positions = new Float32Array(count * 6);
  const indices: number[] = [];
  for (let z = 0; z < nz; z++) {
    for (let x = 0; x < nx; x++) {
      const i = z * nx + x;
      positions.set([(x * width) / (nx - 1), heights[i] - origin.y, (z * depth) / (nz - 1)], i * 3);
      positions.set([(x * width) / (nx - 1), 0, (z * depth) / (nz - 1)], (i + count) * 3);
      if (x < nx - 1 && z < nz - 1) {
        const a = i,
          b = i + 1,
          c = i + nx,
          d = c + 1;
        indices.push(a, c, d, a, d, b);
        indices.push(a + count, b + count, d + count, a + count, d + count, c + count);
      }
    }
  }
  // Each directed top boundary edge has the solid on its left when seen from above.
  const wall = (a: number, b: number) => indices.push(a, b, a + count, b, b + count, a + count);
  for (let x = 0; x < nx - 1; x++) {
    wall(x, x + 1);
    wall((nz - 1) * nx + x + 1, (nz - 1) * nx + x);
  }
  for (let z = 0; z < nz - 1; z++) {
    wall((z + 1) * nx, z * nx);
    wall(z * nx + nx - 1, (z + 1) * nx + nx - 1);
  }
  const { Manifold: Solid, Mesh } = runtime();
  return new Solid(
    new Mesh({ numProp: 3, vertProperties: positions, triVerts: Uint32Array.from(indices) })
  );
}

function brushShape(brush: VolumeBrush): Manifold {
  const { Manifold: Solid } = runtime();
  if (!brush.axis) return Solid.sphere(brush.radius, 32);
  const { x, y, z } = brush.axis;
  const cylinder = Solid.cylinder(2 * Math.hypot(x, y, z), brush.radius, brush.radius, 32, true);
  try {
    // Manifold cylinders run along local +Z. Pitch before yaw to follow the grade.
    const degrees = 180 / Math.PI;
    return cylinder.rotate([
      -Math.atan2(y, Math.hypot(x, z)) * degrees,
      Math.atan2(x, z) * degrees,
      0,
    ]);
  } finally {
    cylinder.delete();
  }
}

function cutterFor(patch: VolumePatch, brush: VolumeBrush): Manifold {
  validateBrush(brush);
  const { Manifold: Solid } = runtime();
  const { origin } = patch;
  const shape = brushShape(brush);
  let cutter: Manifold;
  try {
    cutter = shape.translate([
      brush.center.x - origin.x,
      brush.center.y - origin.y,
      brush.center.z - origin.z,
    ]);
  } finally {
    shape.delete();
  }
  try {
    for (const column of brush.protectedColumns ?? []) {
      const cylinder = Solid.cylinder(
        column.top - column.bottom,
        column.radius,
        column.radius,
        32,
        true
      );
      let rotated: Manifold | undefined;
      let support: Manifold | undefined;
      try {
        rotated = cylinder.rotate([90, 0, 0]);
        support = rotated.translate([
          column.x - origin.x,
          (column.top + column.bottom) / 2 - origin.y,
          column.z - origin.z,
        ]);
        const next = cutter.subtract(support);
        cutter.delete();
        cutter = next;
      } finally {
        support?.delete();
        rotated?.delete();
        cylinder.delete();
      }
    }
    return cutter;
  } catch (error) {
    cutter.delete();
    throw error;
  }
}

function subtractBrush(solid: Manifold, patch: VolumePatch, brush: VolumeBrush): Manifold {
  const cutter = cutterFor(patch, brush);
  try {
    return solid.subtract(cutter);
  } finally {
    cutter.delete();
  }
}

function settlementBody(patch: VolumePatch, event: VolumeSettlement): Manifold {
  const { Manifold: Solid, Mesh } = runtime();
  const body = new Solid(
    new Mesh({
      numProp: 3,
      vertProperties: Float32Array.from(event.positions),
      triVerts: Uint32Array.from(event.indices),
    })
  );
  try {
    return body.translate([
      event.origin.x - patch.origin.x,
      event.origin.y - patch.origin.y,
      event.origin.z - patch.origin.z,
    ]);
  } finally {
    body.delete();
  }
}

function applySettlement(
  solid: Manifold,
  patch: VolumePatch,
  event: VolumeSettlement,
  clip: boolean
): Manifold {
  const body = settlementBody(patch, event);
  const carried = solid.intersect(body);
  const remainder = solid.subtract(body);
  const falling = carried.translate([0, -event.drop, 0]);

  let column: Manifold | undefined, landed: Manifold | undefined;
  try {
    if (clip) {
      column = createColumn(patch);
      landed = falling.intersect(column);
    }
    const result = remainder.add(landed ?? falling);
    result.volume(); // Materialize the Boolean before releasing its temporary operands.
    return result;
  } finally {
    landed?.delete();
    column?.delete();
    falling.delete();
    remainder.delete();
    carried.delete();
    body.delete();
  }
}

function solidFor(patch: VolumePatch): Manifold {
  validatePatch(patch);
  for (const cut of patch.cuts) validateBrush(cut);
  const key = geometryKey(patch);
  const cached = solids.get(key);
  if (cached) {
    solids.delete(key);
    solids.set(key, cached);
    return cached.translate([0, 0, 0]);
  }
  let solid = createColumn(patch);
  try {
    for (let index = 0; index <= patch.cuts.length; index++) {
      for (const event of patch.settlements ?? []) {
        if (event.afterCut !== index) continue;
        const next = applySettlement(solid, patch, event, true);
        solid.delete();
        solid = next;
      }
      if (index < patch.cuts.length) {
        const next = subtractBrush(solid, patch, patch.cuts[index]);
        solid.delete();
        solid = next;
      }
    }
    rememberSolid(patch, solid);
    return solid;
  } catch (error) {
    solid.delete();
    throw error;
  }
}

function meshFor(solid: Manifold): VolumeMeshData {
  // 3.4's runtime returns an embind enum although its declaration says string.
  const status: unknown = solid.status();
  const code = typeof status === 'string' ? status : (status as { value: number }).value;
  if (code !== 'NoError' && code !== 0) throw new Error(`Terrain volume geometry failed: ${code}.`);
  const mesh = solid.getMesh();
  const positions = new Float32Array((mesh.vertProperties.length / mesh.numProp) * 3);
  for (let i = 0; i < positions.length / 3; i++)
    positions.set(mesh.vertProperties.subarray(i * mesh.numProp, i * mesh.numProp + 3), i * 3);
  const indices = new Uint32Array(mesh.triVerts.length);
  // Babylon's default left-handed mesh winding is opposite Manifold's outward CCW.
  for (let i = 0; i < indices.length; i += 3)
    indices.set([mesh.triVerts[i + 2], mesh.triVerts[i + 1], mesh.triVerts[i]], i);
  return { positions, indices, volume: solid.volume() };
}

export function buildVolumePatch(patch: VolumePatch): VolumeMeshData {
  const solid = solidFor(patch);
  try {
    return meshFor(solid);
  } finally {
    solid.delete();
  }
}

/** Pure preview; a no-op does not append another persisted operation. */
export function previewVolumeCut(patch: VolumePatch, brush: VolumeBrush): VolumeCutPreview {
  const before = solidFor(patch);
  let after: Manifold | undefined;
  try {
    after = subtractBrush(before, patch, brush);
    const mesh = meshFor(after);
    const removedVolume = Math.max(0, before.volume() - mesh.volume);
    const updatedPatch =
      removedVolume > 1e-6 ? { ...patch, cuts: [...patch.cuts, structuredClone(brush)] } : patch;
    if (updatedPatch !== patch) rememberSolid(updatedPatch, after);
    return { ...mesh, removedVolume, updatedPatch };
  } finally {
    after?.delete();
    before.delete();
  }
}

export function validateVolumeCutRegions(regions: readonly VolumeCutRegion[]): void {
  if (!Array.isArray(regions) || regions.length > 256)
    throw new Error('Invalid excavation material regions.');
  const ids = new Set<string>();
  for (let i = 0; i < regions.length; i++) {
    const region = regions[i];
    if (
      !region ||
      typeof region.id !== 'string' ||
      region.id.length === 0 ||
      region.id.length > 256 ||
      ['__proto__', 'constructor', 'prototype'].includes(region.id) ||
      ids.has(region.id) ||
      !region.center ||
      ![region.center.x, region.center.y, region.center.z, region.radius].every(Number.isFinite) ||
      region.radius <= 0 ||
      region.radius > 64
    )
      throw new Error('Invalid excavation material region.');
    ids.add(region.id);
    for (let j = 0; j < i; j++) {
      const other = regions[j];
      if (
        Math.hypot(
          region.center.x - other.center.x,
          region.center.y - other.center.y,
          region.center.z - other.center.z
        ) <
        region.radius + other.radius - 1e-7
      )
        throw new Error('Excavation material regions overlap.');
    }
  }
}

function materialKey(patch: VolumePatch, region: VolumeCutRegion): string {
  return `${geometryKey(patch)}|${JSON.stringify(region)}`;
}
function cacheMaterial(patch: VolumePatch, region: VolumeCutRegion, solid: Manifold) {
  const key = materialKey(patch, region);
  materialSolids.get(key)?.delete();
  materialSolids.delete(key);
  materialSolids.set(key, solid.translate([0, 0, 0]));
  while (materialSolids.size > 16) {
    const key = materialSolids.keys().next().value as string;
    materialSolids.get(key)!.delete();
    materialSolids.delete(key);
  }
}
function materialFor(patch: VolumePatch, region: VolumeCutRegion): Manifold {
  const key = materialKey(patch, region),
    cached = materialSolids.get(key);
  if (cached) return cached.translate([0, 0, 0]);
  const sphere = runtime().Manifold.sphere(region.radius, 32);
  let body: Manifold;
  try {
    body = sphere.translate([
      region.center.x - patch.origin.x,
      region.center.y - patch.origin.y,
      region.center.z - patch.origin.z,
    ]);
  } finally {
    sphere.delete();
  }
  try {
    // Previously removed mineral stays air even if another body's rock later
    // lands there. Replay material provenance in the same order as the solid.
    for (let index = 0; index <= patch.cuts.length; index++) {
      for (const event of patch.settlements ?? [])
        if (event.afterCut === index) {
          const next = applySettlement(body, patch, event, false);
          body.delete();
          body = next;
        }
      if (index < patch.cuts.length) {
        const next = subtractBrush(body, patch, patch.cuts[index]);
        next.volume();
        body.delete();
        body = next;
      }
    }
    cacheMaterial(patch, region, body);
    return body;
  } catch (error) {
    body.delete();
    throw error;
  }
}

/** Actual newly removed solid within each material body, including prior air and footing exclusions. */
export function measureVolumeCutRegions(
  patch: VolumePatch,
  brush: VolumeBrush,
  regions: readonly VolumeCutRegion[]
): Record<string, number> {
  validateVolumeCutRegions(regions);
  if (regions.length === 0) return {};
  const before = solidFor(patch);
  let cutter: Manifold | undefined;
  let removed: Manifold | undefined;
  try {
    cutter = cutterFor(patch, brush);
    removed = before.intersect(cutter);
    const amounts: Record<string, number> = {};
    for (const region of regions) {
      // Gravity changes only Y. This conservative swept bound keeps unrelated
      // veins out of cold material-provenance replay, even after several falls.
      const fall = (patch.settlements ?? []).reduce((sum, e) => sum + e.drop, 0);
      const nearestY = Math.max(region.center.y - fall, Math.min(region.center.y, brush.center.y));
      if (
        Math.hypot(
          region.center.x - brush.center.x,
          nearestY - brush.center.y,
          region.center.z - brush.center.z
        ) >=
        region.radius +
          brush.radius +
          (brush.axis ? Math.hypot(brush.axis.x, brush.axis.y, brush.axis.z) : 0)
      ) {
        amounts[region.id] = 0;
        continue;
      }
      const body = materialFor(patch, region);
      let ore: Manifold | undefined, after: Manifold | undefined;
      try {
        ore = removed.intersect(body);
        amounts[region.id] = Math.max(0, ore.volume());
        after = subtractBrush(body, patch, brush);
        after.volume();
        cacheMaterial({ ...patch, cuts: [...patch.cuts, brush] }, region, after);
      } finally {
        after?.delete();
        ore?.delete();
        body.delete();
      }
    }
    return amounts;
  } finally {
    removed?.delete();
    cutter?.delete();
    before.delete();
  }
}

/** Independent, potentially overlapping columns of interest. Unlike ore
 * regions these are measurements only and never debit material rewards. */
export function measureCutColumns(
  patch: VolumePatch,
  brush: VolumeBrush,
  columns: readonly VolumeProtectedColumn[]
): number[] {
  if (!columns.length) return [];
  const before = solidFor(patch);
  let cutter: Manifold | undefined;
  let removed: Manifold | undefined;
  try {
    cutter = cutterFor(patch, brush);
    removed = before.intersect(cutter);
    const result: number[] = [];
    for (const { x, z, radius, top, bottom } of columns) {
      const body = cutterFor(patch, {
        id: 'measure',
        center: { x, y: (top + bottom) / 2, z },
        axis: { x: 0, y: (top - bottom) / 2, z: 0 },
        radius,
      });
      let overlap: Manifold | undefined;
      try {
        overlap = removed.intersect(body);
        result.push(Math.max(0, overlap.volume()));
      } finally {
        overlap?.delete();
        body.delete();
      }
    }
    return result;
  } finally {
    removed?.delete();
    cutter?.delete();
    before.delete();
  }
}

/** Cheap topology gate: a single positive connected body cannot be a new
 * floating island. Negative enclosed-air shells are not rock fragments. */
export function hasDetachedCandidates(patch: VolumePatch): boolean {
  const solid = solidFor(patch);
  const parts = solid.decompose();
  try {
    return parts.filter((p) => p.volume() > 1e-6).length > 1;
  } finally {
    for (const p of parts) p.delete();
    solid.delete();
  }
}

/** Settle disconnected solids across a complete connected sector group. Outer
 * faces remain attached to unedited terrain. Internal sector faces are NOT support.
 * The whole transaction refuses capacity/geometry failures before publishing credit.
 */
export function settleVolumePatches(patches: readonly VolumePatch[], id: string): VolumePatch[] {
  if (!patches.length) return [];
  if (patches.length > 128) throw new Error('Support workface exceeds 128 sectors.');
  const origin = patches[0].origin,
    { Manifold: Solid } = runtime();
  const sources: Manifold[] = [],
    parts: Manifold[] = [];
  let combined: Manifold | undefined, ground: Manifold | undefined;
  const events: VolumeSettlement[] = [];
  try {
    for (const p of patches) {
      const source = solidFor(p);
      try {
        sources.push(
          source.translate([p.origin.x - origin.x, p.origin.y - origin.y, p.origin.z - origin.z])
        );
      } finally {
        source.delete();
      }
    }
    combined = Solid.union(sources);
    parts.push(...combined.decompose());
    const at = (x: number, z: number) =>
      patches.some(
        (p) =>
          x >= p.origin.x - 1e-5 &&
          x <= p.origin.x + p.width + 1e-5 &&
          z >= p.origin.z - 1e-5 &&
          z <= p.origin.z + p.depth + 1e-5
      );
    const supported = (part: Manifold) => {
      const mesh = meshFor(part),
        pos = mesh.positions;
      for (let i = 0; i < pos.length; i += 3) {
        const x = pos[i] + origin.x,
          y = pos[i + 1] + origin.y,
          z = pos[i + 2] + origin.z;
        for (const p of patches) {
          if (
            x < p.origin.x - 1e-4 ||
            x > p.origin.x + p.width + 1e-4 ||
            z < p.origin.z - 1e-4 ||
            z > p.origin.z + p.depth + 1e-4
          )
            continue;
          if (y <= p.origin.y + 1e-4) return true;
          if (Math.abs(x - p.origin.x) < 1e-4 && !at(x - 0.001, z)) return true;
          if (Math.abs(x - p.origin.x - p.width) < 1e-4 && !at(x + 0.001, z)) return true;
          if (Math.abs(z - p.origin.z) < 1e-4 && !at(x, z - 0.001)) return true;
          if (Math.abs(z - p.origin.z - p.depth) < 1e-4 && !at(x, z + 0.001)) return true;
        }
      }
      return false;
    };
    const detached = parts.filter((p) => p.volume() > 1e-6 && !supported(p));
    if (!detached.length) return [...patches];
    if (detached.length > 32) throw new Error('Too many detached bodies in one stroke.');
    const loose = Solid.union(detached);
    try {
      ground = combined.subtract(loose);
      ground.volume();
    } finally {
      loose.delete();
    }
    detached.sort((a, b) => a.boundingBox().min[1] - b.boundingBox().min[1]);
    for (const part of detached) {
      const drop = terrainDropDistance(meshFor(part), meshFor(ground));
      if (!Number.isFinite(drop)) throw new Error('Detached rock has no loaded landing surface.');
      // Contact at rest is support, even if two solids share only an edge.
      if (drop <= 0.002) {
        const next = ground.add(part);
        ground.delete();
        ground = next;
        continue;
      }
      const mesh = part.getMesh();
      if (mesh.numProp !== 3 || mesh.vertProperties.length > 98304 || mesh.triVerts.length > 196608)
        throw new Error('Detached body exceeds save geometry budget.');
      const event: VolumeSettlement = {
        id: `fall:${id.slice(0, 160)}:${Array.from(id).reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0}:${origin.x}:${origin.z}:${events.length}`,
        afterCut: 0,
        origin: { ...origin },
        positions: Array.from(mesh.vertProperties),
        indices: Array.from(mesh.triVerts),
        drop,
      };
      events.push(event);
      const fallen = part.translate([0, -drop, 0]);
      try {
        const next = ground.add(fallen);
        ground.delete();
        ground = next;
      } finally {
        fallen.delete();
      }
    }
    if (!events.length) return [...patches];
    if (patches.some((p) => (p.settlements?.length ?? 0) + events.length > 128))
      throw new Error('Terrain settlement save capacity reached.');
    const next = patches.map((p) => ({
      ...p,
      settlements: [
        ...(p.settlements ?? []),
        ...events.map((e) => ({ ...e, afterCut: p.cuts.length })),
      ],
    }));
    const before = combined.volume();
    let after = 0;
    for (const p of next) after += buildVolumePatch(p).volume;
    if (Math.abs(before - after) > Math.max(0.001, before * 1e-6))
      throw new Error(
        `Falling terrain failed mass conservation: ${before} -> ${after}; drops ${events.map((e) => e.drop)}`
      );
    return next;
  } finally {
    ground?.delete();
    combined?.delete();
    for (const p of parts) p.delete();
    for (const p of sources) p.delete();
  }
}
