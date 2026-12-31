import type { RoomOwner } from './saves';
import { canopyView, visitForest } from './ForestLod';
import type { Biosphere } from '@/models/biology/Biosphere';
import { chunkOrigin, standSize, stride, localCover, standAt } from '@/models/biology/ForestGrid';
import { Matrix, Mesh, Quaternion, TransformNode, Vector3, type Scene } from '@babylonjs/core';
import { kindOf } from '@/models/biology/FlowerGenes';
import { fruitStage } from '@/models/biology/PlantCondition';
import { witherSeconds } from '@/models/biology/PlantClimate';
import { buildSpecimen } from '@/models/biology/Specimen';
import { matSoilCap, cellSize, type WildPlant, type Wilderness } from '@/models/biology/Wilderness';
import type { Point2 } from '@/models/machines/Spatial';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import { getSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import type TerrainChunk from '@/models/terrain/TerrainChunk';

// Sample one ring outside the tile. Adjacent tiles interpolate the same
// coarse field across seams. Only the render texture receives this layer.
const maps = new WeakMap<TerrainChunk, Uint8Array>();
export function paintRegions(chunks: Iterable<TerrainChunk>, bio: Biosphere | undefined) {
  for (const chunk of chunks) {
    const old = maps.get(chunk);
    if (!bio?.forest && !old) continue;
    const mesh = chunk.getMesh();
    if (!mesh?.isVisible || mesh.isDisposed()) continue;
    const base = chunkOrigin(chunk.key);
    const field = new Uint8Array((stride + 2) ** 2);
    for (let z = -1; z <= stride; z++)
      for (let x = -1; x <= stride; x++) {
        const p = { x: base.x + (x + 0.5) * standSize, z: base.z + (z + 0.5) * standSize };
        const s = standAt(bio?.forest, p);
        if (!s) continue;
        const shade = Math.min(1, localCover(bio, p) * (1 + s.soil));
        field[(z + 1) * (stride + 2) + x + 1] = Math.round(shade * 15) * 17;
      }
    if (old ? old.every((v, i) => v === field[i]) : !field.some(Boolean)) continue;
    chunk.setForestCover(field);
    maps.set(chunk, field);
  }
}
const painted = new WeakMap<TerrainChunk, Map<string, number>>();

// Reconcile the actual streamed tiles, including neighbours across a seam.
// Terrain keeps humus after the plants disappear. Minimum blending also
// keeps the result independent of streaming order and session length.
export function paintWild(
  chunks: Iterable<TerrainChunk>,
  wild: Wilderness | undefined,
  origin: Point2,
  room?: RoomOwner
) {
  if (!wild) return;
  const samples = Object.entries(wild);
  const r = cellSize * 1.75;
  for (const chunk of chunks) {
    const mesh = chunk.getMesh();
    if (!mesh?.isVisible || mesh.isDisposed()) continue;
    const { minimumWorld: min, maximumWorld: max } = mesh.getBoundingInfo().boundingBox;
    let stages = painted.get(chunk);
    for (const [id, c] of samples) {
      const x = c.x - origin.x,
        z = c.z - origin.z;
      if (x + r < min.x || x - r > max.x || z + r < min.z || z - r > max.z) continue;
      const stage = Math.min(8, Math.floor((c.quality * 8) / matSoilCap));
      if (stage <= (stages?.get(id) ?? 0)) continue;
      chunk.paintSplatAtLocal(
        x - mesh.position.x,
        z - mesh.position.z,
        r,
        'moss',
        stage / 8,
        'minimum',
        ...(room ? ([room] as const) : [])
      );
      if (!stages) painted.set(chunk, (stages = new Map()));
      stages.set(id, stage);
    }
  }
}

interface Sample {
  p: WildPlant;
  x: number;
  y: number;
  z: number;
}
interface Batch {
  node: TransformNode;
  mesh: Mesh;
  signature: string;
}
function update(batch: Batch, samples: Sample[], near: boolean) {
  const signature = samples
    .map(({ x, y, z, p }) => [x, y, z, near ? 1 : p.growth, p.health, p.wither].join(','))
    .join('|');
  if (signature === batch.signature) return;
  batch.signature = signature;
  const matrices = new Float32Array(samples.length * 16);
  const colors = new Float32Array(samples.length * 4);
  samples.forEach(({ x, y, z, p }, i) => {
    const yaw = p.x * 2.71 + p.z * 4.23;
    const moss = p.genes.pioneer === 'moss';
    const tree = kindOf(p.genes) === 'tree';
    const wilt = (p.wither ?? 0) / witherSeconds;
    const stress = 1 - (p.health ?? 1);
    const dim = 1 - 0.62 * wilt;
    const size = (0.96 + 0.14 * Math.sin(yaw * 1.6)) * (near ? 1 : 0.09 + 0.91 * p.growth);
    const span = size * (moss ? 2.85 : tree ? 1.35 : 1);
    const height = size * (moss ? 1.65 : tree ? 1.55 : 1) * (1 - 0.88 * wilt * wilt);
    Matrix.Compose(
      new Vector3(span, height, span),
      Quaternion.RotationYawPitchRoll(yaw, 0, 0),
      new Vector3(x, y - 0.008, z)
    ).copyToArray(matrices, i * 16);
    colors.set(
      [(1 + 0.31 * stress) * dim, (1 - 0.74 * stress) * dim, (1 - 0.89 * stress) * dim, 1],
      i * 4
    );
  });
  batch.mesh.thinInstanceSetBuffer('matrix', matrices, 16);
  batch.mesh.thinInstanceSetBuffer('color', colors, 4);
}

// One mesh per visible strain in the distance. Only nearby specimens
// rebuild their branching geometry and fruit as they mature.
export function wildView(scene: Scene, ground: (x: number, z: number) => number | undefined) {
  const batches = new Map<string, Batch>();
  const canopies = canopyView(scene);
  const root = new TransformNode('wild-growth', scene);
  let elapsed = 1;
  return (bio: Biosphere | undefined, origin: Point2, dt: number) => {
    const wild = bio?.wild;
    elapsed += dt;
    if (elapsed < 0.25) return;
    elapsed = 0;
    const eye = scene.activeCamera?.globalPosition;
    const low = getSurfaceQuality(scene) === 'low';
    const groups = new Map<string, Sample[]>();
    const collect = (p: WildPlant) => {
      if (!eye || !p.growth) return;
      const x = p.x - origin.x,
        z = p.z - origin.z;
      const distance = (eye.x - x) ** 2 + (eye.z - z) ** 2;
      const limit = kindOf(p.genes) === 'tree' ? (low ? 38 : 120) : low ? 18 : 72;
      if (distance > limit ** 2) return;
      const y = ground(x, z);
      if (y === undefined) return;
      const d2 = distance + (eye.y - y) ** 2;
      if (d2 > limit ** 2) return;
      const near = !low && d2 < 9 ** 2;
      const key = near
        ? [p.genes.key, Math.ceil(p.growth * 12), fruitStage(p)].join(':')
        : p.genes.key;
      let group = groups.get(key);
      if (!group) groups.set(key, (group = []));
      group.push({ p, x, y, z });
    };

    // Legacy individual saves are visible until their first simulation tick.
    if (eye && wild)
      for (const c of Object.values(wild)) {
        if (c.mat) collect(c.mat);
        if (c.plant) collect(c.plant);
      }
    canopies(
      eye && bio ? visitForest(bio, origin, eye, getSurfaceQuality(scene), ground, collect) : []
    );
    for (const [key, batch] of batches)
      if (!groups.has(key)) {
        batch.node.dispose();
        batches.delete(key);
      }
    for (const [key, samples] of groups) {
      const p = samples[0].p;
      const near = key !== p.genes.key;
      let batch = batches.get(key);
      if (!batch) {
        const node = buildSpecimen(
          root,
          p.genes,
          near ? Math.ceil(p.growth * 12) / 12 : 1,
          !near,
          undefined,
          undefined,
          near ? fruitStage(p) : 0,
          true
        );
        const mesh = node.getChildMeshes()[0];
        if (!(mesh instanceof Mesh)) {
          node.dispose();
          continue;
        }
        if (near || kindOf(p.genes) === 'tree') registerObjectShadow(mesh);
        batch = { node, mesh, signature: '' };
        batches.set(key, batch);
      }
      update(batch, samples, near);
    }
  };
}
