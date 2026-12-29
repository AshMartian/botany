import { BuildRegistry } from '@/models/building/BuildRegistry';
import {
  kinds,
  lineTools,
  port,
  linePath,
  distance,
  type SiteLine,
} from '@/models/building/SitePlan';
import { gases } from '@/models/machines/PipeMedia';
import { bioStations } from '@/models/biology/Biosphere';
import { district } from '@/services/DistrictRoutes';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import type { SpatialPoint } from './SpatialPoint';

type Site = Pick<PlacedBuildingData, 'blueprintId' | 'floorPlan' | 'factoryLayout'>;

export function supportsStructurePlan(site: Site) {
  const id = site.blueprintId;
  return (
    !!BuildRegistry.getById(id) &&
    id !== 'terrain_pad_01' &&
    id !== 'habitat_dome_01' &&
    !(id === 'residential_tower_01' && site.floorPlan) &&
    !(id === 'industrial_factory_01' && site.factoryLayout === 1)
  );
}

export function pipeMedia(blueprintId: string) {
  return ['water', ...Object.keys(gases)].filter(
    (item) => port('pipe', blueprintId, true, item) || port('pipe', blueprintId, false, item)
  );
}

// Coordinates are fractions of the local footprint. The editor projects them through the
// current transform, including the moving rover and structures rotated during placement.
export function structureFeatures(site: PlacedBuildingData): SpatialPoint[] {
  if (!supportsStructurePlan(site)) return [];
  const id = site.blueprintId;
  const r = BuildRegistry.getById(id)?.footprintRadius ?? 2;
  const points: SpatialPoint[] = [];
  function add(key: string, label: string, icon: SpatialPoint['icon'], x: number, z: number) {
    points.push({ id: key, label, icon, x: r * x, z: r * z, radius: Math.min(0.5, r * 0.18) });
  }
  if (id === 'refinery_01' || id === 'replicator_01' || id === 'industrial_factory_01')
    add('recipe', 'Production', 'assembler', 0, 0);
  if (id === 'hauler_01') add('dispatch', 'Route', 'rover', 0, 0.46);
  if (id === 'water_tank_01') add('water', 'Water tank', 'transfer', 0, 0);
  if (id === 'excavator_01') add('excavate', 'Dig target', 'auger', 0, 0);
  if (id === 'landing_pad_01') add('trade', 'Trade & shipping', 'cargo', 0, 0);
  if (bioStations.includes(id)) add('biology', 'Biology', 'leaf', 0, 0);
  if (district(site)) add('transit', 'Transit', 'route', 0.53, 0.38);
  if (port('belt', id, false))
    add('cargo', id === 'rover_pad_01' ? 'Repair kits' : 'Stock', 'cargo', -0.47, -0.31);
  if (['replicator_01', 'refinery_01', 'hauler_01', 'excavator_01', 'polar_harvester_01'].includes(id))
    add('service', 'Service', 'build', 0.48, -0.32);
  const anchors = { wire: [0, 0.43], pipe: [-0.51, 0.28], belt: [0, -0.46] };
  for (const kind of kinds) {
    if (kind === 'pipe' ? pipeMedia(id).length : port(kind, id, true) || port(kind, id, false)) {
      const [x, z] = anchors[kind];
      add(kind, lineTools[kind].name, kind, x, z);
    }
  }
  return points;
}

// Follow the first visible approach on single connections. Multi-line handles
// represent an entire port, so keep their neutral local placement.
export function approach(site: PlacedBuildingData, other: PlacedBuildingData, line: SiteLine) {
  const outbound = line.from === site.id;
  const path = outbound
    ? linePath(line, site.position, other.position)
    : linePath(line, other.position, site.position).reverse();
  let left = (BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 2) * 0.95;
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1],
      to = path[i],
      d = distance(from, to);
    if (d >= left)
      return {
        world: true,
        x: from.x + ((to.x - from.x) * left) / d,
        z: from.z + ((to.z - from.z) * left) / d,
        y: site.position.y + 0.3,
      };
    left -= d;
  }
}
