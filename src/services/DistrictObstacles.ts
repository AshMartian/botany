import { structureUpgrade } from '@/models/building/StructureUpgrades';
import { runs } from '@/models/building/RunPath';
import { trimLivingPort } from '@/models/biology/Ports';
import type { ProceduralBuildingPreset } from '@/models/building/BuildObject';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { extension } from '@/models/building/FactoryLayout';
import { trimFactoryPort } from '@/models/building/FactoryPorts';
import { BAY, CORE, cell, floorY, portDistance } from '@/models/building/FloorPlan';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import { linePath, type SiteLine } from '@/models/building/SitePlan';
import type { PlacedBuildingData } from '@/stores/buildingStore';

/** Upright boxes in the same engine frame as the placed sites. Yaw rotates
 * local +Z toward +X. A building or utility can occupy several boxes. */
export type Obstacle = {
  id: string;
  x: number;
  z: number;
  yaw: number;
  halfX: number;
  halfZ: number;
  top: number;
  bottom: number;
};

type Ground = (x: number, z: number) => number | undefined;
type Envelope = [halfX: number, halfZ: number, height: number, offsetZ?: number];

// Outward-rounded bounds of the placed models, including cargo, parked
// equipment, full-grown habitats and swept rotor blades. The placement radius
// alone misses some overhangs and overstates the width of narrow machines.
const envelopes: Record<ProceduralBuildingPreset, Envelope | null> = {
  replicator: [0.88, 0.6, 2.05],
  refinery: [1.36, 1.11, 2.83],
  moxie: [1.66, 1.36, 2.23],
  sabatier: [1.66, 1.36, 2.53],
  methane_generator: [1.66, 1.36, 2.73],
  residential_tower: [4.4, 5.15, 33.2, 0.82],
  industrial_factory: [6.8, 7.3, 12.4, 0.37],
  mycelium_dome: [10.65, 10.65, 13.1],
  storage_depot: [1.8, 1.15, 2],
  excavator: [1.3, 1.65, 2.85, 0.36],
  polar_harvester: [1.55, 1.55, 2.25],
  water_tank: [1.45, 1.4, 3.3],
  pipe_joint: [0.45, 0.45, 1.1],
  landing_pad: [4, 4, 1.1],
  hydroponics: [2, 2, 2.4],
  commons: [3.2, 3.4, 5, 0.22],
  solar_array: [1.6, 0.95, 2.45],
  wind_turbine: [2.55, 1.05, 8.75],
  power_pylon: [1.2, 0.75, 5],
  // Reserve the full column for vertical expansion. The site record alone
  // carries no battery count, and remains valid while the live stack grows.
  powerpack: [1.62, 0.98, 5.69],
  habitat_dome: [3.2, 3.4, 5, 0.22],
  water_extractor: [1.4, 1.4, 3.4],
  biology_lab: [4.05, 4.3, 5.65, 0.25],
  soil_reclaimer: [1.9, 1.55, 3.2, 0.13],
  atmosphere_exchange: [1.9, 1.4, 3.6],
  air_terminal: [2.71, 2.21, 6.95],
  carbon_vault: [2.9, 3.02, 4.1],
  solar_mirror: [2.58, 2.26, 6.2],
  mycelium_bed: [1.7, 1.7, 1.6],
  living_dome: [11.2, 11.2, 12],
  moss_seeder: [1.2, 1.2, 2.5],
  rover_pad: [2.5, 2, 3.2],
  generic: [2.4, 2.4, 3.5],
  // Pads support construction. A mobile hauler leaves its saved origin.
  terrain_pad: null,
  hauler: null,
};

