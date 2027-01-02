import { volumeGridHeight as gridTop } from './VolumeGrid';
import { roughBrushScale, roughBrushSeed } from './RoughBrush';
import { terrainWork } from './TerrainWork';
import { terrainDropDistance } from './TerrainGravity';
import createManifold, { type ManifoldModule } from 'manifold-3d/manifold.js';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import type { Manifold } from 'manifold-3d';
import type {
  VolumeVoid,
  VolumeBrush,
  VolumeCutPreview,
  VolumeCutRegion,
  VolumeMeshData,
  VolumePatch,
  VolumeProtectedColumn,
  VolumeSettlement,
  VolumeFill,
} from './VolumeTypes';

let module: ManifoldModule | undefined;
let initialization: Promise<void> | undefined;
const MAX_CACHED_SOLIDS = 16;
const solids = new Map<string, Manifold>();
const solidOwners = new Map<string, string>();
const materialSolids = new Map<string, Manifold>();

/** Release native WASM allocations when a scene or isolated test session ends. */
export function clearVolumeKernelCache(): void {
  for (const solid of solids.values()) solid.delete();
  solids.clear();
  solidOwners.clear();
  for (const solid of materialSolids.values()) solid.delete();
  materialSolids.clear();
}

type ReplayPatch = VolumePatch & { fillHeights?: number[] };
function geometryKey(patch: ReplayPatch): string {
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
    fills: patch.fills?.length ? patch.fills : undefined,
    fillHeights: patch.fillHeights,
  });
}

