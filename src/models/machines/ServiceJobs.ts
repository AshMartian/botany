import type { HaulContext, HaulVehicle } from './HaulJob';
import { advanceGroundMotion, parkGroundMotion } from './HaulJob';
import { planDockRoute, groundDistance, ROVER_DRIVE } from './GroundNavigation';
import type { WorldPoint } from './Spatial';
export const ROVER_BATTERY_WH = 200;
export const SERVICE_POWER_KW = 5;
export const REPAIR_SECONDS = 20;
export interface ServiceVehicle extends HaulVehicle {
  energyWh?: number;
  chargedWh?: number;
  condition?: number;
  service?: { padId: string; phase: 'to-pad' | 'charging' };
}
export interface ServicePad {
  id: string;
  position: WorldPoint;
  radius: number;
  stock: Record<string, number>;
  enabled: boolean;
}
export function conditionFactor(condition = 100) {
  return condition >= 25 ? 1 : 0.75 + condition / 100;
}
export function wear(unit: { condition?: number }, amount: number) {
  unit.condition = Math.max(0, (unit.condition ?? 100) - amount);
}
function resetRoute(unit: ServiceVehicle) {
  if (unit.motion) {
    unit.motion.path = [];
    unit.motion.waypoint = 0;
    unit.motion.phase = unit.cargo ? 'to-destination' : 'to-source';
    unit.motion.dockSeconds = ROVER_DRIVE.dockSeconds;
  }
}
/** Reserves a maintenance trip in the same saved motion record as ordinary hauling. */
export function advanceRoverService(
  unit: ServiceVehicle,
  context: HaulContext,
  pads: readonly ServicePad[],
  budgets: Record<string, number>,
  reserveWh = 0
): boolean {
  unit.energyWh ??= ROVER_BATTERY_WH;
  unit.condition ??= 100;
  const motion = (unit.motion ??= {
    version: 1,
    ...(context.environment.frame ? { surfaceFrameVersion: 2 as const } : {}),
    position: { ...context.home },
    heading: context.heading ?? 0,
    odometer: 0,
    path: [],
    waypoint: 0,
    phase: unit.cargo ? 'to-destination' : 'to-source',
    dockSeconds: ROVER_DRIVE.dockSeconds,
  });
  // Finish the current carriageway before diverting for a routine top-up.
  // Replacing a live route mid-circle can strand the truck on a turn with
  // no legal drive off the deck. Empty-battery rescue remains available.
  const onRoad = motion.path[motion.waypoint]?.lane && motion.path[motion.waypoint - 1]?.lane;
  if (
    !unit.service &&
    unit.energyWh <= Math.max(ROVER_BATTERY_WH * 0.25, reserveWh) &&
    (!onRoad || unit.energyWh <= 0)
  ) {
    const pad = pads
      .filter(
        (p) => p.enabled && groundDistance(p.position, context.home, context.environment) <= 80
      )
      .sort(
        (a, b) =>
          groundDistance(a.position, motion.position, context.environment) -
            groundDistance(b.position, motion.position, context.environment) ||
          a.id.localeCompare(b.id)
      )[0];
    if (pad) {
      unit.service = { padId: pad.id, phase: 'to-pad' };
      resetRoute(unit);
    }
  }
  if (!unit.service) {
    if (unit.energyWh <= 0) {
      parkGroundMotion(motion);
      unit.status = 'Battery empty · build and power a nearby Service Depot; cargo retained';
      return true;
    }
    return false;
  }
  const { padId } = unit.service;
  const pad = pads.find((p) => p.id === padId);
  if (!pad) {
    delete unit.service;
    resetRoute(unit);
    unit.status = 'Service Depot missing · cargo retained';
    return true;
  }
  if (unit.service.phase === 'to-pad') {
    if (!motion.path.length) {
      const route = planDockRoute(
        motion.position,
        { ...pad.position, radius: pad.radius },
        context.environment
      );
      if (route.status !== 'ready') {
        parkGroundMotion(motion);
        unit.status = route.reason;
        return true;
      }
      motion.path = route.points;
      motion.waypoint = 1;
    }
    const rescue = unit.energyWh <= 0,
      seconds = rescue ? 1 : Math.min(1, unit.energyWh / (2000 / 3600));
    const environment = {
      ...context.environment,
      profile: {
        ...ROVER_DRIVE,
        speed: rescue ? 0.5 : ROVER_DRIVE.speed * conditionFactor(unit.condition),
      },
    };
    const before = motion.odometer,
      beforeTurn = motion.turnOdometer ?? 0,
      result = advanceGroundMotion(motion, seconds, environment),
      distance = motion.odometer - before,
      wheelWork = distance + (motion.turnOdometer ?? 0) - beforeTurn;
    if (!rescue)
      unit.energyWh = Math.max(0, unit.energyWh - (wheelWork * 2000) / (3600 * ROVER_DRIVE.speed));
    wear(unit, wheelWork / 50);
    if (result === 'unloaded') {
      unit.status = 'Service route unloaded · cargo retained';
      return true;
    }
    if (result === 'blocked') {
      motion.path = [];
      motion.waypoint = 0;
      unit.status = 'Service approach blocked · waiting to replan';
      return true;
    }
    unit.status = rescue
      ? 'Reserve return to charger · no hauling'
      : motion.driveState === 'turning'
        ? 'Turning toward Service Depot'
        : motion.driveState === 'braking'
          ? 'Braking before Service Depot'
          : 'Driving to Service Depot';
    if (result === 'arrived') {
      unit.service.phase = 'charging';
      motion.path = [];
      motion.waypoint = 0;
    }
    return true;
  }
  if (
    unit.energyWh >= ROVER_BATTERY_WH - 1e-8 &&
    !((unit.condition ?? 100) < 75 && (pad.stock.maintenance_kit ?? 0) > 0)
  ) {
    delete unit.service;
    resetRoute(unit);
    unit.status = 'Charged · resuming cargo route';
    return true;
  }
  if (!pad.enabled || (budgets[pad.id] ?? 0) <= 0) {
    unit.status = 'Docked · waiting for Service Depot power';
    return true;
  }
  const energy = Math.min(ROVER_BATTERY_WH - unit.energyWh, budgets[pad.id]);
  unit.energyWh += energy;
  unit.chargedWh = (unit.chargedWh ?? 0) + energy;
  budgets[pad.id] -= energy;
  unit.status = `Charging · ${Math.round((unit.energyWh / ROVER_BATTERY_WH) * 100)}%`;
  if (unit.energyWh >= ROVER_BATTERY_WH - 1e-8) {
    if ((unit.condition ?? 100) < 75 && (pad.stock.maintenance_kit ?? 0) > 0) {
      unit.status = 'Charged · waiting for funded maintenance';
      return true;
    }
    delete unit.service;
    resetRoute(unit);
    unit.status = 'Charged · resuming cargo route';
  }
  return true;
}