function building(result: Obstacle[], site: PlacedBuildingData) {
  const yaw = rotationYaw(site.rotation);
  const sin = Math.sin(yaw),
    cos = Math.cos(yaw);
  const p = site.position;
  const box = (x: number, z: number, halfX: number, halfZ: number, height: number, base = 0) => {
    result.push({
      id: site.id,
      x: p.x + x * cos + z * sin,
      z: p.z + z * cos - x * sin,
      yaw,
      halfX,
      halfZ,
      bottom: p.y + base,
      top: p.y + height,
    });
  };
  if (site.floorPlan) {
    // Every supported bay is continuous from street to its own roof. Empty
    // corners and the air above a low wing remain available for crossings.
    const { floors } = site.floorPlan;
    for (const [i, room] of [...floors[0]].entries()) {
      if (room === '.') continue;
      let count = 1;
      while (count < floors.length && floors[count][i] !== '.') count++;
      const { x, z } = cell(i);
      const trim = i === CORE ? 1.7 : (i + count - 1) % 3 === 1 ? 0.44 : 0.03;
      box(x, z, BAY / 2 + 0.25, BAY / 2 + 0.25, floorY(count) + trim, floorY(0) - 0.25);
    }
    box(0, portDistance(floors[0], 0) + 0.6, 1.56, 0.65, 3.05);
    return;
  }
  const type = BuildRegistry.getById(site.blueprintId)?.proceduralPreset ?? 'generic';
  const shape = envelopes[type];
  if (!shape) return;
  const [halfX, halfZ, height, z = 0] = shape;
  const stage = structureUpgrade(site);
  const width = stage?.width ?? 1,
    heightScale = stage?.height ?? 1;
  box(
    0,
    z * width,
    (halfX + (site.factoryLayout === 1 ? extension : 0)) * width,
    halfZ * width,
    height * heightScale
  );
}

// SiteLineMeshes places both wires and pipes directly on the terrain. Allow
// a moving load on a conveyor, including its retaining straps.
const utilities = {
  wire: { width: runs.wire.width, bottom: 0, top: runs.wire.rise + runs.wire.clamp },
  pipe: { width: runs.pipe.width, bottom: 0, top: runs.pipe.rise + runs.pipe.clamp },
  belt: { width: 0.42, bottom: 0.18, top: 0.84 },
};

function utility(
  result: Obstacle[],
  line: SiteLine,
  a: PlacedBuildingData,
  b: PlacedBuildingData,
  ground?: Ground
) {
  const points = linePath(line, a.position, b.position);
  for (const site of [a, b]) {
    if (site === b) points.reverse();
    if (line.kind === 'belt' && site.blueprintId === 'living_dome_01') trimLivingPort(points);
    if (site.factoryLayout === 1) trimFactoryPort(points, site);
    if (points.length < 2) return;
  }
  points.reverse();
  const shape = utilities[line.kind];
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.z - points[i].z));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  let travel = 0;
  for (const [i, length] of lengths.entries()) {
    if (length < 1e-6) continue;
    const start = points[i];
    const dx = points[i + 1].x - start.x,
      dz = points[i + 1].z - start.z;
    const steps = Math.ceil(length * 1.5);
    const height = (t: number) =>
      ground?.(start.x + dx * t, start.z + dz * t) ??
      a.position.y + ((b.position.y - a.position.y) * (travel + length * t)) / total;
    // Use the renderer's terrain samples but coalesce flat stretches. A bend
    // or a slope must not raise the entire wire to the height of a hilltop.
    let from = 0,
      last = height(0),
      low = last,
      high = last;
    const span = (to: number) => {
      const t = (from + to) / 2;
      result.push({
        id: 'utility:' + line.id,
        x: start.x + t * dx,
        z: start.z + t * dz,
        yaw: Math.atan2(dx, dz),
        halfX: shape.width,
        halfZ: (length * (to - from)) / 2 + shape.width,
        bottom: low + shape.bottom,
        top: high + shape.top,
      });
    };
    for (let j = 1; j <= steps; j++) {
      const y = height(j / steps);
      const prev = (j - 1) / steps;
      if (prev > from && Math.max(high, y) - Math.min(low, y) > 0.12) {
        span(prev);
        from = prev;
        low = high = last;
      }
      low = Math.min(low, y);
      high = Math.max(high, y);
      last = y;
    }
    span(1);
    travel += length;
  }
}

export function obstacles(
  sites: readonly PlacedBuildingData[],
  lines: readonly SiteLine[] = [],
  ground?: Ground
): Obstacle[] {
  const result: Obstacle[] = [];
  for (const site of sites) building(result, site);
  if (lines.length) {
    const endpoints = new Map(sites.map((s) => [s.id, s]));
    for (const line of lines) {
      const a = endpoints.get(line.from),
        b = endpoints.get(line.to);
      if (a && b) utility(result, line, a, b, ground);
    }
  }
  return result;
}