function rememberSolid(patch: VolumePatch, solid: Manifold): void {
  const key = geometryKey(patch);
  const copy = solid.translate([0, 0, 0]);
  solids.get(key)?.delete();
  solids.delete(key);
  solids.set(key, copy);
  const owner = `${patch.key}|${(patch as ReplayPatch).fillHeights ? 'air' : 'ground'}`;
  solidOwners.set(key, owner);
  // Retain the current body and one prefix. Repeated strokes on one workface
  // must not consume every slot with obsolete versions and evict its neighbors.
  let recent = 0;
  for (const candidate of [...solids.keys()].reverse()) {
    if (solidOwners.get(candidate) !== owner || ++recent <= 2) continue;
    solids.get(candidate)!.delete();
    solids.delete(candidate);
    solidOwners.delete(candidate);
  }
  while (solids.size > MAX_CACHED_SOLIDS) {
    const oldest = solids.keys().next().value as string;
    solids.get(oldest)!.delete();
    solids.delete(oldest);
    solidOwners.delete(oldest);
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
  if (brush.profile !== undefined && brush.profile !== 'rough-v1')
    throw new Error('Invalid excavation profile.');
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
  const roughen = (shape: Manifold, cylinder: boolean) => {
    if (!brush.profile) return shape;
    try {
      return shape.warp((v) => {
        const scale = roughBrushScale(
          roughBrushSeed(brush),
          v[0] / brush.radius,
          v[1] / brush.radius,
          v[2] / (cylinder ? Math.hypot(brush.axis!.x, brush.axis!.y, brush.axis!.z) : brush.radius)
        );
        v[0] *= scale;
        v[1] *= scale;
        if (!cylinder) v[2] *= scale;
      });
    } finally {
      shape.delete();
    }
  };
  if (!brush.axis) return roughen(Solid.sphere(brush.radius, 32), false);
  if (brush.quarryColumn) {
    const slope = brush.floorSlope ?? { x: 0, z: 0 },
      height = brush.axis.y;
    const pad = brush.radius * Math.hypot(slope.x, slope.z);
    const cylinder = Solid.cylinder(2 * height + pad, brush.radius, brush.radius, 32, true);
    let vertical: Manifold | undefined, rotated: Manifold | undefined;
    try {
      rotated = cylinder.rotate([-90, 0, 0]);
      vertical = rotated.translate([0, -pad / 2, 0]);
      return pad > 1e-9
        ? vertical.trimByPlane([-slope.x, 1, -slope.z], -height / Math.hypot(slope.x, 1, slope.z))
        : vertical.translate([0, 0, 0]);
    } finally {
      cylinder.delete();
      vertical?.delete();
      rotated?.delete();
    }
  }
  const { x, y, z } = brush.axis;
  const cylinder = roughen(
    Solid.cylinder(2 * Math.hypot(x, y, z), brush.radius, brush.radius, 32, true),
    true
  );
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
    const result = solid.subtract(cutter);
    return patch.fills?.length ? soilOriginal(result) : result;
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

function solidFor(patch: ReplayPatch): Manifold {
  validatePatch(patch);
  for (const cut of patch.cuts) validateBrush(cut);
  const key = geometryKey(patch);
  const cached = solids.get(key);
  if (cached) {
    solids.delete(key);
    solids.set(key, cached);
    return cached.translate([0, 0, 0]);
  }
  // A live shovel adds one paid layer. Reuse its already cached prefix instead
  // of replaying the complete excavation/fill history for every small deposit.
  const lastFill = patch.fills?.at(-1);
  if (
    lastFill &&
    lastFill.afterCut === patch.cuts.length &&
    lastFill.afterFall === (patch.settlements?.length ?? 0)
  ) {
    const prior = solids.get(geometryKey({ ...patch, fills: patch.fills!.slice(0, -1) }));
    if (prior) {
      const filled = applyFill(prior, patch, lastFill);
      rememberSolid(patch, filled);
      return filled;
    }
  }
  let solid = createColumn(patch);
  try {
    solid = terrainWork('history.replay', () => replayPatch(solid, patch));
    rememberSolid(patch, solid);
    return solid;
  } catch (error) {
    solid.delete();
    throw error;
  }
}

/** Loose soil grows vertically from actual upward faces. Connectivity alone
 * would let repeated rim strokes build an unsupported skin across deep air.
 * Refuse excess complexity atomically rather than truncating a chart-dependent
 * subset of faces and creating different soil quantities on another chart. */
function supportedFill(solid: Manifold, shape: Manifold): Manifold {
  if (shape.volume() <= 1e-9) return shape.subtract(shape);
  const { Manifold: Solid, Mesh } = runtime(),
    box = shape.boundingBox(),
    pad = 0.001,
    rise = 0.35;
  const cube = Solid.cube([
    box.max[0] - box.min[0] + 2 * pad,
    box.max[1] - box.min[1] + rise + 2 * pad,
    box.max[2] - box.min[2] + 2 * pad,
  ]);
  let region: Manifold | undefined, source: Manifold | undefined, support: Manifold | undefined;
  let cropped: Manifold | undefined;
  const shells: Manifold[] = [];
  try {
    region = cube.translate([box.min[0] - pad, box.min[1] - rise - pad, box.min[2] - pad]);
    cropped = solid.intersect(region);
    source = cropped.asOriginal();
    assertSolidStatus(source);
    const mesh = source.getMesh(),
      p = mesh.vertProperties,
      ids = mesh.triVerts,
      stride = mesh.numProp;
    const faces: number[][] = [];
    for (let i = 0; i < ids.length; i += 3) {
      const a = ids[i] * stride,
        b = ids[i + 1] * stride,
        c = ids[i + 2] * stride;
      const area = (p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]);
      if (area > 1e-10) faces.push([ids[i], ids[i + 1], ids[i + 2]]);
    }
    if (faces.length > 2048)
      throw new Error('Soil support is too detailed here · aim at a simpler floor.');
    if (!faces.length) return shape.subtract(shape);
    // Extrude each connected upward surface ONCE. Internal triangle edges do
    // not become walls or separate Boolean inputs, even after many soil edits.
    const parent = faces.map((_, i) => i),
      edges = new Map<string, number>();
    const root = (i: number): number => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    };
    faces.forEach((f, i) => {
      for (let j = 0; j < 3; j++) {
        const a = f[j],
          b = f[(j + 1) % 3],
          key = Math.min(a, b) + ':' + Math.max(a, b),
          other = edges.get(key);
        if (other !== undefined) parent[root(i)] = root(other);
        else edges.set(key, i);
      }
    });
    const groups = new Map<number, number[][]>();
    faces.forEach((f, i) => {
      const k = root(i);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(f);
    });
    // Normal repeated-fill fixtures use at most eight connected skins. The
    // retained saturated-phone case expanded to306 and spent ~0.5s in union.
    // Refuse that complexity BEFORE constructing shells; never drop islands.
    if (groups.size > 64)
      throw new Error('Soil support is too detailed here · aim at a simpler floor.');
    for (const group of groups.values()) {
      const local = new Map<number, number>(),
        vertices: number[] = [],
        triangles: number[] = [],
        boundary = new Map<string, [number, number]>();
      for (const f of group)
        for (const id of f)
          if (!local.has(id)) {
            local.set(id, local.size);
            const at = id * stride;
            vertices.push(p[at], p[at + 1] - 0.002, p[at + 2]);
          }
      const count = local.size;
      for (const [id] of local) {
        const at = id * stride;
        vertices.push(p[at], p[at + 1] + rise, p[at + 2]);
      }
      for (const f of group) {
        const [a, b, c] = f.map((id) => local.get(id)!);
        triangles.push(a, c, b, a + count, b + count, c + count);
        for (let j = 0; j < 3; j++) {
          const a = local.get(f[j])!,
            b = local.get(f[(j + 1) % 3])!,
            key = Math.min(a, b) + ':' + Math.max(a, b);
          if (boundary.has(key)) boundary.delete(key);
          else boundary.set(key, [a, b]);
        }
      }
      for (const [a, b] of boundary.values())
        triangles.push(a, b, b + count, a, b + count, a + count);
      shells.push(
        terrainWork(
          'fill.support.shell',
          () =>
            new Solid(
              new Mesh({
                numProp: 3,
                vertProperties: Float32Array.from(vertices),
                triVerts: Uint32Array.from(triangles),
              })
            )
        )
      );
    }
    for (const shell of shells) assertSolidStatus(shell);
    support = Solid.union(shells);
    assertSolidStatus(support);
    const result = shape.intersect(support);
    result.volume();
    return result;
  } finally {
    support?.delete();
    for (const p of shells) p.delete();
    source?.delete();
    cropped?.delete();
    region?.delete();
    cube.delete();
  }
}

