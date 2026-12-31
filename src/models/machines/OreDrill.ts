import { BuildRegistry } from '@/models/building/BuildRegistry';
import { engineToOre, oreInActiveChart, orePointToEngine } from '@/models/terrain/OreCoordinates';
import { oreWorkPlan } from '@/models/terrain/OreWorkPlan';
import {
  ORE_VOLUME_PER_UNIT,
  type OreDeposit,
  type OreItemId,
  type OreState,
} from '@/models/terrain/UndergroundOre';
import {
  groundDistance,
  ROVER_DRIVE,
  segmentClear,
  type GroundObstacle,
  type GroundEnvironment,
} from './GroundNavigation';
import { advanceOreTarget, drillOrigin, ORE_CYCLE_SECONDS } from './OreTargets';
import { oreItemName } from './OreSurveyPresentation';
import type {
  ProductionNavigation,
  ProductionSite,
  ProductionState,
  ProductionUnit,
} from './Production';
import { worldPosition, type Point2 } from './Spatial';

export interface OreDrill {
  phase: 'outbound' | 'boring' | 'return';
  /** Fraction of the short track from the fixed unloading dock to the shaft lip. */
  travel: number;
  /** Already debited from the vein. Only the return trip can release this into stock. */
  item?: OreItemId;
  stroke?: number;
}

export const DRILL_TRAVEL_SECONDS = 2;
// A 1.4 m cut plus a 1.23 m tracked chassis, with a small margin.
const STANDOFF = 2.7;
const TRACK_RADIUS = 1.23;

export function validDrill(
  unit: ProductionUnit,
  ore: OreState | undefined,
  loads: Map<string, number>
) {
  const d = unit.drill;
  const vein =
    unit.oreDepositId &&
    ore &&
    Object.hasOwn(ore.deposits, unit.oreDepositId) &&
    ore.deposits[unit.oreDepositId];
  if (!d || unit.borer || !vein || !Number.isFinite(d.travel) || d.travel < 0 || d.travel > 1)
    return false;
  if (
    d.stroke !== undefined &&
    (!Number.isSafeInteger(d.stroke) || d.stroke < 0 || d.stroke > (unit.oreCursor ?? 0))
  )
    return false;
  if (d.item !== undefined) {
    if (d.phase !== 'return' || d.item !== vein.itemId) return false;
    const carrying = (loads.get(vein.id) ?? 0) + 1;
    if (carrying > vein.spent) return false;
    loads.set(vein.id, carrying);
  }
  if (d.phase === 'return') return d.travel > 0 && unit.progress === 0;
  if (d.phase === 'boring') return d.travel === 1;
  return d.phase === 'outbound' && d.travel < 1;
}

/** Engine coordinates for both terrain clearance and the animated rig.
 * Reproject on each read, so a world-origin shift never moves a saved hole. */
export function drillPose(site: ProductionSite, deposit: OreDeposit, unit: ProductionUnit) {
  const dock = drillOrigin(site);
  const source = engineToOre(dock);
  const center = oreInActiveChart(deposit);
  let plan: ReturnType<typeof oreWorkPlan>;
  try {
    plan = oreWorkPlan(source, { ...deposit, center });
  } catch {
    return;
  }
  const mouth = orePointToEngine(plan.mouth);
  const index = unit.drill?.stroke ?? unit.oreCursor ?? 0;
  const from = orePointToEngine(plan.stroke(index - 1)?.center ?? plan.mouth);
  const stroke = plan.stroke(index);
  const tip = stroke ? orePointToEngine(stroke.center) : mouth;
  const dx = mouth.x - dock.x,
    dz = mouth.z - dock.z;
  const scale = Math.max(0, 1 - STANDOFF / Math.hypot(dx, dz));
  const at = (travel: number) => ({
    x: dock.x + travel * scale * dx,
    y: dock.y,
    z: dock.z + travel * scale * dz,
  });
  return { base: at(unit.drill?.travel ?? 0), mouth, tip, from, at };
}

/** Reserve the working end of the tracks when choosing which side of a dock
 * to approach. A truck already there when a goal starts must be able to leave. */
