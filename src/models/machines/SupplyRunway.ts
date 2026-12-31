import { groundDeposit, type ProductionSite, type ProductionState } from './Production';
import { surveyIntake } from './Irrigation';
import { localPosition, worldPosition, type SpatialContext, type WorldPoint } from './Spatial';
import { polarDepositAt, polarSurfaceAt } from '@/models/terrain/PolarBiome';
export interface SupplySource {
  id: string;
  blueprintId: string;
  kind: string;
  key: string;
  left: number;
  capacity: number;
  seconds: number;
  active: boolean;
  critical: boolean;
  position: WorldPoint;
  oreDepositId?: string;
}
export interface SupplyWorld {
  sites: readonly ProductionSite[];
  production: ProductionState;
  context: SpatialContext;
  spent: Record<string, number>;
  stored: Record<string, number>;
  food: number;
  residents: number;
  disabled: Record<string, boolean>;
  polarSpent: Record<string, number>;
}
export function lowReserve(left: number, capacity: number, rate: number) {
  return left / rate <= 180 || left / capacity <= 0.2;
}
export function supplySources(world: SupplyWorld): SupplySource[] {
  const sources: SupplySource[] = [];
  for (const site of world.sites) {
    const position = worldPosition(site, world.context.engineOrigin);
    let deposit: { key: string; left: number; capacity: number } | null = null,
      kind = '',
      rate = 0;
    let oreDepositId: string | undefined;
    if (site.blueprintId === 'excavator_01') {
      oreDepositId = world.production.units[site.id]?.oreDepositId;
      if (oreDepositId) {
        const ore = world.production.ore?.deposits[oreDepositId];
        if (!ore) continue;
        deposit = {
          key: ore.id,
          left: Math.max(0, ore.capacity - ore.spent),
          capacity: ore.capacity,
        };
        kind = ore.itemId === 'iron_ore' ? 'Iron Ore' : 'Silica Ore';
      } else {
        deposit = groundDeposit(
          site,
          world.production.groundSpent,
          world.production.groundCapacity,
          world.production.groundAliases
        );
        kind = 'Regolith';
      }
      rate = 0.2;
    }
    if (site.blueprintId === 'water_extractor_01') {
      deposit = surveyIntake(site, world.spent, world.context);
      kind = 'Buried water';
      rate = 0.1;
    }
    if (site.blueprintId === 'polar_harvester_01') {
      const surface = polarSurfaceAt(position, world.polarSpent);
      if (surface.kind) {
        deposit = polarDepositAt(position, surface.kind, world.polarSpent);
        kind = surface.kind === 'water_ice' ? 'Water ice' : 'Frozen CO₂';
        rate = 0.1;
      }
    }
    if (!deposit || deposit.capacity <= 0) continue;
    const seconds = deposit.left / rate,
      active = !world.disabled[site.id];
    sources.push({
      id: site.id,
      blueprintId: site.blueprintId,
      kind,
      ...deposit,
      seconds,
      active,
      critical: lowReserve(deposit.left, deposit.capacity, rate),
      position,
      ...(oreDepositId ? { oreDepositId } : {}),
    });
  }
  return sources;
}
/** Resident reserves with no incoming production and irrigation paused; source values are full-output extraction time. */
export function storedRunway(world: SupplyWorld) {
  const water = world.sites
      .filter((s) => s.blueprintId === 'water_tank_01' && !world.disabled[s.id])
      .reduce((n, s) => n + (world.stored[s.id] ?? 0), 0),
    rate = world.residents / 300;
  return {
    water,
    food: world.food,
    waterSeconds: rate ? water / rate : null,
    foodSeconds: rate ? world.food / rate : null,
  };
}
export interface ReplacementSuggestion extends WorldPoint {
  left: number;
  capacity: number;
  seconds: number;
  distance: number;
  preferred: boolean;
}
/** Allow three full-output minutes beyond the existing three-minute warning. */
export const REPLACEMENT_RESERVE_SECONDS = 360;
export function chooseReplacement(
  candidates: readonly ReplacementSuggestion[]
): ReplacementSuggestion | undefined {
  return [...candidates].sort(
    (a, b) =>
      Number(b.preferred) - Number(a.preferred) ||
      a.distance - b.distance ||
      b.left - a.left ||
      a.x - b.x ||
      a.z - b.z
  )[0];
}
// Sample reactive positions once per survey, even with many exhausted wells.
export function occupiedGround(world: SupplyWorld) {
  const cells = new Map<number, WorldPoint[]>();
  const key = (x: number, z: number) => x * 4096 + z;
  for (const site of world.sites) {
    const p = localPosition(
      worldPosition(site, world.context.engineOrigin),
      world.context.engineOrigin
    );
    const k = key(Math.floor(p.x / 6), Math.floor(p.z / 6));
    let bucket = cells.get(k);
    if (!bucket) cells.set(k, (bucket = []));
    bucket.push(p);
  }
  return (candidate: WorldPoint) => {
    const point = localPosition(candidate, world.context.engineOrigin);
    const x = Math.floor(point.x / 6),
      z = Math.floor(point.z / 6);
    for (let i = x - 1; i <= x + 1; i++)
      for (let j = z - 1; j <= z + 1; j++) {
        const bucket = cells.get(key(i, j));
        if (bucket)
          for (const p of bucket) if (Math.hypot(p.x - point.x, p.z - point.z) < 6) return true;
      }
    return false;
  };
}
export function replacementSite(
  source: SupplySource,
  world: SupplyWorld,
  occupied = occupiedGround(world)
): ReplacementSuggestion | undefined {
  if (source.oreDepositId || world.production.units[source.id]?.oreDepositId) return;
  if (!['excavator_01', 'water_extractor_01', 'polar_harvester_01'].includes(source.blueprintId))
    return;
  const original = world.sites.find((s) => s.id === source.id);
  if (!original) return;
  const candidates: ReplacementSuggestion[] = [];
  for (let dx = -6; dx <= 6; dx++)
    for (let dz = -6; dz <= 6; dz++) {
      if (!dx && !dz) continue;
      const point = {
        x: source.position.x + dx * (source.blueprintId === 'polar_harvester_01' ? 16 : 12),
        y: source.position.y,
        z: source.position.z + dz * (source.blueprintId === 'polar_harvester_01' ? 16 : 12),
      };
      if (point.x < 0 || point.x >= 18432 || point.z < 0 || point.z >= 9216) continue;
      const site = { ...original, position: point, globalPosition: point };
      if (
        source.blueprintId === 'polar_harvester_01' &&
        polarSurfaceAt(point, world.polarSpent).kind !==
          (source.kind === 'Frozen CO₂' ? 'frozen_co2' : 'water_ice')
      )
        continue;
      const cell =
        source.blueprintId === 'excavator_01'
          ? groundDeposit(
              site,
              world.production.groundSpent,
              world.production.groundCapacity,
              world.production.groundAliases
            )
          : source.blueprintId === 'polar_harvester_01'
            ? polarDepositAt(
                point,
                source.kind === 'Frozen CO₂' ? 'frozen_co2' : 'water_ice',
                world.polarSpent
              )
            : surveyIntake(site, world.spent, world.context);
      if (cell.key === source.key || cell.left < Math.max(12, cell.capacity * 0.5)) continue;
      if (occupied(point)) continue;
      const rate = source.blueprintId === 'excavator_01' ? 0.2 : 0.1;
      candidates.push({
        ...point,
        left: cell.left,
        capacity: cell.capacity,
        seconds: cell.left / rate,
        preferred: cell.left / rate >= REPLACEMENT_RESERVE_SECONDS,
        distance: Math.hypot(point.x - source.position.x, point.z - source.position.z),
      });
    }
  return chooseReplacement(candidates);
}
export function duration(seconds: number | null): string {
  if (seconds === null) return 'No resident consumption';
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)}m ${String(value % 60).padStart(2, '0')}s`;
}