/** Drop obsolete Boolean provenance and co-planar internal edges. This is not
 * tolerance-based simplification and does not move a physical terrain face. */
function soilOriginal(body: Manifold): Manifold {
  try {
    return body.asOriginal();
  } finally {
    body.delete();
  }
}

function applyFill(
  solid: Manifold,
  patch: ReplayPatch,
  fill: VolumeFill,
  depositOnly: boolean | 'space' = false
): Manifold {
  if (fill.material) {
    const m = fill.material;
    if (!m.indices.length) return solid.translate([0, 0, 0]);
    if (
      m.positions.length % 3 ||
      (m.tolerance !== undefined &&
        (!Number.isFinite(m.tolerance) || m.tolerance < 0 || m.tolerance > 0.001)) ||
      ((m.mergeFromVert !== undefined || m.mergeToVert !== undefined) &&
        (!m.mergeFromVert ||
          !m.mergeToVert ||
          m.mergeFromVert.length !== m.mergeToVert.length ||
          m.mergeFromVert.length > m.positions.length / 3 ||
          ![...m.mergeFromVert, ...m.mergeToVert].every(
            (i) => Number.isInteger(i) && i >= 0 && i < m.positions.length / 3
          ))) ||
      m.positions.length > 12288 ||
      m.indices.length % 3 ||
      m.indices.length > 24576 ||
      !m.indices.every((i) => Number.isInteger(i) && i >= 0 && i < m.positions.length / 3)
    )
      throw new Error('Invalid saved soil geometry.');
    assertFinite([...m.positions, m.origin.x, m.origin.y, m.origin.z], 'saved soil');
    const { Manifold: Solid, Mesh } = runtime();
    let body = new Solid(
      new Mesh({
        numProp: 3,
        vertProperties: Float32Array.from(m.positions),
        triVerts: Uint32Array.from(m.indices),
        mergeFromVert: m.mergeFromVert ? Uint32Array.from(m.mergeFromVert) : undefined,
        mergeToVert: m.mergeToVert ? Uint32Array.from(m.mergeToVert) : undefined,
      })
    );
    let placed: Manifold | undefined;
    try {
      assertSolidStatus(body);
      if (m.tolerance !== undefined) {
        // The installed JS Mesh constructor drops tolerance despite its type
        // declaration. Restore it on the solid before any further Boolean.
        const reconstructed = body.setTolerance(m.tolerance);
        body.delete();
        body = reconstructed;
        assertSolidStatus(body);
      }
      placed = body.translate([
        m.origin.x - patch.origin.x,
        m.origin.y - patch.origin.y,
        m.origin.z - patch.origin.z,
      ]);
      const result = depositOnly ? placed.translate([0, 0, 0]) : soilOriginal(solid.add(placed));
      result.volume();
      return result;
    } finally {
      placed?.delete();
      body.delete();
    }
  }
  validateBrush(fill.brush);
  if (
    !Number.isFinite(fill.verticalScale) ||
    fill.verticalScale < 0.001 ||
    fill.verticalScale > 1 ||
    (fill.ceilingY !== undefined && !Number.isFinite(fill.ceilingY))
  )
    throw new Error('Invalid backfill shape.');
  const h = fill.brush.center.y - patch.origin.y;
  const raw = cutterFor(patch, fill.brush);
  let moved: Manifold | undefined, scaled: Manifold | undefined, shape: Manifold | undefined;
  let clipped: Manifold | undefined,
    top: Manifold | undefined,
    column: Manifold | undefined,
    warped: Manifold | undefined;
  let centered: Manifold | undefined, rotated: Manifold | undefined, oriented: Manifold | undefined;
  let supported: Manifold | undefined;
  try {
    moved = raw.translate([0, -h, 0]);
    scaled = moved.scale([1, fill.verticalScale, 1]);
    shape = scaled.translate([0, h, 0]);
    if (fill.yaw !== undefined) {
      if (!Number.isFinite(fill.yaw) || Math.abs(fill.yaw) > 2 * Math.PI)
        throw new Error('Invalid fill rotation.');
      const x = fill.brush.center.x - patch.origin.x,
        z = fill.brush.center.z - patch.origin.z;
      centered = shape.translate([-x, 0, -z]);
      rotated = centered.rotate([0, (fill.yaw * 180) / Math.PI, 0]);
      oriented = rotated.translate([x, 0, z]);
    }
    if (fill.ceilingY !== undefined) {
      top = (oriented ?? shape).trimByPlane([0, -1, 0], -(fill.ceilingY - patch.origin.y));
    }
    // Backfill restores the saved terrain envelope, rather than mutating its
    // immutable native grid or growing through an adjacent sector's mask.
    if (fill.heightOffsets) {
      if (fill.heightOffsets.length !== patch.nx * patch.nz)
        throw new Error('Invalid backfill registration.');
      assertFinite(fill.heightOffsets, 'backfill registration');
      warped = (top ?? oriented ?? shape).warp((vertex) => {
        vertex[1] -= gridTop(patch, fill.heightOffsets!, vertex[0], vertex[2]);
      });
    }
    column = createColumn(patch.fillHeights ? { ...patch, heights: patch.fillHeights } : patch);
    clipped = (warped ?? top ?? oriented ?? shape).intersect(column);
    if (depositOnly === 'space') {
      const available = clipped.subtract(solid);
      available.volume();
      return available;
    }
    supported = terrainWork('fill.support', () => supportedFill(solid, clipped!));
    const result = depositOnly
      ? supported.translate([0, 0, 0])
      : soilOriginal(solid.add(supported));
    result.volume();
    return result;
  } finally {
    supported?.delete();
    clipped?.delete();
    column?.delete();
    warped?.delete();
    top?.delete();
    shape?.delete();
    scaled?.delete();
    moved?.delete();
    raw.delete();
    oriented?.delete();
    rotated?.delete();
    centered?.delete();
  }
}

