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
import {
  MINE_HOPPER,
  mineLanding,
  minePathPoint,
  mineFeederLength,
  MINE_SECTION,
} from '../terrain/MinePath';
export const TERR_C_RADIUS = 64;
export const TERR_C_UNLOAD_SECONDS = 3;
export const TERR_C_STOW_SECONDS = 3;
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
  hopper?: Record<string, number>;
  /** A powered discharge batch. Material stays aboard until atomic completion. */
  unloading?: {
    elapsed: number;
    amount: number;
    destination: 'home' | 'lift';
    blocked?: true;
  };
  /** Departure waits for the attachments and discharge gate to be secured. */
  stowRemaining?: number;
  /** Parametric mine route. Manual routes retain their original breadcrumb format. */
  route?: { position: number; work: number; unload: number };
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
    (local.stowRemaining === undefined ||
      (Number.isFinite(local.stowRemaining) &&
        local.stowRemaining >= 0 &&
        local.stowRemaining <= TERR_C_STOW_SECONDS)) &&
    (local.cargo === undefined || (typeof local.cargo === 'string' && local.phase === 'return')) &&
    (!local.hopper ||
      (Object.values(local.hopper).every((n) => Number.isSafeInteger(n) && n > 0) &&
        Object.values(local.hopper).reduce((a, b) => a + b, 0) <= MINE_HOPPER)) &&
    (local.unloading === undefined ||
      (!!local.unloading &&
        local.phase === 'return' &&
        Number.isFinite(local.unloading.elapsed) &&
        local.unloading.elapsed >= 0 &&
        local.unloading.elapsed <= TERR_C_UNLOAD_SECONDS &&
        Number.isSafeInteger(local.unloading.amount) &&
        local.unloading.amount > 0 &&
        local.unloading.amount <=
          (local.route
            ? Object.values(local.hopper ?? {}).reduce((a, b) => a + b, 0)
            : local.cargo
              ? 1
              : 0) &&
        (local.unloading.blocked === undefined || local.unloading.blocked === true) &&
        (local.unloading.destination === 'lift'
          ? !!local.route && local.route.unload > 0
          : local.unloading.destination === 'home' && !local.route?.unload))) &&
    (!local.route ||
      ([local.route.position, local.route.work, local.route.unload].every(
        (n) => Number.isFinite(n) && n >= 0 && n <= 1300
      ) &&
        local.route.position <= local.route.work + 1e-6 &&
        local.route.unload <= local.route.work))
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
): { busy: boolean; unloaded?: string; unloadedItems?: Record<string, number> } {
  const local = unit.terrC;
  if (!local || local.phase === 'working') return { busy: false };
  if (!Number.isFinite(power) || power <= 0) {
    unit.status = 'Restore power to Terr-C';
    return { busy: true };
  }
  if (consumeTerrCStow(local, power)) {
    unit.status = 'Securing attachments for travel';
    return { busy: true };
  }
  if (local.route) return advanceMineTrip(home, state, unit, nav, live, power, homeCapacity);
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
    const bearing = ground.sample(local.position);
    if (
      bearing === null ||
      Math.abs(bearing - local.position.y) > 0.2 ||
      floor === null ||
      Math.abs(floor - next.y) > 0.2 ||
      !segmentClear(local.position, next, ground)
    ) {
      unit.status = 'Home route blocked · clear the marked track before the load can return';
      return { busy: true };
    }
    if (distance * ratio > 1e-8) {
      local.yaw = Math.atan2(plane.x - p.x, plane.z - p.z);
      local.pitch = -Math.atan2(next.y - local.position.y, distance * ratio);
    }
    local.position = next;
    budget -= distance * ratio;
    if (ratio < 1) break;
    if (local.phase === 'return' && local.cursor === 0) {
      if (local.cargo && alignDock(local, home.rotation)) {
        unit.status = 'Aligning with home receiver';
        return { busy: true };
      }
      const stock = Object.values(unit.stock).reduce((sum, n) => sum + n, 0);
      if (local.cargo && stock >= homeCapacity) {
        if (local.unloading) local.unloading.blocked = true;
        unit.status = 'Home storage full · unload it to receive the carried load';
        return { busy: true };
      }
      if (!dischargeReady(local, homeCapacity - stock, 'home', power)) {
        unit.status = 'Unloading at home';
        return { busy: true };
      }
      const unloaded = local.cargo;
      delete local.unloading;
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
      local.stowRemaining = TERR_C_STOW_SECONDS;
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
  if (unit.mine && unit.terrC.route) {
    const hopper = (unit.terrC.hopper ??= {});
    if (Object.values(hopper).reduce((a, b) => a + b, 0) >= MINE_HOPPER)
      throw Error('Unload Terr-C before collecting another load.');
    hopper[item] = (hopper[item] ?? 0) + 1;
    if (Object.values(hopper).reduce((a, b) => a + b, 0) >= MINE_HOPPER) beginMineReturn(unit);
    return true;
  }
  if (unit.terrC.cargo) throw Error('Unload Terr-C before collecting another load.');
  unit.terrC.cargo = item;
  unit.terrC.phase = 'return';
  unit.terrC.stowRemaining = TERR_C_STOW_SECONDS;
  unit.terrC.cursor = unit.terrC.trail.length - 2;
  unit.status = 'Returning home with ' + item;
  return true;
}
export function returnTerrCHome(unit: ProductionUnit) {
  const local = unit.terrC;
  if (!local) return;
  delete local.unloading;
  local.stowRemaining = TERR_C_STOW_SECONDS;
  if (unit.mine) unit.mine.enabled = false;
  if (local.route) local.route.unload = 0;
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

export function hopperSize(unit: ProductionUnit) {
  return Object.values(unit.terrC?.hopper ?? {}).reduce((a, b) => a + b, 0);
}
/** Consume one simulation tick securing the tool before any chassis motion. */
export function consumeTerrCStow(local: TerrCLocal, power: number) {
  if (local.stowRemaining === undefined) return false;
  if (Number.isFinite(power) && power > 0) {
    local.stowRemaining = Math.max(0, local.stowRemaining - Math.min(1, power));
    if (!local.stowRemaining) delete local.stowRemaining;
  }
  return true;
}
export function beginMineReturn(unit: ProductionUnit) {
  const local = unit.terrC;
  if (!local?.route) return;
  delete local.unloading;
  local.stowRemaining = TERR_C_STOW_SECONDS;
  local.phase = 'return';
  local.route.unload = 0;
  // A commissioned landing avoids hauling all the way up the ramp.
  const landing = unit.mine?.lift && unit.quarryPlan ? mineLandingDistance(unit) : 0;
  if (landing) local.route.unload = landing;
  unit.status = landing ? 'Taking hopper to the lift' : 'Returning home with hopper';
}
function mineLandingDistance(unit: ProductionUnit) {
  const plan = unit.quarryPlan!,
    lift = unit.mine!.lift!;
  const s = mineLanding(plan, unit.mine!.frontier);
  const depth = plan.surfaceY - minePathPoint(plan, s).y;
  return s && lift.built * MINE_SECTION >= depth + (lift.headRise ?? 0) ? s : 0;
}
/** The simulation controls the powered discharge, while the renderer observes it.
 * Recheck capacity each tick; a smaller available batch restarts its stroke.
 * Nothing leaves the hopper until the caller commits the returned batch. */
function dischargeReady(
  local: TerrCLocal,
  available: number,
  destination: 'home' | 'lift',
  power: number
) {
  const aboard = local.route
    ? Object.values(local.hopper ?? {}).reduce((a, b) => a + b, 0)
    : local.cargo
      ? 1
      : 0;
  if (!aboard) {
    delete local.unloading;
    return true;
  }
  const amount = Math.min(aboard, Math.max(0, Math.floor(available)));
  if (!amount) {
    if (local.unloading) local.unloading.blocked = true;
    return false;
  }
  const unloading = local.unloading;
  if (!unloading || unloading.destination !== destination || unloading.amount > amount) {
    local.unloading = { elapsed: 0, amount, destination };
    return false;
  }
  delete unloading.blocked;
  unloading.elapsed = Math.min(TERR_C_UNLOAD_SECONDS, unloading.elapsed + Math.min(1, power));
  return unloading.elapsed >= TERR_C_UNLOAD_SECONDS;
}
function alignDock(local: TerrCLocal, rotation: ProductionSite['rotation']) {
  const q = rotation ?? { x: 0, y: 0, z: 0, w: 1 };
  const target = new Quaternion(q.x, q.y, q.z, q.w).toEulerAngles();
  const yaw = Math.atan2(Math.sin(target.y - local.yaw), Math.cos(target.y - local.yaw));
  if (
    Math.abs(yaw) < 0.01 &&
    Math.abs(target.x - (local.pitch ?? 0)) < 0.01 &&
    Math.abs(target.z - (local.roll ?? 0)) < 0.01
  )
    return false;
  local.yaw = target.y;
  local.pitch = target.x;
  local.roll = target.z;
  local.stowRemaining = TERR_C_STOW_SECONDS;
  delete local.unloading;
  return true;
}
function advanceMineTrip(
  home: ProductionSite,
  state: ProductionState,
  unit: ProductionUnit,
  nav: ProductionNavigation | undefined,
  live: ReadonlyMap<string, ProductionSite>,
  power: number,
  capacity: number
) {
  const local = unit.terrC!,
    route = local.route!,
    plan = unit.quarryPlan!;
  if (!nav?.minePoint || !nav.mobileDrill) {
    unit.status = 'Load the mine route to continue';
    return { busy: true };
  }
  const target = local.phase === 'return' ? route.unload : route.work;
  let budget = 1.5 * power;
  while (Math.abs(target - route.position) > 1e-6 && budget > 1e-6) {
    const ds =
      Math.sign(target - route.position) * Math.min(0.4, budget, Math.abs(target - route.position));
    const next = nav.minePoint(plan, route.position + ds),
      ground = terrCGround(
        home,
        state,
        nav.localRigGround ? { ...nav, ground: nav.localRigGround(local.position.y) } : nav,
        live
      );
    const floor = ground.sample(next);
    const bearing = ground.sample(local.position);
    if (
      bearing === null ||
      Math.abs(bearing - local.position.y) > 0.2 ||
      floor === null ||
      Math.abs(floor - next.y) > 0.2 ||
      !segmentClear(local.position, next, ground) ||
      (nav.rigClear && !nav.rigClear(next, 7.2))
    ) {
      unit.status = 'Mine route blocked · clear the marked ramp';
      return { busy: true };
    }
    const old = local.position;
    local.position = { ...next, y: floor };
    route.position += ds;
    budget -= Math.abs(ds);
    const a = ground.frame?.project(old) ?? old,
      b = ground.frame?.project(next) ?? next;
    local.yaw = Math.atan2(b.x - a.x, b.z - a.z);
    local.pitch = -Math.atan2(next.y - old.y, groundDistance(next, old, ground));
  }
  if (Math.abs(target - route.position) > 1e-6) {
    unit.status = local.phase === 'return' ? 'Hauling hopper' : 'Returning to work';
    return { busy: true };
  }
  if (local.phase === 'outbound') {
    local.phase = 'working';
    unit.status = 'At mine workface';
    return { busy: true };
  }
  const items = (local.hopper ??= {});
  if (hopperSize(unit) && route.unload > 0) {
    const a = nav.minePoint(plan, route.unload),
      b = nav.minePoint(plan, route.unload + 0.2);
    const p = nav.ground.frame?.project(a) ?? a,
      q = nav.ground.frame?.project(b) ?? b;
    const rotation = Quaternion.FromEulerAngles(
      -Math.atan2(b.y - a.y, groundDistance(a, b, nav.ground)),
      Math.atan2(q.x - p.x, q.z - p.z),
      0
    );
    if (alignDock(local, rotation)) {
      unit.status = 'Aligning with lift receiver';
      return { busy: true };
    }
  } else if (hopperSize(unit) && alignDock(local, home.rotation)) {
    unit.status = 'Aligning with home receiver';
    return { busy: true };
  }
  if (route.unload > 0 && unit.mine?.lift) {
    const lift = unit.mine.lift,
      size = lift.parcels.reduce((n, p) => n + p.amount, 0),
      amount = hopperSize(unit);
    if (amount && size >= 16) {
      if (local.unloading) local.unloading.blocked = true;
      unit.status = 'Lift full · clear home output';
      return { busy: true };
    }
    if (!dischargeReady(local, 16 - size, 'lift', power)) {
      unit.status = 'Unloading into lift';
      return { busy: true };
    }
    const depth = plan.surfaceY - minePathPoint(plan, route.unload).y;
    const travel = depth + (lift.headRise ?? 0) + mineFeederLength(plan, lift);
    let free = local.unloading?.amount ?? 0;
    for (const [item, n] of Object.entries(items)) {
      const moved = Math.min(n, free);
      if (!moved) continue;
      lift.parcels.push({ item, amount: moved, remaining: travel });
      items[item] -= moved;
      free -= moved;
      if (!items[item]) delete items[item];
    }
    delete local.unloading;
    if (hopperSize(unit)) unit.status = 'Lift full · clear home output';
    else {
      local.phase = 'outbound';
      local.stowRemaining = TERR_C_STOW_SECONDS;
      unit.status = 'Hopper unloaded into lift';
    }
    return { busy: true };
  }
  let free = Math.max(0, capacity - Object.values(unit.stock).reduce((a, b) => a + b, 0));
  if (!dischargeReady(local, free, 'home', power)) {
    unit.status =
      free > 0 ? 'Unloading at home' : 'Home storage full · unload it to receive the hopper';
    return { busy: true };
  }
  free = local.unloading?.amount ?? 0;
  const unloadedItems: Record<string, number> = {};
  for (const [item, n] of Object.entries(items)) {
    const amount = Math.min(n, free);
    if (amount) {
      unloadedItems[item] = amount;
      items[item] -= amount;
      free -= amount;
      if (!items[item]) delete items[item];
    }
  }
  delete local.unloading;
  if (hopperSize(unit)) unit.status = 'Home storage full · unload it to receive the hopper';
  else if (local.parkHome) {
    delete unit.terrC;
    unit.progress = 0;
    unit.status = 'Parked at home';
  } else {
    local.phase = 'outbound';
    local.stowRemaining = TERR_C_STOW_SECONDS;
    unit.status = 'Hopper unloaded · returning to work';
  }
  return { busy: true, unloadedItems };
}
