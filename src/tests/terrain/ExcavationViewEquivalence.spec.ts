import { expect, it } from 'vitest';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import {
  prepareView,
  prepareMask,
  viewSectorAffected,
  type ViewJob,
} from '@/models/terrain/ExcavationView';
import {
  surfaceOcclusion,
  excavationRimSupport,
  buildRimGeometry,
} from '@/models/terrain/ExcavationDetail';
import { stitchExcavationNormals } from '@/models/terrain/ExcavationNormals';
import { buildTerrainMeshBuffers } from '@/models/terrain/HeightmapParser';

// Render-buffer fixture, deliberately independent of CSG mass/credit authority.
function fixture() {
  const positions = new Float32Array(25 * 3),
    depths = new Float32Array(25),
    indices: number[] = [];
  for (let z = 0; z < 5; z++)
    for (let x = 0; x < 5; x++) {
      const v = z * 5 + x,
        depth = x === 2 && z === 2 ? 1.25 : 0;
      positions.set([x, 8 - depth, z], v * 3);
      depths[v] = depth;
      if (x < 4 && z < 4) indices.push(v, v + 1, v + 6, v, v + 6, v + 5);
    }
  const native = new Float32Array(17 * 17 * 3),
    nativeNormals = new Float32Array(native.length);
  for (let z = 0; z < 17; z++)
    for (let x = 0; x < 17; x++) {
      native.set([x, 0, z], (z * 17 + x) * 3);
      nativeNormals[(z * 17 + x) * 3 + 1] = 1;
    }
  const job: ViewJob = {
    kind: 'view',
    masks: [],
    grids: [
      {
        origin: { x: 40, y: 0, z: 30 },
        size: 16,
        resolution: 17,
        positions: native,
        normals: nativeNormals,
      },
    ],
    sectors: [
      {
        patch: {
          key: 'pit',
          chunkX: 0,
          chunkZ: 0,
          resolution: 17,
          gridX: 6,
          gridZ: 6,
          origin: { x: 46, y: -8, z: 36 },
          width: 4,
          depth: 4,
          nx: 5,
          nz: 5,
          heights: Array(25).fill(0),
          cuts: [],
        },
        origin: { x: 46, y: -8, z: 36 },
        grid: 0,
        voids: [],
        sealed: false,
      },
    ],
  };
  const geometry = { positions, indices: Uint32Array.from(indices), volume: 16 };
  return { job, geometry, depths };
}
it('preserves exact native texture coordinates, visible indices, AO and nonempty supported rim buffers', () => {
  const { job, geometry, depths } = fixture();
  const normals = new Float32Array(geometry.positions.length);
  VertexData.ComputeNormals(geometry.positions, geometry.indices, normals);
  for (let i = 0; i < depths.length; i++) if (!depths[i]) normals.set([0, 1, 0], i * 3);
  const surface = {
    ...geometry,
    normals,
    depths,
    origin: job.sectors[0].origin,
    seedOrigin: { x: 46, z: 36 },
    width: 4,
    depth: 4,
  };
  stitchExcavationNormals([surface]);
  const sample = (x: number, z: number) => (x >= 40 && x < 56 && z >= 30 && z < 46 ? 0 : undefined);
  const expectedAo = surfaceOcclusion([surface], sample)[0];
  const rim = buildRimGeometry(surface, excavationRimSupport([surface], sample));
  expect(rim.segments).toBeGreaterThan(0);
  const before = JSON.stringify(job);
  const actual = prepareView(structuredClone(job), () => structuredClone(geometry)).parts.pit;
  expect(JSON.stringify(job)).toBe(before);
  expect(Object.prototype.toString.call(actual.geometry?.positions)).toBe('[object Float32Array]');
  expect(Array.from(actual.geometry!.positions)).toEqual(Array.from(geometry.positions));
  expect(actual.geometry?.indices).toEqual(geometry.indices);
  expect(actual.geometry?.depths).toEqual(depths);
  expect(actual.normals).toEqual(normals);
  expect(actual.detail.ao).toEqual(expectedAo);
  expect(actual.detail.rim?.positions).toEqual(Float32Array.from(rim.positions));
  expect(actual.detail.rim?.indices).toEqual(Uint32Array.from(rim.indices));
  expect(actual.detail.rim?.occlusion).toEqual(Float32Array.from(rim.occlusion));
  const offset = [6, -8, 6];
  expect(Object.prototype.toString.call(actual.geometry?.native)).toBe('[object Float32Array]');
  expect(Array.from(actual.geometry!.native)).toEqual(
    Array.from(Float32Array.from(geometry.positions, (v, i) => v + offset[i % 3]))
  );
  expect(actual.geometry?.uvs).toEqual(
    Float32Array.from(
      Array.from({ length: 25 }, (_, i) => [
        geometry.positions[i * 3] / 4,
        geometry.positions[i * 3 + 2] / 4,
      ]).flat()
    )
  );
});
it('keeps lighting and spoil invariant after fractional chart-origin rebase and reuses unchanged geometry', () => {
  const { job, geometry } = fixture();
  const baseline = prepareView(structuredClone(job), () => structuredClone(geometry)).parts.pit;
  const moved = structuredClone(job),
    dx = 1000.25,
    dz = -500.5;
  for (const g of moved.grids) {
    g.origin.x -= dx;
    g.origin.z -= dz;
  }
  for (const s of moved.sectors) {
    s.origin.x -= dx;
    s.origin.z -= dz;
  }
  const rebased = prepareView(moved, () => structuredClone(geometry)).parts.pit;
  expect(rebased).toEqual(baseline);
  const reused = structuredClone(job);
  reused.sectors[0].existing = {
    positions: baseline.geometry!.positions,
    indices: baseline.geometry!.indices,
    depths: baseline.geometry!.depths,
    normals: baseline.normals,
  };
  const cached = prepareView(structuredClone(reused), () => {
    throw new Error('Unchanged cavity rebuilt');
  }).parts.pit;
  expect(cached.geometry).toBeUndefined();
  expect(Array.from(cached.normals)).toEqual(Array.from(baseline.normals));
  expect(cached.detail).toEqual(baseline.detail);
});
it('returns typed native masks with exact source face identities and order-independent overlapping footprints', () => {
  const { indices } = buildTerrainMeshBuffers({
    heightmapData: new Float32Array(17 * 17),
    chunkX: 0,
    chunkY: 0,
    chunkSize: 16,
    resolution: 17,
    heightScale: 1,
  });
  const original = Uint32Array.from(indices),
    before = original.slice();
  const patches = [
    { gridX: 0, gridZ: 0, nx: 6, nz: 5, resolution: 17, sealed: false },
    { gridX: 4, gridZ: 3, nx: 6, nz: 6, resolution: 17, sealed: false },
    { gridX: 10, gridZ: 10, nx: 4, nz: 4, resolution: 17, sealed: true },
  ];
  const result = prepareMask({ id: 17, original, patches });
  expect(result.indices).toBeInstanceOf(Uint32Array);
  expect(result.faceMap).toBeInstanceOf(Int32Array);
  expect(prepareMask({ id: 17, original, patches: [...patches].reverse() })).toEqual(result);
  expect(original).toEqual(before);
  let kept = 0;
  for (let face = 0; face < original.length / 3; face++) {
    const mapped = result.faceMap[face];
    if (mapped >= 0) {
      expect(mapped).toBe(kept++);
      expect(result.indices.slice(mapped * 3, mapped * 3 + 3)).toEqual(
        original.slice(face * 3, face * 3 + 3)
      );
    }
  }
  expect(kept * 3).toBe(result.indices.length);
  expect(kept).toBeLessThan(original.length / 3);
});

