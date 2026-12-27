import { forestFloor } from './ForestFloor';
import { TransformNode, Vector3, type PBRMaterial, VertexData } from '@babylonjs/core';
import type { PlacedBuildingData as Site } from '@/stores/buildingStore';
import { BuildRegistry } from '../building/BuildRegistry';
import { foundationRadius, rotationYaw } from '../building/FoundationFootprint';
import { planRadius } from '../building/FloorPlan';
import { intersectsRun, linePoints, type LineDraft } from '../building/SitePlan';
import { DOME, type Biosphere } from './Biosphere';
import { ramp } from './DomeProfile';
import { Membrane } from './Membrane';
import { Layer } from './OrganicLayer';

export const graftReach = 34;
const shoulder = 9;
const start = 6.2;
const crossSection = 40;
const rows = 24;

function offset(z: number, d: number, rise: number) {
  return (Math.max(0, z - shoulder) * rise) / (d - 2 * shoulder);
}

// Check the very same strip in both directions. An intervening building,
// belt, ridge or the main airlock takes precedence over a spontaneous join.
export function graftRoute(a: Site, b: Site, sites: readonly Site[], lines: readonly LineDraft[]) {
  const p = a.position,
    q = b.position;
  const dx = q.x - p.x,
    dz = q.z - p.z,
    rise = q.y - p.y;
  const d = Math.hypot(dx, dz);
  if (d < 24 || d > graftReach || Math.abs(rise) > (d - 2 * shoulder) * 0.07) return;
  const yaw = Math.atan2(dx, dz);
  const angle = yaw - rotationYaw(a.rotation);
  if (Math.cos(angle) > 0.85 || Math.cos(yaw - rotationYaw(b.rotation)) < -0.85) return;
  const sin = dx / d,
    cos = dz / d;
  for (const s of sites) {
    if (s.id === a.id || s.id === b.id) continue;
    const x = s.position.x - p.x,
      z = s.position.z - p.z;
    const along = x * sin + z * cos;
    if (along < 0 || along > d) continue;
    const r = s.floorPlan
      ? planRadius(s.floorPlan)
      : s.foundationFootprint
        ? foundationRadius(s.foundationFootprint)
        : (BuildRegistry.getById(s.blueprintId)?.footprintRadius ?? 2);
    if (Math.abs(x * cos - z * sin) < 2 + r) return;
  }
  const runs = lines.flatMap((line) => {
    if (line.kind !== 'belt') return [];
    const from = sites.find((s) => s.id === line.from),
      to = sites.find((s) => s.id === line.to);
    return from && to ? [linePoints(line, from.position, to.position)] : [];
  });
  const samples = Math.ceil(d - 2 * start);
  for (let i = 0; i <= samples; i++) {
    const z = start + ((d - 2 * start) * i) / samples;
    const x = p.x + sin * z,
      w = p.z + cos * z;
    if (runs.some((path) => intersectsRun(path, 'belt', { x, z: w }, 2.1))) return;
    if (z < 11 || z > d - 11) continue;
    const floor = p.y + offset(z, d, rise);
    for (const side of [-1.55, 0, 1.55]) {
      const y = window.terrainManager?.sampleHeightAtEngine(x + side * cos, w - side * sin)?.y;
      if (y === undefined || y > floor + 0.12 || y < floor - 1.2) return;
    }
  }
  return { angle, d, rise, reverse: a.id > b.id };
}

type Route = NonNullable<ReturnType<typeof graftRoute>>;