export function drillApproaches(
  sites: readonly ProductionSite[],
  state: ProductionState,
  navigation: ProductionNavigation,
  rover: Point2
) {
  const obstacles: GroundObstacle[] = [];
  if (!navigation.mobileDrill || !state.ore) return obstacles;
  for (const site of sites) {
    if (site.blueprintId !== 'excavator_01') continue;
    const unit = state.units[site.id];
    if (!unit?.oreDepositId || unit.borer) continue;
    const deposit = state.ore.deposits[unit.oreDepositId];
    if (!deposit || (!unit.drill && deposit.spent >= deposit.capacity)) continue;
    const pose = drillPose(site, deposit, unit);
    if (!pose) continue;
    const point = worldPosition({ position: pose.at(1) }, navigation.engineOrigin);
    if (
      groundDistance(rover, point, navigation.ground) <
      TRACK_RADIUS + ROVER_DRIVE.radius + ROVER_DRIVE.clearance
    )
      continue;
    obstacles.push({ ...point, id: 'tracks:' + site.id, radius: TRACK_RADIUS });
  }
  return obstacles;
}

function nextStroke(ore: OreState | undefined, id: string, unit: ProductionUnit) {
  // Additional ore loosened by the same cut is collected at that cut.
  const cursor = unit.oreCursor ?? 0;
  return (ore?.loose[id] ?? 0) >= ORE_VOLUME_PER_UNIT ? Math.max(0, cursor - 1) : cursor;
}

/** Read-only check shared by production and the pinned inspector. Range alone
 * does not promise a driveable approach to the shaft. */
export function oreApproachIssue(
  site: ProductionSite,
  state: ProductionState,
  unit: ProductionUnit,
  navigation: ProductionNavigation,
  live: ReadonlyMap<string, ProductionSite>,
  from?: { x: number; y: number; z: number },
  to?: { x: number; y: number; z: number }
): string {
  const deposit = unit.oreDepositId && state.ore?.deposits[unit.oreDepositId];
  if (!deposit) return '';
  const pose = drillPose(site, deposit, unit);
  if (!pose) return 'Ore outside drill reach · use Tracks to work 6–24 m beside the vein';
  const routeName = unit.drill?.phase === 'return' ? 'Home return' : 'Shaft approach';
  const origin = navigation.engineOrigin;
  const a = worldPosition({ position: from ?? pose.base }, origin),
    b = worldPosition({ position: to ?? pose.at(unit.drill?.phase === 'return' ? 0 : 1) }, origin);
  const obstacles = navigation.ground.obstacles.filter(
    (o) => o.id !== site.id && o.id !== 'tracks:' + site.id
  );
  for (const other of live.values()) {
    if (
      other.id === site.id ||
      state.lineSites?.[other.id] ||
      other.blueprintId === 'terrain_pad_01'
    )
      continue;
    obstacles.push({
      ...(state.units[other.id]?.terrC?.position ??
        state.units[other.id]?.motion?.position ??
        worldPosition(other, origin)),
      id: other.id,
      radius:
        other.blueprintId === 'hauler_01'
          ? ROVER_DRIVE.radius
          : (BuildRegistry.getById(other.blueprintId)?.footprintRadius ?? 2),
    });
  }
  const ground: GroundEnvironment = {
    ...navigation.ground,
    obstacles,
    profile: { radius: TRACK_RADIUS, clearance: 0.03, speed: 0.65, maxGrade: 0.55 },
  };
  if (segmentClear(a, b, ground)) return '';
  const flat = {
    ...ground,
    roads: undefined,
    sample: () => 0,
    loaded: undefined,
    bounds: undefined,
  };
  const blocker = obstacles.find((o) => !segmentClear(a, b, { ...flat, obstacles: [o] }));
  if (blocker) {
    const name = live.get(blocker.id);
    const label = name
      ? (BuildRegistry.getById(name.blueprintId)?.name ?? 'building')
      : blocker.id === 'player'
        ? 'astronaut'
        : 'obstacle';
    return (
      routeName +
      ' blocked by ' +
      label +
      ' · clear the marked track or choose another work position'
    );
  }
  if (navigation.ground.sample(a) === null || navigation.ground.sample(b) === null)
    return routeName + ' not loaded · move closer to Terr-C';
  return routeName + ' crosses a steep slope or open cut · clear a safe track to home';
}

