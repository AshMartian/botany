import { BAY, floorY } from '@/models/building/FloorPlan';
import type { ProductionState } from '@/models/machines/Production';
import { applyExcavation } from '@/models/terrain/ExcavationOperations';
import {
  isVolumeBrush,
  newExcavation,
  type SavedVolumePatch,
} from '@/models/terrain/ExcavationState';
import { brushHitsColumn } from '@/models/terrain/ExcavationSupport';
import { engineToOre } from '@/models/terrain/OreCoordinates';
import type { VolumeBrush, VolumePoint } from '@/models/terrain/VolumeTypes';
import { BORE_RADIUS, point, TOWER, type Link } from './DistrictRoutes';
import { excavationService, MAX_DEPTH } from './ExcavationService';

type Bore = VolumeBrush & { axis: VolumePoint };
const ROCK_COVER = 0.35;

function chamber(site: Link['a'], door: VolumePoint): Bore {
  const p = site.position;
  if (
    site.blueprintId !== TOWER ||
    !site.floorPlan ||
    ![p.x, p.y, p.z, door.x, door.y, door.z].every(Number.isFinite) ||
    Math.abs(Math.hypot(p.x - door.x, p.z - door.z) - BAY / 2) > 0.01 ||
    Math.abs(p.y + floorY(-1) - door.y) > 0.01
  )
    throw new Error('A B1 tube must meet both lift doors.');
  // The rotated 4 m bay and its trim fit inside a 3.35 m radius. Leave the
  // shaft sealed above the ceiling and space for the slab below the floor.
  const { x, y, z } = engineToOre(p);
  return {
    id: 'lift:' + site.id,
    center: { x, y: y + floorY(-1) + 1.65, z },
    axis: { x: 0, y: 2.05, z: 0 },
    radius: 3.35,
  };
}

function bores(line: Link): Bore[] {
  if (
    line.kind !== 'tube' ||
    line.levelA !== -1 ||
    line.levelB !== -1 ||
    line.a.id === line.b.id ||
    !Number.isFinite(line.length) ||
    !Number.isFinite(line.slope) ||
    line.length < 5 ||
    (line.deck && line.deck.length < 2) ||
    line.deck?.some(
      (y, i, deck) =>
        !Number.isFinite(y) ||
        Math.abs(y - line.start.y - (line.slope * line.length * i) / (deck.length - 1)) > 0.001
    )
  )
    throw new Error('Choose a straight B1 tube between two towers.');
  const from = point(line, 0),
    to = point(line, line.length);
  const left = chamber(line.a, from),
    right = chamber(line.b, to);
  const a = engineToOre(from),
    b = engineToOre(to);
  return [
    left,
    right,
    {
      id: 'tube:' + line.a.id + ':' + line.b.id,
      center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + 1.3, z: (a.z + b.z) / 2 },
      axis: { x: (b.x - a.x) / 2, y: (b.y - a.y) / 2, z: (b.z - a.z) / 2 },
      radius: BORE_RADIUS,
    },
  ];
}

/** Check both triangles of every potentially crossed cell. A low vertex at
 * the shoulder of a cut can expose the bore even when its centre is buried. */
function checkCover(patch: SavedVolumePatch, { center, axis, radius }: Bore): boolean {
  const { nx, nz, heights, origin } = patch;
  const dx = patch.width / (nx - 1),
    dz = patch.depth / (nz - 1);
  const margin = Math.hypot(dx, dz) / 2;
  const half = Math.hypot(axis.x, axis.z);
  const grade = half ? axis.y / half : 0;
  const halfHeight = half
    ? radius * Math.hypot(1, grade) + margin * Math.abs(grade)
    : Math.abs(axis.y);
  let crossed = false;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const x = origin.x + (i + 0.5) * dx - center.x;
      const z = origin.z + (j + 0.5) * dz - center.z;
      const along = half ? (x * axis.x + z * axis.z) / half : 0;
      const t = half ? Math.max(-1, Math.min(1, along / half)) : 0;
      if (Math.hypot(x - t * axis.x, z - t * axis.z) > radius + margin) continue;
      crossed = true;
      const k = j * nx + i;
      const corners = [heights[k], heights[k + 1], heights[k + nx], heights[k + nx + 1]];
      const y = center.y + along * grade;
      if (Math.min(...corners) - y < halfHeight + ROCK_COVER)
        throw new Error('Too little rock over B1. Try a higher route or a different pair.');
      if (Math.max(...corners) - y + halfHeight > MAX_DEPTH)
        throw new Error('B1 would exceed the 24 m excavation limit.');
    }
  }
  return crossed;
}

/** Called inside the production transaction. Stage all cuts on a private
 * ledger and publish only after the final sector succeeds. No mining credit. */
export function boreTransit(production: ProductionState, line: Link): void {
  const service = excavationService(window.scene);
  if (!service) throw new Error('Terrain and excavation are still preparing.');
  const endpoints = new Set([line.a.id, line.b.id]);
  for (const site of [line.a, line.b]) if (site.foundationId) endpoints.add(site.foundationId);
  const supports = service.supports(endpoints);
  let state = production.excavation ?? newExcavation();
  for (const bore of bores(line)) {
    if (!isVolumeBrush(bore)) throw new Error('Invalid B1 alignment.');
    if (supports.some((column) => brushHitsColumn(bore, column)))
      throw new Error('B1 would undermine another building’s footings.');
    const patches = service.sectors(bore, state).filter((patch) => checkCover(patch, bore));
    if (!patches.length) throw new Error('Move closer and wait for terrain to load.');
    const { x, y, z } = bore.axis;
    const { regions } = service.oreRegions(
      production,
      bore.center,
      bore.radius + Math.hypot(x, y, z)
    );
    const cut = applyExcavation(state, patches, bore, false, regions);
    const vein = regions.find((d) => cut.removedRegions[d.id] > 1e-6);
    if (vein) {
      const ore = vein.itemId === 'iron_ore' ? 'iron' : 'silica';
      throw new Error(`B1 crosses a live ${ore} vein. Mine it first or reroute.`);
    }
    state = cut.state;
  }
  production.excavation = state;
}