// Grow a blind lobe from either side. Its nose rounds off while extending,
// opening only when the two tips touch. At the seam both rings use a common
// cross section, grade and UV coordinates, even between rotated anchors.
function halfGraft(root: TransformNode, other: string, route: Route) {
  const { angle, d, rise, reverse } = route;
  const node = new TransformNode(root.name + '_graft_' + other, root.getScene());
  node.parent = root;
  node.rotation.y = angle;
  const length = d / 2 - start;
  const film = new Layer(),
    bed = new Layer();
  for (let k = 0; k <= rows; k++) {
    const t = k / rows;
    const flare = (1 - t) ** 3;
    const z = start + length * t;
    const radius = 1.55 + 0.45 * flare;
    const height = 3.14 + 1.22 * flare;
    for (let i = 0; i <= crossSection; i++) {
      const a = (Math.PI * i) / crossSection;
      const u = reverse ? 1 - i / crossSection : i / crossSection;
      film.point(
        new Vector3(radius * Math.cos(a), height * Math.sin(a) ** 0.8, z),
        '#e7dec5',
        1,
        u * 0.62 + ((reverse ? -1 : 1) * (t - 1) * length) / 16,
        0.04 + 0.59 * Math.sin(a)
      );
    }
    if (k) film.stitch(film.count - 2 * (crossSection + 1), crossSection + 1, false);
    bed.point(new Vector3(radius, -1.23, z), '#654635');
    for (let i = 0; i <= 12; i++) {
      const x = radius * (1 - i / 6);
      const grain = 0.94 + 0.06 * Math.cos(4 * x + 3 * Math.sin(z));
      bed.point(new Vector3(x, 0.115, z), i === 0 || i === 12 ? '#684635' : '#716143', grain);
    }
    bed.point(new Vector3(-radius, -1.23, z), '#654635');
    if (k) bed.stitch(bed.count - 30, 15, false);
  }
  // Buttresses run down the walls and divide into grounded filaments.
  // Share their vertex batch and growth transform with the walking surface.
  for (const side of [-1, 1]) {
    for (let k = 0; k < 9; k++) {
      const t = 0.32 + 0.073 * k;
      const r = 1.55 + 0.45 * (1 - t) ** 3;
      const z = start + t * length;
      const h = 0.52 + 0.31 * Math.sin(3.9 * k + side);
      const path = [
        new Vector3(side * (r - 0.045), h, z),
        new Vector3(side * (r + 0.05), 0.23, z + 0.08),
        new Vector3(side * (r + 0.12), 0.05, z + 0.17),
        new Vector3(side * (r + 0.22), -0.08, z + 0.25),
      ];
      bed.vein(path, [0.015, 0.078, 0.047, 0.014], '#cbaf80');
      bed.vein(
        [
          path[1],
          new Vector3(side * (r + 0.08), 0.08, z - 0.16),
          new Vector3(side * (r + 0.21), -0.08, z - 0.33),
        ],
        [0.047, 0.032, 0.009],
        '#b49a74'
      );
      bed.vein(
        [
          new Vector3(side * r, 0.17, z),
          new Vector3(side * (r - 0.22), 0.126, z + 0.09),
          new Vector3(side * (r - 0.54), 0.115, z - 0.18),
        ],
        [0.048, 0.029, 0.003],
        '#b29871'
      );
    }
  }
  const skin = film.finish(node, node.name, 'film');
  const lining = bed.finish(node, node.name, 'tissue');
  forestFloor(lining);
  const veins = new Membrane(skin.material as PBRMaterial);
  const layers = [skin, lining].map((mesh, i) => {
    mesh.receiveShadows = true;
    const material = mesh.material;
    mesh.onDisposeObservable.addOnce(() => material?.dispose(false, false));
    const original = i ? bed.positions : film.positions;

    const points = new Float32Array(original.length),
      normals = new Float32Array(original.length);
    mesh.setVerticesData('position', points, true);
    mesh.setVerticesData('normal', normals, true);
    const indices = i ? bed.indices : film.indices;
    return (progress: number) => {
      // Keep the lobe tips closed until the two noses meet. Then widen
      // the shared neck in place before opening either parent's wall.
      const reach = Math.min(1, progress / 0.88);
      const closed = 1 - ramp(0.88, 1, progress);
      for (let j = 0; j < original.length; j += 3) {
        const t = (original[j + 2] - start) / length;
        const z = start + t * length * reach;
        const tip = Math.max(0, (t - 0.64) / 0.36);
        const size = (0.3 + 0.7 * progress) * Math.sqrt(Math.max(0, 1 - closed * tip * tip));
        points[j] = original[j] * size;
        points[j + 1] = original[j + 1] * size + offset(z, d, rise);
        points[j + 2] = z;
      }
      VertexData.ComputeNormals(points, indices, normals);
      mesh.updateVerticesData('position', points, true);
      mesh.updateVerticesData('normal', normals);
      mesh.checkCollisions = mesh.isPickable = progress === 1;
    };
  });
  let last = -1;
  return {
    node,
    route,
    grow(progress: number) {
      if (progress === last) return;
      veins.growth = 0.3 + 0.7 * progress;
      for (const layer of layers) layer(progress);
      last = progress;
    },
  };
}

export function grafts(root: TransformNode, site: Site) {
  const live = new Map<string, ReturnType<typeof halfGraft>>();
  return (sites: readonly Site[], bio: Biosphere | undefined, lines: readonly LineDraft[]) => {
    const openings: number[] = [];
    const active = new Set<string>();
    const current = bio?.beds[site.id];
    if (current && current.health !== 0 && current.growth > 0.72)
      for (const b of sites) {
        if (b.blueprintId !== DOME || b.id === site.id) continue;
        const bed = bio?.beds[b.id];
        if (!bed || bed.health === 0 || bed.growth <= 0.72) continue;
        const route = graftRoute(site, b, sites, lines);
        if (!route || !root.getScene().getTransformNodeByName('placed_' + b.id + '_root')) continue;
        active.add(b.id);
        let half = live.get(b.id);
        if (
          !half ||
          Math.abs(half.route.d - route.d) > 0.001 ||
          Math.abs(half.route.angle - route.angle) > 0.0001 ||
          Math.abs(half.route.rise - route.rise) > 0.001
        ) {
          half?.node.dispose();
          half = halfGraft(root, b.id, route);
          live.set(b.id, half);
        }
        const progress = ramp(0.72, 1, Math.min(bed.growth, current.growth));
        half.grow(progress);
        if (progress === 1) openings.push(route.angle);
      }
    for (const [id, half] of live)
      if (!active.has(id)) {
        half.node.dispose();
        live.delete(id);
      }
    return openings;
  };
}