/** Upper bound on NEW soil before support extrusion. Summing active-sector
 * bounds can cheaply refuse a saturated stroke without hundreds of tiny skins. */
export function backfillSpaceVolume(
  patch: VolumePatch,
  fill: VolumeFill,
  voids: readonly VolumeVoid[] = []
) {
  const before = solidWithVoids(patch, voids);
  let space: Manifold | undefined;
  try {
    space = applyFill(before, patch, { ...fill, material: undefined }, 'space');
    assertSolidStatus(space);
    const available = space.volume();
    if (!Number.isFinite(available) || available < -1e-6)
      throw Object.assign(
        new Error('Soil support is too detailed here · aim at a simpler floor.'),
        {
          availableVolume: String(available),
        }
      );
    return Math.max(0, available);
  } finally {
    space?.delete();
    before.delete();
  }
}

/** Prepare a positive stamp against the PRE-edit physical body, exactly once.
 * Literal stamps are idempotent when a registered foreign copy already contains
 * the same edit; a support calculation against that copy would add two layers. */
export function prepareVolumeFillMaterial(
  patch: VolumePatch,
  fill: VolumeFill,
  voids: readonly VolumeVoid[] = []
) {
  const before = solidWithVoids(patch, voids);
  let deposit: Manifold | undefined;
  try {
    // Keep the tiny bearing overlap in the saved stamp. Removing it before
    // Float32 serialization could recreate sub-millimetre gaps on reload.
    deposit = terrainWork('fill.stamp.prepare', () =>
      applyFill(before, patch, { ...fill, material: undefined }, true)
    );
    assertSolidStatus(deposit);
    const mesh = terrainWork('fill.stamp.export', () => deposit!.getMesh());
    // A brush's rectangular sector range can include a corner outside the
    // actual ellipsoid. Valid empty intersections have no stamp to serialize
    // and need no reconstruction metadata. Keep all NONEMPTY sector material;
    // this is not a per-sector volume threshold or partial-stroke truncation.
    if (!mesh.triVerts.length) return { origin: { ...patch.origin }, positions: [], indices: [] };
    const tolerance = deposit.tolerance();
    if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 0.001)
      throw new Error('Soil precision limit reached · aim at a simpler floor.');
    if (mesh.vertProperties.length > 12288 || mesh.triVerts.length > 24576)
      throw new Error('Soil layer is too detailed · aim at a simpler floor.');
    return {
      origin: { ...patch.origin },
      positions: Array.from(mesh.vertProperties),
      indices: Array.from(mesh.triVerts),
      tolerance,
      ...(mesh.mergeFromVert?.length
        ? {
            mergeFromVert: Array.from(mesh.mergeFromVert),
            mergeToVert: Array.from(mesh.mergeToVert),
          }
        : {}),
    };
  } finally {
    deposit?.delete();
    before.delete();
  }
}

