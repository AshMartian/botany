import type {
  ProductionNavigation,
  ProductionSite,
  ProductionState,
  ProductionUnit,
} from './Production';
import { localPosition, worldPosition, type WorldPoint } from './Spatial';
import { groundDistance, segmentClear, type GroundEnvironment } from './GroundNavigation';
import { Quaternion } from '@babylonjs/core/Maths/math.vector';
import { BuildRegistry } from '../building/BuildRegistry';
export const TERR_C_RADIUS = 64;
export interface TerrCLocal {
  position: WorldPoint;
  work: WorldPoint;
  /** Driven route from home, retained through reload and blocked returns. */
  trail: WorldPoint[];
  cursor: number;
  phase: 'working' | 'return' | 'outbound';
  yaw: number;
  pitch?: number;
  roll?: number;
  cargo?: string;
  parkHome?: true;
}
export function validTerrCLocal(local: TerrCLocal) {
  const point = (p: WorldPoint) => !!p && [p.x, p.y, p.z].every(Number.isFinite);
  return (
    !!local &&
    point(local.position) &&
    point(local.work) &&
    Array.isArray(local.trail) &&
    local.trail.length >= 2 &&
    local.trail.length <= 512 &&
    local.trail.every(point) &&
    Number.isSafeInteger(local.cursor) &&
    local.cursor >= 0 &&
    local.cursor < local.trail.length &&
    ['working', 'return', 'outbound'].includes(local.phase) &&
    Number.isFinite(local.yaw) &&
    (local.pitch === undefined || Number.isFinite(local.pitch)) &&
    (local.roll === undefined || Number.isFinite(local.roll)) &&
    (local.parkHome === undefined || local.parkHome === true) &&
    (local.cargo === undefined || (typeof local.cargo === 'string' && local.phase === 'return'))
  );
}
/** Working pose is separate from the home used by wires, storage and freight. */
export function terrCWorkSite<T extends ProductionSite>(
  home: T,
  unit: ProductionUnit | undefined,
  origin = { x: 0, z: 0 }
): T {
  const local = unit?.terrC;
  if (!local) return home;
  const rotation = Quaternion.FromEulerAngles(local.pitch ?? 0, local.yaw, local.roll ?? 0);
  return {
    ...home,
    globalPosition: { ...local.position },
    position: localPosition(local.position, origin),
    rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w },
  };
}
export function terrCGround(
  home: ProductionSite,
  state: ProductionState,
  nav: ProductionNavigation,
  live: ReadonlyMap<string, ProductionSite>
): GroundEnvironment {
  const obstacles = nav.ground.obstacles.filter(
    (o) => o.id !== home.id && o.id !== 'tracks:' + home.id
  );
  for (const other of live.values()) {
    if (
      other.id === home.id ||
      state.lineSites?.[other.id] ||
      other.blueprintId === 'terrain_pad_01'
    )
      continue;
    const mobile = state.units[other.id];
    obstacles.push({
      ...(mobile?.terrC?.position ??
        mobile?.motion?.position ??
        worldPosition(other, nav.engineOrigin)),
      id: other.id,
      radius: BuildRegistry.getById(other.blueprintId)?.footprintRadius ?? 2,
    });
  }
  return {
    ...nav.ground,
    obstacles,
    profile: { radius: 1.92, clearance: 0.06, speed: 1.5, maxGrade: 0.38 },
  };
}
/** Paid material stays aboard until home. A blocked return retains custody. */
export function advanceTerrCLocal(
  home: ProductionSite,
  state: ProductionState,
  unit: ProductionUnit,
  nav: ProductionNavigation | undefined,
  live: ReadonlyMap<string, ProductionSite>,
  power: number,
  homeCapacity = Infinity
): { busy: boolean; unloaded?: string } {
  const local = unit.terrC;
  if (!local || local.phase === 'working') return { busy: false };
  if (!nav?.mobileDrill) {
    unit.status = 'Load the local terrain to bring Terr-C home';
    return { busy: true };
  }
  const ground = terrCGround(
    home,
    state,
    nav.localRigGround ? { ...nav, ground: nav.localRigGround(local.position.y) } : nav,
    live
  );
  let budget = 1.5 * power;
  while (budget > 1e-8) {
    const target = local.trail[local.cursor];
    const distance = groundDistance(local.position, target, ground);
    const ratio = distance > 0 ? Math.min(1, budget / distance) : 1;
    const p = ground.frame?.project(local.position) ?? local.position,
      q = ground.frame?.project(target) ?? target;
    const plane = { x: p.x + (q.x - p.x) * ratio, z: p.z + (q.z - p.z) * ratio };
    const next = {
      ...(ground.frame?.unproject(plane) ?? plane),
      y: local.position.y + (target.y - local.position.y) * ratio,
    };
    const floor = ground.sample(next);
    if (
      floor === null ||
      Math.abs(floor - next.y) > 0.2 ||
      !segmentClear(local.position, next, ground)
    ) {
      unit.status = 'Home route blocked · clear the marked track before the load can return';
      return { busy: true };
    }
    local.position = next;
    budget -= distance * ratio;
    if (ratio < 1) break;
    if (local.phase === 'return' && local.cursor === 0) {
      const stock = Object.values(unit.stock).reduce((sum, n) => sum + n, 0);
      if (local.cargo && stock >= homeCapacity) {
        unit.status = 'Home storage full · unload it to receive the carried load';
        return { busy: true };
      }
      const unloaded = local.cargo;
      delete local.cargo;
      if (local.parkHome) {
        delete unit.terrC;
        unit.progress = 0;
        unit.oreCursor = 0;
        delete unit.oreCursors;
        unit.status = 'Parked at home';
        return { busy: true, unloaded };
      }
      local.phase = 'outbound';
      local.cursor = 1;
      unit.status = unloaded
        ? 'Unloaded at home · returning to work'
        : 'At home · returning to work';
      return { busy: true, unloaded };
    }
    if (local.phase === 'outbound' && local.cursor === local.trail.length - 1) {
      local.phase = 'working';
      unit.status = 'At work position';
      return { busy: true };
    }
    local.cursor += local.phase === 'return' ? -1 : 1;
  }
  unit.status =
    local.phase === 'return'
      ? 'Returning home' + (local.cargo ? ' with ' + local.cargo : '')
      : 'Moving to work position';
  return { busy: true };
}
export function holdTerrCOutput(unit: ProductionUnit, item: string) {
  if (!unit.terrC) return false;
  if (unit.terrC.cargo) throw Error('Unload Terr-C before collecting another load.');
  unit.terrC.cargo = item;
  unit.terrC.phase = 'return';
  unit.terrC.cursor = unit.terrC.trail.length - 2;
  unit.status = 'Returning home with ' + item;
  return true;
}
export function returnTerrCHome(unit: ProductionUnit) {
  const local = unit.terrC;
  if (!local) return;
  local.cursor =
    local.phase === 'working'
      ? local.trail.length - 2
      : local.phase === 'outbound'
        ? Math.max(0, local.cursor - 1)
        : local.cursor;
  local.phase = 'return';
  local.parkHome = true;
  unit.status = 'Returning to home dock';
}
