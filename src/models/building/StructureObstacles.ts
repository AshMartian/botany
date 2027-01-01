import { AutomationRegistry } from '../machines/AutomationSDK';
import { structureUpgrade } from '@/models/building/StructureUpgrades';
import type { ProceduralBuildingPreset } from '@/models/building/BuildObject';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { floorExtension, type FactoryExpansion } from '@/models/building/FactoryLayout';
import { BAY, CORE, cell, floorY, portDistance } from '@/models/building/FloorPlan';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import type { ProductionSite } from '../machines/Production';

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
  digester: [1.72, 1.32, 3.24],
  restaurant: [2.25, 2.2, 3.16],
  grocery: [1.61, 1.59, 3.16],
  freezer: [0.66, 0.51, 1.06],
  storage_depot: [1.8, 1.15, 2],
  excavator: [1.3, 1.65, 2.85, 0.36],
  polar_harvester: [1.55, 1.55, 2.25],
  water_tank: [1.45, 1.4, 3.3],
  pipe_joint: [0.45, 0.45, 1.1],
  landing_pad: [4, 4, 1.1],
  hydroponics: [2, 2, 2.4],
  commons: [3.2, 3.4, 5, 0.22],
  solar_array: [1.75, 1.75, 3.5],
  wind_turbine: [2.55, 1.05, 8.75],
  floodlight: [0.42, 0.42, 4.22],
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

export function addStructure(
  result: Obstacle[],
  site: ProductionSite,
  expanded: FactoryExpansion = true
) {
  if (AutomationRegistry.get(site.blueprintId)?.conveyorTransit) return;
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
  // The cantilever clears passing traffic and surface conveyors.
  if (type === 'floodlight') box(0, 0.6, 0.41, 0.5, 4.65, 4);
  const [halfX, halfZ, height, z = 0] = shape;
  const stage = structureUpgrade(site);
  const width = stage?.width ?? 1,
    heightScale = stage?.height ?? 1;
  box(
    0,
    z * width,
    (halfX + (site.factoryLayout === 1 ? floorExtension(expanded) : 0)) * width,
    halfZ * width,
    height * heightScale
  );
}