/** Historical falls must occur after the air/cuts that released them. */
function replayPatch(solid: Manifold, patch: ReplayPatch): Manifold {
  const original = solid;
  try {
    // Replay bounded groups between fall events. A batch difference avoids
    // repeatedly rebuilding an ever-growing boundary after every historical cut.
    for (let index = 0; index <= patch.cuts.length; ) {
      const fills = (patch.fills ?? []).filter((f) => f.afterCut === index);
      let filled = 0;
      const deposit = (beforeFall: number) => {
        while (filled < fills.length && fills[filled].afterFall <= beforeFall) {
          const next = applyFill(solid, patch, fills[filled++]);
          if (solid !== original) solid.delete();
          solid = next;
        }
      };
      (patch.settlements ?? []).forEach((event, fall) => {
        if (event.afterCut !== index) return;
        deposit(fall);
        const next = applySettlement(solid, patch, event, true);
        if (solid !== original) solid.delete();
        solid = next;
      });
      deposit(Infinity);
      if (index === patch.cuts.length) break;
      const nextEvent = [...(patch.settlements ?? []), ...(patch.fills ?? [])].reduce(
        (end, e) => (e.afterCut > index ? Math.min(end, e.afterCut) : end),
        patch.cuts.length
      );
      const end = Math.min(index + 16, nextEvent);
      const cutters: Manifold[] = [];
      try {
        // Backfill replaces void space with inert soil. Keep all cuts in materialFor
        // so subsequent mining cannot recover previously extracted ore.
        for (let i = index; i < end; i++)
          if (!patch.cuts[i].backfilled) cutters.push(cutterFor(patch, patch.cuts[i]));
        if (!cutters.length) {
          index = end;
          continue;
        }
        const raw = runtime().Manifold.difference([solid, ...cutters]);
        const next = patch.fills?.length ? soilOriginal(raw) : raw;
        next.volume();
        if (solid !== original) solid.delete();
        solid = next;
      } finally {
        for (const cutter of cutters) cutter.delete();
      }
      index = end;
    }
    if (solid !== original) original.delete();
    return solid;
  } catch (error) {
    if (solid !== original) solid.delete();
    throw error;
  }
}

