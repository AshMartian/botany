import { conveyorSites, conveyorAvailability, liveConveyorContext } from './ConveyorNetwork';
import { explicitConveyor } from '../building/ConveyorGeometry';
import { structureUpgrade } from '@/models/building/StructureUpgrades';
import { lineCost, quoteLine, rebalance, validLine, type SiteLine } from '../building/SitePlan';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import type { ProductionState, ProductionSite } from './Production';
import { localPosition, type Point2 } from './Spatial';
import { BuildRegistry } from '../building/BuildRegistry';
import { ingredientId } from './FactoryBays';
import { sameCost } from './BuildFreight';
import {
  planIssue,
  planRadius,
  plotCost,
  legacyPlotCost,
  remoteLegacyPlotCost,
} from '../building/FloorPlan';
import { foundationRadius, foundationCost } from '../building/FoundationFootprint';
import { onFreightRoad } from './FreightOrders';

export type Quantities = Record<string, number>;
// Sites are inert until the completed structure is durably registered. Materials
// stay in this ledger, never in an operational unit or a payment depot.
interface Bill {
  required: Quantities;
  delivered: Quantities;
  rank?: number;
}
export interface LineSite extends Bill {
  line: SiteLine;
  issue?: string;
  sealing?: never;
}
export type ConstructionOrder = Worksite | LineSite;
export interface Worksite extends Bill {
  building: PlacedBuildingData;
  fabVersion?: 1;
  fill: number;
  layout?: string;
  sealing?: boolean;
}
// A terrain quote is transient. Only an accepted revision belongs in the saved bill.
export interface GroundChange {
  extra: number;
  levelY?: number;
}
export interface GroundRepair {
  action: 'level' | 'supply' | 'queue';
  shown: GroundChange;
  measure: (site: Worksite) => GroundChange | undefined;
}
export function reviseGround(site: Worksite, repair: GroundRepair) {
  if (site.sealing || site.building.foundationId || !progressOf(site).complete)
    throw Error('Site changed. Check deliveries.');
  const current = repair.measure(site);
  if (
    !current ||
    current.extra !== repair.shown.extra ||
    !Number.isSafeInteger(current.extra) ||
    current.extra <= 0
  )
    throw Error('Ground changed again. Check the new fill amount.');
  if (repair.action === 'level') {
    const y = current.levelY;
    if (y === undefined || !Number.isFinite(y) || y !== repair.shown.levelY)
      throw Error('Ground height changed. Check the new level.');
    site.building.position.y = y;
    if (site.building.globalPosition) site.building.globalPosition.y = y;
    return;
  }
  site.fill += current.extra;
  site.required.regolith = (site.required.regolith ?? 0) + current.extra;
}
export function workRadius(b: PlacedBuildingData) {
  return b.floorPlan
    ? planRadius(b.floorPlan)
    : b.foundationFootprint
      ? foundationRadius(b.foundationFootprint)
      : (BuildRegistry.getById(b.blueprintId)?.footprintRadius ?? 2.2) *
        (structureUpgrade(b)?.width ?? 1);
}
export function localBuilding(site: Worksite, origin: Point2): PlacedBuildingData {
  const b = site.building;
  return b.globalPosition ? { ...b, position: localPosition(b.globalPosition, origin) } : b;
}
export function orderId(order: ConstructionOrder) {
  return 'line' in order ? order.line.id : order.building.id;
}
export function workAt(state: ProductionState, id: string): ConstructionOrder | undefined {
  return state.worksites?.[id] ?? state.lineSites?.[id];
}
export function queueOf(state: ProductionState) {
  return [...Object.values(state.worksites ?? {}), ...Object.values(state.lineSites ?? {})].sort(
    (a, b) => (a.rank ?? 0) - (b.rank ?? 0)
  );
}
export function moveOrder(state: ProductionState, id: string, before?: string, after = false) {
  const entries = queueOf(state),
    idx = entries.findIndex((o) => orderId(o) === id);
  if (idx < 0 || before === id) throw Error('Order changed.');
  const [entry] = entries.splice(idx, 1);
  const to = before ? entries.findIndex((o) => orderId(o) === before) : entries.length;
  if (to < 0) throw Error('Order changed.');
  entries.splice(to + (after ? 1 : 0), 0, entry);
  entries.forEach((o, i) => (o.rank = i + 1));
}
export function allLines(state: ProductionState) {
  return [...(state.lines ?? []), ...Object.values(state.lineSites ?? {}).map((o) => o.line)];
}
export function planningSites(
  state: ProductionState,
  sites: readonly ProductionSite[],
  origin: Point2
) {
  const known = new Set(sites.map((s) => s.id));
  return [
    ...sites,
    ...conveyorSites(state, origin).filter((s) => !known.has(s.id)),
    ...Object.values(state.worksites ?? {})
      .filter((w) => !known.has(w.building.id))
      .map((w) => localBuilding(w, origin)),
  ];
}
export function dependsOn(state: ProductionState, id: string) {
  return Object.values(state.lineSites ?? {}).some(
    ({ line }) => line.from === id || line.to === id
  );
}
// A run has its own receipt at the receiver's real loading apron. It has
// neither a production unit nor a second physical obstacle at that location.
export function constructionPorts(
  state: ProductionState,
  sites: readonly ProductionSite[] = []
): ProductionSite[] {
  const ports: ProductionSite[] = Object.values(state.worksites ?? {}).map(({ building }) => ({
    ...building,
    blueprintId: 'construction_site',
  }));
  for (const { line } of Object.values(state.lineSites ?? {})) {
    if (
      state.worksites?.[line.from] ||
      state.worksites?.[line.to] ||
      !sites.some((s) => s.id === line.from)
    )
      continue;
    const target = sites.find((s) => s.id === line.to);
    if (target) ports.push({ ...target, id: line.id, blueprintId: 'construction_site' });
  }
  return ports;
}
export function commissionLines(
  state: ProductionState,
  sites: readonly ProductionSite[],
  origin: Point2
) {
  for (const order of Object.values(state.lineSites ?? {})) {
    const { line } = order;
    if (!progressOf(order).complete || dockInUse(state, line.id)) continue;
    if (
      [line.from, line.to].some(
        (id) =>
          state.worksites?.[id] ||
          !sites.some((s) => s.id === id) ||
          state.recovery?.['building:' + id]?.phase === 'reserved'
      )
    )
      continue;
    const all = planningSites(state, sites, origin);
    const q = quoteLine(line, all, state.lines ?? [], '', liveConveyorContext(state, origin));
    const unavailable = line.kind === 'belt' && conveyorAvailability(state, line, all);
    if (unavailable) {
      order.issue = unavailable;
      continue;
    }
    // A relocated endpoint may use less of a paid run, just like editing a live line.
    // Keep the original paid sections and never commission an unfunded extension.
    if (q.issue || q.sections > line.sections) {
      order.issue = q.issue || 'Length changed · replan';
      continue;
    }
    const lines = (state.lines ??= []);
    if (explicitConveyor(line)) line.surveyLength = q.length;
    lines.push(line);
    rebalance(lines, line);
    delete state.lineSites?.[line.id];
  }
}
export function validLineSites(state: ProductionState, items: string[]) {
  if (state.lineSites === undefined) return true;
  if (!state.lineSites || typeof state.lineSites !== 'object' || Array.isArray(state.lineSites))
    return false;
  try {
    return Object.entries(state.lineSites).every(([id, o]) => {
      const l = o.line;
      return (
        id.startsWith('site_link_') &&
        l.id === id &&
        !state.worksites?.[id] &&
        !state.lines?.some((x) => x.id === id) &&
        validLine(l, items) &&
        !l.paused &&
        !l.progress &&
        !l.split &&
        !l.drive &&
        !o.sealing &&
        (o.issue === undefined || typeof o.issue === 'string') &&
        sameCost(
          Object.fromEntries(
            Object.entries(lineCost(l.kind, l.sections)).map(([k, q]) => [ingredientId(k), q])
          ),
          o.required
        ) &&
        validBill(o, items)
      );
    });
  } catch {
    return false;
  }
}
function validBill(site: Bill, items: string[]) {
  return (
    (site.rank === undefined || (Number.isSafeInteger(site.rank) && site.rank > 0)) &&
    !Array.isArray(site.required) &&
    !Array.isArray(site.delivered) &&
    typeof site.delivered === 'object' &&
    Object.keys(site.required).length > 0 &&
    Object.entries(site.required).every(
      ([k, q]) => items.includes(k) && q > 0 && Number.isSafeInteger(q)
    ) &&
    Object.entries(site.delivered).every(
      ([k, q]) => Number.isSafeInteger(q) && q >= 0 && q <= site.required[k]
    )
  );
}
export function progressOf(site: Bill) {
  let total = 0,
    received = 0;
  for (const [item, n] of Object.entries(site.required)) {
    total += n;
    received += site.delivered[item] ?? 0;
  }
  return {
    total,
    received,
    fraction: total ? received / total : 0,
    complete: total > 0 && received === total,
  };
}
export function outstanding(site: ConstructionOrder, state: ProductionState) {
  const remaining = { ...site.required };
  for (const item of Object.keys(remaining)) remaining[item] -= site.delivered[item] ?? 0;
  for (const u of Object.values(state.units)) {
    if (u.destinationId === orderId(site) && u.cargo) remaining[u.cargo.itemId] -= u.cargo.quantity;
  }
  return Object.fromEntries(Object.entries(remaining).filter(([, n]) => n > 0));
}
export function dockInUse(state: ProductionState, id: string) {
  return Object.values(state.units).some(
    (u) => u.destinationId === id && (u.cargo || onFreightRoad(u))
  );
}
// The delivered ledger must match the paid design, including custom slab area,
// tower floors and terrain fill. A partial receipt cannot authorize a building.
function matchesDesign(site: Worksite) {
  const b = site.building;
  const source = BuildRegistry.getById(b.blueprintId);
  if (!source || source.id === 'living_dome_01' || !b.paidMaterials) return false;
  // Packed kits cannot create worksites; new sites cannot claim an unpaid upgrade.
  if (b.upgradeLevel !== undefined && b.upgradeLevel !== 0) return false;
  if (b.fabPricing !== undefined && !['basic', 'components'].includes(b.fabPricing)) return false;
  if (b.floorPlan && (source.id !== 'residential_tower_01' || planIssue(b.floorPlan))) return false;
  if (!!b.foundationFootprint !== (source.id === 'terrain_pad_01')) return false;
  const base = source.resourceCost;
  const price =
    b.floorPlan && !site.fabVersion
      ? sameCost(legacyPlotCost(base, b.floorPlan), b.paidMaterials)
        ? legacyPlotCost(base, b.floorPlan)
        : remoteLegacyPlotCost(base, b.floorPlan)
      : b.floorPlan
        ? plotCost(base, b.floorPlan, b.fabPricing)
        : b.foundationFootprint
          ? foundationCost(base, b.foundationFootprint)
          : base;
  if (!sameCost(price, b.paidMaterials)) return false;
  const cost = Object.fromEntries(
    Object.entries(price).map(([name, n]) => [ingredientId(name), n])
  );
  if (site.fill) cost.regolith = (cost.regolith ?? 0) + site.fill;
  return sameCost(cost, site.required);
}
export function validWorksites(sites: ProductionState['worksites'], items: string[]) {
  if (sites === undefined) return true;
  if (!sites || typeof sites !== 'object' || Array.isArray(sites)) return false;
  try {
    return Object.entries(sites).every(([id, site]) => {
      const b = site.building;
      const point = (p: Point2 & { y: number }) =>
        Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
      return (
        id.startsWith('site_') &&
        b.id === id &&
        matchesDesign(site) &&
        !!b.placedByPlayerId &&
        point(b.position) &&
        !!b.globalPosition &&
        point(b.globalPosition) &&
        point(b.rotation) &&
        Number.isFinite(b.rotation.w) &&
        Number.isFinite(workRadius(b)) &&
        Number.isSafeInteger(site.fill) &&
        site.fill >= 0 &&
        validBill(site, items) &&
        (site.fabVersion === undefined || site.fabVersion === 1) &&
        (site.sealing === undefined || (site.sealing === true && progressOf(site).complete))
      );
    });
  } catch {
    return false;
  }
}
