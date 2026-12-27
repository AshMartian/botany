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
} from './VolumeTypes';

let module: ManifoldModule | undefined;
let initialization: Promise<void> | undefined;
const MAX_CACHED_SOLIDS = 16;
const solids = new Map<string, Manifold>();

/** Release native WASM allocations when a scene or isolated test session ends. */
export function clearVolumeKernelCache(): void {
  for (const solid of solids.values()) solid.delete();
  solids.clear();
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
    for (const cut of patch.cuts) {
      const next = subtractBrush(solid, patch, cut);
      solid.delete();
      solid = next;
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
      if (
        Math.hypot(
          region.center.x - brush.center.x,
          region.center.y - brush.center.y,
          region.center.z - brush.center.z
        ) >=
        region.radius +
          brush.radius +
          (brush.axis ? Math.hypot(brush.axis.x, brush.axis.y, brush.axis.z) : 0)
      ) {
        amounts[region.id] = 0;
        continue;
      }
      const sphere = runtime().Manifold.sphere(region.radius, 32);
      let body: Manifold | undefined;
      let ore: Manifold | undefined;
      try {
        body = sphere.translate([
          region.center.x - patch.origin.x,
          region.center.y - patch.origin.y,
          region.center.z - patch.origin.z,
        ]);
        ore = removed.intersect(body);
        amounts[region.id] = Math.max(0, ore.volume());
      } finally {
        ore?.delete();
        body?.delete();
        sphere.delete();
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