/** Bill unique material and reject a newly floating component across sector
 * joins. This bounded Boolean/support work is called only in the terrain worker. */
export function measureFilledChange(
  cases: readonly {
    before: VolumePatch;
    after: VolumePatch;
    beforeVoids: readonly VolumeVoid[];
    afterVoids: readonly VolumeVoid[];
  }[]
) {
  if (!cases.length) return 0;
  const origin = [...cases].sort((a, b) => a.before.key.localeCompare(b.before.key))[0].before
    .origin;
  const before: Manifold[] = [],
    after: Manifold[] = [];
  let a: Manifold | undefined, b: Manifold | undefined;
  const pieces: Manifold[] = [];
  try {
    for (const item of cases) {
      for (const [patch, voids, list] of [
        [item.before, item.beforeVoids, before],
        [item.after, item.afterVoids, after],
      ] as const) {
        const body = solidWithVoids(patch, voids);
        try {
          list.push(
            body.translate([
              patch.origin.x - origin.x,
              patch.origin.y - origin.y,
              patch.origin.z - origin.z,
            ])
          );
        } finally {
          body.delete();
        }
      }
    }
    a = runtime().Manifold.union(before);
    b = runtime().Manifold.union(after);
    assertSolidStatus(a);
    assertSolidStatus(b);
    const added = terrainWork('fill.measure.volume', () => {
      const beforeVolume = a!.volume(),
        afterVolume = b!.volume(),
        change = afterVolume - beforeVolume;
      if (![beforeVolume, afterVolume, change].every(Number.isFinite))
        throw new Error('Invalid backfill volume geometry.');
      return change;
    });
    if (added < -1e-5) throw new Error('Backfill cannot remove existing terrain.');
    if (added <= 1e-6) return 0;
    pieces.push(...b.decompose());
    for (const piece of pieces) {
      const contact = piece.intersect(a);
      try {
        assertSolidStatus(piece);
        assertSolidStatus(contact);
        const volume = piece.volume(),
          bearing = contact.volume();
        if (!Number.isFinite(volume) || !Number.isFinite(bearing))
          throw new Error('Invalid backfill bearing geometry.');
        // A fixed 1 mL contact floor rejected a valid 9 mL fragment whose 2 mm
        // bearing overlap was 0.105 mL. Keep that limit for larger bodies, but
        // require positive contact above 0.1% for smaller components. Zero
        // contact is still refused; no component or material is discarded.
        const requiredBearing = Math.min(1e-6, volume * 0.001);
        if (volume > 1e-6 && bearing <= requiredBearing)
          throw new Error('Backfill needs supported ground · aim at the floor.');
      } finally {
        contact.delete();
      }
    }
    return added;
  } finally {
    for (const p of pieces) p.delete();
    b?.delete();
    a?.delete();
    for (const p of [...before, ...after]) p.delete();
  }
}

/** Subtract only previously excavated air, never a foreign sector's rectangular solid.
 * Native top/edges stay native; the union prevents paying twice for chart-overlap air.
 */
function solidWithVoids(patch: VolumePatch, voids: readonly VolumeVoid[] = []): Manifold {
  if (!voids.length) return solidFor(patch);
  validatePatch(patch);
  const positive = !!patch.fills?.length || voids.some((v) => !!v.patch.fills?.length);
  let solid = createColumn(patch);
  try {
    // Positive stamps are mirrored atomically. Apply foreign FINAL air after
    // local positive replay, or a local old fill would resurrect soil removed
    // by a later cut in another chart. Keep the legacy all-negative path intact.
    if (positive) solid = replayPatch(solid, patch);
    for (const view of voids) {
      if (!view.patch.cuts.length && !view.patch.settlements?.length) continue;
      // Preserve the saved cutter operations above their old sampled top too.
      // Otherwise a higher native triangle in the destination chart caps a mouth.
      // The footprint/floor and protected supports still bound every saved cut.
      const source = {
        ...view.patch,
        // Hoisting an old mouth must not grow paid fill above its original
        // saved surface. Keep that immutable envelope for positive edits.
        fillHeights: view.patch.fills?.length ? view.patch.heights : undefined,
        heights: view.patch.heights.map(() => Math.max(...view.patch.heights) + 64),
      };
      const column = createColumn(source),
        remaining = solidFor(source);
      let air: Manifold | undefined,
        warped: Manifold | undefined,
        rotated: Manifold | undefined,
        placed: Manifold | undefined;
      try {
        air = column.subtract(remaining);
        if (view.targetHeights) {
          if (view.targetHeights.length !== view.patch.heights.length)
            throw new Error('Invalid geology surface grid.');
          assertFinite(view.targetHeights, 'geology surface');
          warped = air.warp((vertex) => {
            vertex[1] +=
              gridTop(view.patch, view.targetHeights!, vertex[0], vertex[2]) -
              gridTop(view.patch, view.patch.heights, vertex[0], vertex[2]);
          });
        }
        rotated = (warped ?? air).rotate([0, (view.angle * 180) / Math.PI, 0]);
        placed = rotated.translate([
          view.origin.x - patch.origin.x,
          view.origin.y - patch.origin.y,
          view.origin.z - patch.origin.z,
        ]);
        const next = solid.subtract(placed);
        solid.delete();
        solid = next;
      } finally {
        placed?.delete();
        rotated?.delete();
        warped?.delete();
        air?.delete();
        remaining.delete();
        column.delete();
      }
    }
    return positive ? solid : replayPatch(solid, patch);
  } catch (error) {
    solid.delete();
    throw error;
  }
}