it('reuses distant sectors while matching full workface lighting and normals at the affected joins', () => {
  const { job, geometry } = fixture();
  const far = structuredClone(job.sectors[0]);
  far.patch.key = 'far';
  far.patch.origin.x += 24;
  far.origin.x += 24;
  job.sectors.push(far);
  const initial = prepareView(structuredClone(job), () => structuredClone(geometry));
  const changed = structuredClone(job);
  const old = initial.parts.far;
  changed.sectors[1].existing = { ...old.geometry!, normals: old.normals };
  changed.sectors[1].refresh = false;
  const before = JSON.stringify(changed);
  const partial = prepareView(structuredClone(changed), () => structuredClone(geometry));
  changed.sectors[1].refresh = true;
  const full = prepareView(structuredClone(changed), () => structuredClone(geometry));
  expect(partial.parts.far).toBeUndefined();
  expect(partial.parts.pit).toEqual(full.parts.pit);
  expect(
    JSON.stringify({
      ...changed,
      sectors: [changed.sectors[0], { ...changed.sectors[1], refresh: false }],
    })
  ).toBe(before);
  // A stale "unchanged" hint cannot suppress newly loaded geometry.
  changed.sectors[1].existing = undefined;
  changed.sectors[1].refresh = false;
  expect(prepareView(changed, () => structuredClone(geometry)).parts.far.geometry).toBeDefined();
});

it('invalidates the complete detail halo, including removals, corner joins and fractional origins', () => {
  const box = { origin: { x: -12.25, y: -30, z: 5.5 }, width: 8, depth: 8 };
  expect(viewSectorAffected({ ...box, origin: { ...box.origin, x: 0.75, z: 18.5 } }, [box])).toBe(
    true
  );
  expect(viewSectorAffected({ ...box, origin: { ...box.origin, x: 0.7501 } }, [box])).toBe(false);
  expect(viewSectorAffected(box, [])).toBe(false);
  // Removed neighbors use their old footprint, not a missing replacement mesh.
  expect(viewSectorAffected(box, [{ ...box, origin: { ...box.origin, x: -25.25 } }])).toBe(true);
});
