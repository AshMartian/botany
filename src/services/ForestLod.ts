import { Color3, Mesh, PBRMaterial, VertexData, type Scene } from '@babylonjs/core';
import type { Biosphere } from '@/models/biology/Biosphere';
import { kindOf } from '@/models/biology/FlowerGenes';
import {
  chunkKey,
  chunkSize,
  cover,
  health,
  layers,
  lifespan,
  maturity,
  population,
  readChunk,
  spacing,
  standCenter,
  standSeed,
} from '@/models/biology/ForestGrid';
import type { WildPlant } from '@/models/biology/Wilderness';
import type { Point2 } from '@/models/machines/Spatial';
import type { QualityLevel } from '@/models/performance/QualityProfiles';

// Distance limits apply to whole stands, before sampling terrain or expanding
// any individuals. Atlas and terrain colour are independent of this budget.
const ranges = { low: [14, 84], balanced: [27, 152], high: [40, 245] };
type Ground = (x: number, z: number) => number | undefined;
interface TreeGroup extends Point2 {
  y: number;
  angle: number;
  density: number;
  tint: number;
}
export function visitForest(
  b: Biosphere,
  origin: Point2,
  eye: Point2 & { y: number },
  quality: QualityLevel,
  ground: Ground,
  show: (p: WildPlant) => void
) {
  const groups: TreeGroup[] = [];
  if (!b.forest || !b.botany) return groups;
  const [near, far] = ranges[quality];
  const x = eye.x + origin.x,
    z = eye.z + origin.z;
  const radius = far + 12;
  for (let i = Math.floor((x - radius) / chunkSize); i <= Math.floor((x + radius) / chunkSize); i++)
    for (
      let j = Math.floor((z - radius) / chunkSize);
      j <= Math.floor((z + radius) / chunkSize);
      j++
    ) {
      const data = b.forest.chunks[chunkKey(i, j)];
      if (!data) continue;
      const base = { x: i * chunkSize, z: j * chunkSize };
      for (const s of readChunk(data)) {
        const center = standCenter(base, s.index);
        const planar = (center.x - x) ** 2 + (center.z - z) ** 2;
        if (planar > radius * radius) continue;
        const cx = center.x - origin.x,
          cz = center.z - origin.z;
        const y = ground(cx, cz);
        if (y === undefined) continue;
        const d2 = planar + (y - eye.y) ** 2;
        if (d2 > radius * radius) continue;
        const seed = standSeed(center);
        // Stagger changes of detail across adjacent stands.
        if (d2 > (near + ((seed >>> 8) % 8)) ** 2) {
          const c = s.plant;
          if (!c) continue;
          const g = b.botany.species[c.key].genes;
          if (kindOf(g) !== 'tree') continue;
          const density = (cover(s, c, g) / 16) * Math.min(1, (radius - Math.sqrt(d2)) / 22);
          if (density > 0.02)
            groups.push({ x: cx, z: cz, y, angle: (seed % 153) * 0.041, density, tint: g.hue });
          continue;
        }
        for (const layer of layers) {
          const c = s[layer];
          if (!c) continue;
          const genes = b.botany.species[c.key].genes;
          const n = population(s, c, genes);
          // An odd stride permutes all sixteen root sites without a shuffle
          // array. Existing trees keep the same anchor as new ones appear.
          let rank = 0;
          for (let k = 0; k < 16 && rank < n; k++) {
            const slot = (seed + k * ((seed >>> 4) | 1)) & 15;
            if (s.blocked & (1 << slot)) continue;
            const sx = center.x - 6 + (slot % 4) * 4,
              sz = center.z - 6 + Math.floor(slot / 4) * 4;
            const h = standSeed({ x: sx, z: sz });
            const angle = (h % 628) * 0.01;
            const r = layer === 'mat' ? 1.06 : -0.52;
            const age = (c.age - rank * spacing(genes)) % lifespan(genes);
            const adult = maturity(genes);
            const life = health(c);
            show({
              genes,
              x: sx + r * Math.cos(angle),
              z: sz + r * Math.sin(angle),
              age,
              drift: 0,
              growth: Math.min(1, age / adult),
              health: life,
              wither: life ? 0 : 18 - c.life,
              fruit: Math.max(0, Math.min(1, (age - adult) / 60)),
            });
            rank++;
          }
        }
      }
    }
  return groups;
}