function assertSolidStatus(solid: Manifold): void {
  // 3.4's runtime returns an embind enum although its declaration says string.
  const status: unknown = solid.status();
  const code = typeof status === 'string' ? status : (status as { value: number }).value;
  if (code !== 'NoError' && code !== 0) throw new Error(`Terrain volume geometry failed: ${code}.`);
}

function meshFor(solid: Manifold): VolumeMeshData {
  assertSolidStatus(solid);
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

export function buildVolumePatch(
  patch: VolumePatch,
  voids: readonly VolumeVoid[] = []
): VolumeMeshData {
  const solid = solidWithVoids(patch, voids);
  try {
    return meshFor(solid);
  } finally {
    solid.delete();
  }
}

/** Pure preview; a no-op does not append another persisted operation. */
export function previewVolumeCut(
  patch: VolumePatch,
  brush: VolumeBrush,
  voids: readonly VolumeVoid[] = []
): VolumeCutPreview {
  const before = solidWithVoids(patch, voids);
  let after: Manifold | undefined;
  try {
    after = subtractBrush(before, patch, brush);
    const mesh = meshFor(after);
    const removedVolume = Math.max(0, before.volume() - mesh.volume);
    const updatedPatch =
      removedVolume > 1e-6 ? { ...patch, cuts: [...patch.cuts, structuredClone(brush)] } : patch;
    if (updatedPatch !== patch && !voids.length) rememberSolid(updatedPatch, after);
    return { ...mesh, removedVolume, updatedPatch };
  } finally {
    after?.delete();
    before.delete();
  }
}

/** Accounting-only cut: shares the exact solid/cutter with previews, without exporting a render mesh. */
export function previewVolumeCutSummary(
  patch: VolumePatch,
  brush: VolumeBrush,
  voids: readonly VolumeVoid[] = []
) {
  const before = solidWithVoids(patch, voids);
  let after: Manifold | undefined;
  try {
    after = subtractBrush(before, patch, brush);
    const removedVolume = Math.max(0, before.volume() - after.volume());
    const updatedPatch =
      removedVolume > 1e-6 ? { ...patch, cuts: [...patch.cuts, structuredClone(brush)] } : patch;
    if (updatedPatch !== patch && !voids.length) rememberSolid(updatedPatch, after);
    return { removedVolume, updatedPatch };
  } finally {
    after?.delete();
    before.delete();
  }
}

export function validateVolumeCutRegions(
  regions: readonly VolumeCutRegion[],
  partitionOverlaps = false
): void {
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
    for (let j = 0; !partitionOverlaps && j < i; j++) {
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
  // Regolith deposits never introduce mineral; retain provenance caches when
  // only backfill changes. Subsequent cuts/falls still invalidate normally.
  return `${geometryKey({ ...patch, fills: undefined })}|${JSON.stringify(region)}`;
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
  regions: readonly VolumeCutRegion[],
  voids: readonly VolumeVoid[] = [],
  partitionOverlaps = false
): Record<string, number> {
  validateVolumeCutRegions(regions, partitionOverlaps);
  if (regions.length === 0) return {};
  const before = solidWithVoids(patch, voids);
  let cutter: Manifold | undefined;
  let removed: Manifold | undefined;
  let natural: Manifold | undefined;
  try {
    cutter = cutterFor(patch, brush);
    removed = before.intersect(cutter);
    if (patch.fills?.length || voids.some((v) => v.patch.fills?.length)) {
      natural = solidWithVoids(
        { ...patch, fills: undefined },
        voids.map((v) => ({ ...v, patch: { ...v.patch, fills: undefined } }))
      );
      const originalMaterial = removed.intersect(natural);
      removed.delete();
      removed = originalMaterial;
    }
    const amounts: Record<string, number> = {};
    for (const [index, region] of regions.entries()) {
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
        if (partitionOverlaps)
          for (const prior of regions.slice(0, index)) {
            const mask = materialFor(patch, prior);
            try {
              const rest: Manifold = ore!.subtract(mask);
              ore!.delete();
              ore = rest;
            } finally {
              mask.delete();
            }
          }
        amounts[region.id] = Math.max(0, ore!.volume());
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
    natural?.delete();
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
  columns: readonly VolumeProtectedColumn[],
  voids: readonly VolumeVoid[] = []
): number[] {
  if (!columns.length) return [];
  const before = solidWithVoids(patch, voids);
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
function detachedCandidates(patch: VolumePatch, voids: readonly VolumeVoid[] = []): boolean {
  const solid = solidWithVoids(patch, voids);
  const parts = solid.decompose();
  try {
    return parts.filter((p) => p.volume() > 1e-6).length > 1;
  } finally {
    for (const p of parts) p.delete();
    solid.delete();
  }
}

export function hasDetachedCandidates(
  patch: VolumePatch,
  voids: readonly VolumeVoid[] = []
): boolean {
  return terrainWork('topology', () => detachedCandidates(patch, voids));
}

/** Settle disconnected solids across a complete connected sector group. Outer
 * faces remain attached to unedited terrain. Internal sector faces are NOT support.
 * The whole transaction refuses capacity/geometry failures before publishing credit.
 */
function settlePatches(
  patches: readonly VolumePatch[],
  id: string,
  voidsFor: (patch: VolumePatch) => readonly VolumeVoid[] = () => [],
  allowFall = true
): VolumePatch[] {
  if (!patches.length) return [];
  if (patches.length > 128) throw new Error('Support workface exceeds 128 sectors.');
  // Seed selection / JSON key order must not change the union coordinate basis.
  const ordered = [...patches].sort(
    (a, b) =>
      a.origin.x - b.origin.x ||
      a.origin.z - b.origin.z ||
      a.origin.y - b.origin.y ||
      a.key.localeCompare(b.key)
  );
  const origin = ordered[0].origin,
    { Manifold: Solid } = runtime();
  const sources: Manifold[] = [],
    parts: Manifold[] = [];
  let combined: Manifold | undefined, ground: Manifold | undefined;
  const events: VolumeSettlement[] = [];
  try {
    for (const p of ordered) {
      const source = solidWithVoids(p, voidsFor(p));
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
      const drop = terrainWork('landing', () =>
        terrainDropDistance(meshFor(part), meshFor(ground!))
      );
      if (!Number.isFinite(drop)) throw new Error('Detached rock has no loaded landing surface.');
      // Contact at rest is support, even if two solids share only an edge.
      if (drop <= 0.002) {
        const next: Manifold = ground!.add(part);
        ground!.delete();
        ground = next;
        continue;
      }
      if (!allowFall) throw new Error('Ground support blocks this cut · aim elsewhere.');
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
        const next: Manifold = ground!.add(fallen);
        ground!.delete();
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
    for (const p of next) {
      after += terrainWork('conservation', () => {
        const solid = solidWithVoids(p, voidsFor(p));
        try {
          return solid.volume();
        } finally {
          solid.delete();
        }
      });
    }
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

export function settleVolumePatches(
  patches: readonly VolumePatch[],
  id: string,
  voidsFor: (patch: VolumePatch) => readonly VolumeVoid[] = () => [],
  allowFall = true
): VolumePatch[] {
  return terrainWork('settlement', () => settlePatches(patches, id, voidsFor, allowFall));
}