function drive(
  site: ProductionSite,
  state: ProductionState,
  unit: ProductionUnit,
  navigation: ProductionNavigation,
  efficiency: number,
  live: ReadonlyMap<string, ProductionSite>,
  deposit: OreDeposit,
  drill: OreDrill
): OreItemId | undefined {
  const pose = drillPose(site, deposit, unit);
  if (!pose) {
    unit.status = 'Return to the surveyed vein or select one 6–24 m away';
    return;
  }
  const returning = drill.phase === 'return';
  const travel = Math.min(
    1,
    Math.max(0, drill.travel + ((returning ? -1 : 1) * efficiency) / DRILL_TRAVEL_SECONDS)
  );
  const next = pose.at(travel);
  const issue = oreApproachIssue(site, state, unit, navigation, live, pose.base, next);
  if (issue) {
    unit.status = issue;
    return;
  }
  drill.travel = travel;
  if (returning) {
    if (travel > 1e-9) {
      unit.status = drill.item
        ? 'Returning with ' + oreItemName(drill.item)
        : 'Returning to station';
      return;
    }
    delete unit.drill;
    unit.status = drill.item ? 'Unloaded ' + oreItemName(drill.item) : 'At station';
    return drill.item;
  }
  if (travel >= 1 - 1e-9) {
    drill.travel = 1;
    drill.phase = 'boring';
    drill.stroke = nextStroke(state.ore, deposit.id, unit);
    unit.status = 'Boring access · ' + oreItemName(deposit.itemId);
  } else unit.status = 'Moving to ' + oreItemName(deposit.itemId);
}

/** A mining callback debits the reserve. In a live world custody passes through
 * the tracked rig before a belt or rover can take anything from the dock. */
export function advanceDrill(
  site: ProductionSite,
  state: ProductionState,
  unit: ProductionUnit,
  navigation: ProductionNavigation | undefined,
  efficiency: number,
  live: ReadonlyMap<string, ProductionSite>
): OreItemId | undefined {
  if (unit.drill && !navigation?.mobileDrill) {
    unit.status = 'Load the local terrain to continue drilling';
    return;
  }
  // Resolve any return first. Another excavator may have exhausted our vein
  // while we were away, but a load always belongs to its original assignment.
  if (unit.drill && unit.oreDepositId && state.ore && navigation) {
    const current = state.ore.deposits[unit.oreDepositId];
    if (current.spent >= current.capacity && !unit.drill.travel) {
      delete unit.drill;
      unit.progress = 0;
      return;
    }
    if (current.spent >= current.capacity) {
      unit.progress = 0;
      unit.drill.phase = 'return';
    }
    if (unit.drill.phase === 'return')
      return drive(site, state, unit, navigation, efficiency, live, current, unit.drill);
  }
  const deposit = advanceOreTarget(site, state.ore, unit);
  if (!deposit) return;
  if (navigation?.mobileDrill) {
    const drill = (unit.drill ??= { phase: 'outbound', travel: 0 });
    if (drill.phase === 'outbound')
      return drive(site, state, unit, navigation, efficiency, live, deposit, drill);
  }
  unit.progress += efficiency;
  if (
    !unit.status ||
    /^(Paused|Output buffer full|Deposit exhausted|Ore reserve exhausted)/.test(unit.status)
  )
    unit.status = 'Preparing ore work cycle';
  if (unit.progress + 1e-9 < ORE_CYCLE_SECONDS) return;
  const beforeSpent = deposit.spent;
  const result = navigation?.mineOre?.(site, state);
  unit.status = result?.status ?? 'Ore workface unavailable · load the local terrain';
  if (result?.pending) {
    unit.progress = ORE_CYCLE_SECONDS;
    return;
  }
  unit.progress = 0;
  if (!result?.itemId) {
    if (unit.drill) unit.drill.stroke = nextStroke(state.ore, deposit.id, unit);
    return;
  }
  if (
    result.itemId !== deposit.itemId ||
    unit.oreDepositId !== deposit.id ||
    state.ore?.deposits[deposit.id]?.spent !== beforeSpent + 1
  )
    throw new Error('Ore output requires one committed reserve debit.');
  if (!unit.drill) return result.itemId;
  unit.drill.phase = 'return';
  unit.drill.item = result.itemId;
  unit.status = 'Returning with ' + oreItemName(result.itemId);
}
