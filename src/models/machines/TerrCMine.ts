import type {
  ProductionNavigation,
  ProductionSite,
  ProductionState,
  ProductionUnit,
} from './Production';
import { worldPosition } from './Spatial';
import { groundDistance, segmentClear } from './GroundNavigation';
import {
  beginMineReturn,
  hopperSize,
  terrCGround,
  consumeTerrCStow,
  TERR_C_STOW_SECONDS,
} from './TerrCLocal';
import { mineRouteLength, minePathPoint, MINE_SECTION } from '../terrain/MinePath';
import { bufferCapacity, storeOutput } from './FactoryFlow';

/** Share the existing powered motor between digging and an occupied lift. */
export function advanceMineLift(
  home: ProductionSite,
  state: ProductionState,
  unit: ProductionUnit,
  nav: ProductionNavigation | undefined,
  efficiency: number
) {
  const mine = unit.mine,
    lift = mine?.lift,
    plan = unit.quarryPlan;
  if (!lift || !plan || !efficiency) return efficiency;
  const moving = lift.parcels.length > 0;
  const depth = plan.surfaceY - minePathPoint(plan, mine.frontier).y;
  const building = !!(
    mine.enabled &&
    lift.sections &&
    lift.built * MINE_SECTION < depth + (lift.headRise ?? 0) + MINE_SECTION
  );
  const power = efficiency / (1 + Number(moving) + Number(building));
  lift.blocked = false;
  lift.status = moving ? 'Lift delivering to home' : 'Lift ready';
  const obstruction = nav?.mineLiftClear?.(home, state);
  if (obstruction) {
    lift.blocked = true;
    lift.status = obstruction;
    return efficiency;
  }
  let space = Math.max(
    0,
    bufferCapacity(home.blueprintId) - Object.values(unit.stock).reduce((a, b) => a + b, 0)
  );
  for (const p of lift.parcels) {
    p.remaining = Math.max(0, p.remaining - 2 * power);
    if (!p.remaining && space) {
      const n = Math.min(space, p.amount);
      storeOutput(unit, p.item, n);
      p.amount -= n;
      space -= n;
    }
  }
  lift.parcels = lift.parcels.filter((p) => p.amount > 0);
  if (building) {
    if (!nav?.extendMineLift || lift.parcels.reduce((a, p) => a + p.amount, 0) >= 16) {
      unit.status = 'Lift extension waiting for terrain or output space';
      lift.status = unit.status;
      lift.blocked = true;
      return power;
    }
    lift.assembly = Math.min(8, lift.assembly + power);
    lift.status = 'Building lift · ' + lift.built * MINE_SECTION + ' m installed';
    if (lift.assembly >= 8) {
      const result = nav.extendMineLift(
        home,
        state,
        lift.built * MINE_SECTION,
        (lift.built + 1) * MINE_SECTION
      );
      if (result.pending || !result.ready) {
        unit.status = result.status;
        lift.status = result.status;
        lift.blocked = !result.pending;
        return power;
      }
      lift.built++;
      lift.sections--;
      lift.assembly = 0;
    }
    return power;
  }
  return power;
}

/** Advance at most 0.75m after checking the floor already exists. Never dig by moving. */
export function advanceMineWork(
  home: ProductionSite,
  state: ProductionState,
  unit: ProductionUnit,
  nav: ProductionNavigation | undefined,
  live: ReadonlyMap<string, ProductionSite>,
  power: number
) {
  const mine = unit.mine,
    plan = unit.quarryPlan;
  if (!mine || !plan || !mine.enabled) return false;
  if (!nav?.minePoint || !nav.mobileDrill) {
    unit.status = 'Load the mine workface to continue';
    return true;
  }
  if (!unit.terrC) {
    const start = worldPosition(home, nav.engineOrigin);
    unit.terrC = {
      position: { ...start },
      work: nav.minePoint(plan, mine.frontier),
      trail: [{ ...start }, nav.minePoint(plan, mine.frontier)],
      cursor: 1,
      phase: mine.frontier > 0 ? 'outbound' : 'working',
      yaw: (plan.yaw * Math.PI) / 180,
      route: { position: 0, work: mine.frontier, unload: 0 },
    };
  }
  const local = unit.terrC,
    route = local.route;
  if (!route) {
    unit.status = 'Return Terr-C home before starting this mine';
    return true;
  }
  if (local.phase !== 'working') return false;
  const length = mineRouteLength(plan);
  if (mine.frontier >= length - 0.1) {
    mine.enabled = false;
    if (hopperSize(unit)) beginMineReturn(unit);
    unit.status = 'Planned depth reached · mine paused';
    return true;
  }
  if (mine.advance === undefined) {
    if (unit.excavationWorkState !== 'complete') return false;
    mine.advance = Math.min(length, mine.frontier + 2.5);
    local.stowRemaining = TERR_C_STOW_SECONDS;
  }
  if (consumeTerrCStow(local, power)) {
    unit.status = 'Stowing arm for mine travel';
    return true;
  }
  const nextDistance = Math.min(mine.advance, mine.frontier + 0.75 * power),
    next = nav.minePoint(plan, nextDistance);
  const homePoint = worldPosition(home, nav.engineOrigin);
  if (groundDistance(next, homePoint, nav.ground) > 64) {
    unit.status = 'Mine reached the 64 m work boundary';
    return true;
  }
  const ground = terrCGround(
    home,
    state,
    nav.localRigGround ? { ...nav, ground: nav.localRigGround(local.position.y) } : nav,
    live
  );
  const y = ground.sample(next);
  const bearing = ground.sample(local.position);
  if (bearing === null || Math.abs(bearing - local.position.y) > 0.2) {
    unit.status = 'Mine floor blocked · restore the bearing before moving';
    return true;
  }
  let safe =
    y !== null &&
    Math.abs(y - next.y) <= 0.16 &&
    segmentClear(local.position, next, ground) &&
    (!nav.rigClear || nav.rigClear(next, 7.2));
  for (let i = 0; safe && i < 8; i++) {
    const p = {
        x: next.x + Math.sin((i * Math.PI) / 4) * 1.92,
        z: next.z + Math.cos((i * Math.PI) / 4) * 1.92,
      },
      h = ground.sample(p);
    safe = h !== null && Math.abs(h - next.y) <= 0.88;
  }
  if (!safe) {
    unit.status = 'Next ramp blocked · inspect floor, supports and headroom';
    return true;
  }
  const old = local.position;
  local.position = { ...next, y: y! };
  local.work = { ...local.position };
  mine.frontier = nextDistance;
  route.position = route.work = nextDistance;
  local.trail = [{ ...homePoint }, { ...local.position }];
  const a = ground.frame?.project(old) ?? old,
    b = ground.frame?.project(next) ?? next;
  local.yaw = Math.atan2(b.x - a.x, b.z - a.z);
  local.pitch = -Math.atan2(next.y - old.y, groundDistance(next, old, ground));
  if (Math.abs(mine.frontier - mine.advance) < 1e-6) {
    delete mine.advance;
    unit.excavationWorkState = 'working';
    delete unit.excavationScoop;
    unit.progress = 0;
  }
  unit.status = 'Moving onto verified mine floor';
  return true;
}