// A single instanced grove mesh for the entire horizon. It has no branches,
// skeletons, fruit, individual plant transforms, picking or shadow casters.
function canopyMesh(scene: Scene) {
  const positions: number[] = [],
    indices: number[] = [],
    colors: number[] = [],
    normals: number[] = [];
  function rings(
    x: number,
    z: number,
    profile: number[][],
    sides: number,
    color: Color3,
    phase: number
  ) {
    const start = positions.length / 3;
    for (const [j, [height, radius, light]] of profile.entries()) {
      for (let k = 0; k < sides; k++) {
        const a = (k * 2 * Math.PI) / sides + phase;
        const u = 1 + 0.17 * Math.sin(phase * 105 + j * 7 + k * 15);
        positions.push(
          x + Math.sin(a) * radius * u,
          height + radius * 0.09 * Math.sin(a * 3),
          z + Math.cos(a) * radius * u
        );
        colors.push(color.r * light * u, color.g * light * u, color.b * light * u, 1);
        if (!j) continue;
        const q = start + j * sides + k,
          t = start + j * sides + ((k + 1) % sides);
        indices.push(q - sides, q, t, t, t - sides, q - sides);
      }
    }
  }
  for (let i = 0; i < 14; i++) {
    const a = i * 2.39996,
      d = Math.sqrt(i) * 2.03,
      x = Math.sin(a) * d,
      z = Math.cos(a) * d;
    const h = 5.3 + 0.86 * Math.sin(i * 19.8) + 0.48 * Math.cos(i * 2);
    rings(
      x,
      z,
      [
        [-2, 0.25, 0.68],
        [h - 1, 0.12, 0.95],
      ],
      3,
      new Color3(0.19, 0.089, 0.047),
      a
    );
    const tint = new Color3(
      0.077 + 0.025 * Math.sin(a * 3),
      0.266 + 0.061 * Math.sin(a),
      0.072 + 0.04 * Math.cos(a * 2)
    );
    // Overlapping boughs keep holes in the silhouette at distance.
    for (let limb = 0; limb < 5; limb++) {
      const t = limb * 2.4 + a,
        span = limb === 4 ? 0.12 : 0.7;
      const up = h - 2.45 + 0.56 * limb;
      const r = 1.12 - 0.055 * limb;
      rings(
        x + span * Math.cos(t),
        z + span * Math.sin(t),
        [
          [up - 0.91, 0.06, 0.28],
          [up, r, 0.6 + 0.1 * limb],
          [up + 0.51, 0.6 * r, 1.02 + 0.09 * limb],
          [up + 0.79, 0.01, 1.33],
        ],
        4,
        tint,
        t
      );
    }
  }
  VertexData.ComputeNormals(positions, indices, normals);
  const mesh = new Mesh('wild-canopy', scene);
  const vd = new VertexData();
  Object.assign(vd, { positions, indices, normals, colors });
  vd.applyToMesh(mesh);
  const mat = new PBRMaterial('wild-canopy', scene);
  mat.backFaceCulling = false;
  mat.twoSidedLighting = true;
  mat.roughness = 0.94;
  mat.specularIntensity = 0.15;
  mesh.material = mat;
  mesh.onDisposeObservable.addOnce(() => mat.dispose());
  mesh.isPickable = false;
  mesh.receiveShadows = true;
  mesh.metadata = { decorative: true };
  return mesh;
}
export function canopyView(scene: Scene) {
  let mesh: Mesh | undefined;
  let previous = '';
  return (groups: TreeGroup[]) => {
    if (!groups.length) {
      mesh?.dispose();
      mesh = undefined;
      previous = '';
      return;
    }
    const signature = groups.map((g) => [g.x, g.y, g.z, g.density, g.tint].join(',')).join('|');
    if (signature === previous) return;
    previous = signature;
    mesh ??= canopyMesh(scene);
    const matrices = new Float32Array(groups.length * 16),
      colors = new Float32Array(groups.length * 4);
    groups.forEach((g, i) => {
      const h = Math.sqrt(g.density),
        r = Math.sqrt(h),
        c = Math.cos(g.angle) * r,
        s = Math.sin(g.angle) * r;
      matrices.set([c, 0, -s, 0, 0, h, 0, 0, s, 0, c, 0, g.x, g.y, g.z, 1], i * 16);
      const hue = (g.tint * Math.PI) / 180;
      colors.set(
        [
          1.05 + 0.42 * Math.cos(hue),
          0.87 + 0.17 * Math.cos(hue - 2.1),
          1.19 + 0.63 * Math.cos(hue + 2.1),
          1,
        ],
        4 * i
      );
    });
    mesh.thinInstanceSetBuffer('matrix', matrices, 16);
    mesh.thinInstanceSetBuffer('color', colors, 4);
  };
}
