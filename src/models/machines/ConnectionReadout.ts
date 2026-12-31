import { conveyorCargo, networkSpan } from './ConveyorNetwork';
import { automationCapability } from './MachineAutomation';
import { beltSourceAvailable } from './BeltSource';
import { tankCapacity } from '@/models/building/StructureUpgrades';
import { gasPipe, gases } from './PipeMedia';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { lineTools, type SiteLine } from '@/models/building/SitePlan';
import { getItemDisplayName as item } from '@/models/inventory/ItemIconRegistry';
import { missingInputs, type FlowContext, type Reading, type RouteReading } from './AutomationFlow';
import { bayCatalog, inletLimit, type FactoryBelt } from './FactoryBays';
import { beltKey, BATTERY_KWH } from './FactoryEnergy';
import {
  bufferCapacity,
  usedCapacity,
  type ProductionSite,
  type ProductionUnit,
} from './Production';
import { TANK } from './Irrigation';

export type Remedy =
  | { kind: 'pause' | 'resume' | 'belt'; label: string }
  | { kind: 'enable' | 'manage'; id: string; label: string }
  | { kind: 'bay'; index: number; label: string }
  | { kind: 'reserve'; keep: number; label: string };
export interface Connection {
  title: string;
  endpoints: string;
  reading: Reading;
  edit: string;
  stats: { label: string; value: string }[];
  quick?: Remedy;
}
export function stationName(site: ProductionSite, names: Record<string, string>) {
  if (automationCapability(site.blueprintId).conveyorTransit) return names[site.id] || 'Junction';
  return names[site.id] || BuildRegistry.getById(site.blueprintId)?.name || site.blueprintId;
}
export function lineHeading(line: SiteLine, signal: RouteReading, a: string, b: string) {
  const title = gasPipe(line)
    ? gases[line.item].name + ' pipe'
    : line.kind === 'belt'
      ? (line.auto ? 'Auto' : item(line.item)) + ' belt'
      : lineTools[line.kind].name;
  const endpoints = signal.reverse
    ? b + ' → ' + a
    : a + (line.kind === 'pipe' && !gasPipe(line) && !signal.speed ? ' ↔ ' : ' → ') + b;
  return { title, endpoints };
}
type BlockedEntry = {
  id: string;
  title: string;
  signal: Reading;
  line?: SiteLine;
  endpoints?: string;
};

// The hovered machine can be healthy even though one of its connections is
// blocked. Name that line rather than attributing its fault to the machine.
export function blockedFlowHint(
  id: string,
  problems: readonly BlockedEntry[],
  name: (id: string) => string | undefined,
  disabled: Readonly<Record<string, boolean>>
) {
  const direct = problems.find((e) => e.id === id);
  const incident = problems.filter((e) => e.line && (e.line.from === id || e.line.to === id));
  const cause = incident.find((e) => e.id === direct?.signal.follow);
  const issue = direct ?? incident[0];
  if (!issue) return;
  const { signal, line } = issue;
  const stopped = cause?.signal ?? signal;
  const endpoint = stopped.follow && disabled[stopped.follow] && name(stopped.follow);
  const fix = endpoint ? 'Enable ' + endpoint + '.' : stopped.detail;
  return {
    issueId: issue.id,
    missing: missingInputs(signal),
    label: line ? issue.title + ' · ' + signal.label : signal.label,
    context: line ? issue.endpoints : cause ? cause.title + ' · ' + stopped.label : undefined,
    detail: fix !== signal.label ? fix : '',
    more: incident.filter((e) => e !== issue && e !== cause).length,
  };
}

export function connectionReadout(
  ctx: FlowContext,
  line: SiteLine,
  signal: RouteReading,
  names: Record<string, string>
): Connection | undefined {
  const a = ctx.sites.find((s) => s.id === line.from),
    b = ctx.sites.find((s) => s.id === line.to);
  if (!a || !b) return;
  const start = stationName(a, names),
    end = stationName(b, names);
  const src = ctx.data.units[line.from],
    dst = ctx.data.units[line.to];
  const result: Connection = {
    ...lineHeading(line, signal, start, end),
    reading: signal,
    edit: 'Edit line',
    stats: [],
  };
  const add = (label: string, value: string) => result.stats.push({ label, value });
  const count = line.auto
    ? Object.entries(src?.stock ?? {})
        .filter(([id]) => automationCapability(b.blueprintId).accepts(id))
        .reduce((sum, [id]) => sum + beltSourceAvailable(a, src, id), 0)
    : (src?.stock[line.item] ?? 0);
  const room = bufferCapacity(b.blueprintId) - usedCapacity(dst);
  if (line.kind === 'belt') {
    if (networkSpan(ctx.data, line)) {
      const parcel = conveyorCargo(ctx.data, line.id);
      add('Cargo', parcel ? item(parcel.item) : 'Empty');
      if (parcel) add('Leg', parcel.leg + 1 + ' / ' + parcel.path.length);
    } else {
      add('At pickup', String(count));
      add('Free slots', String(room));
    }
    add('Keep here', String(line.reserve));
    add('Speed', line.fast ? 'Fast' : 'Standard');
  } else if (gasPipe(line)) {
    add('Fluid', gases[line.item].symbol);
    if (a.blueprintId !== 'pipe_joint_01') add('At pickup', String(count));
    if (b.blueprintId !== 'pipe_joint_01') add('Free slots', String(room));
  } else if (line.kind === 'pipe') {
    result.title = 'Water pipe';
    for (const site of signal.reverse ? [b, a] : [a, b]) {
      const c = ctx.circuits.get(site.id);
      add(
        (site.id === (signal.reverse ? b : a).id ? 'A · ' : 'B · ') +
          (site.blueprintId === TANK ? 'Tank' : 'Clients'),
        site.blueprintId === TANK
          ? (ctx.stored[site.id] ?? 0).toFixed(1) + ' / ' + tankCapacity(site) + ' L'
          : String(c?.clients ?? 0)
      );
    }
  } else {
    if (ctx.wireKw) add('Branch', Number((ctx.wireKw.get(line.id) ?? 0).toFixed(2)) + ' kW');
    add('Grid supply', Math.round(ctx.efficiency * 100) + '%');
    if (dst?.meter)
      add('Factory battery', Math.round((100 * dst.meter.chargeKwh) / BATTERY_KWH) + '%');
    else add('Cable', signal.state === 'running' ? 'Live' : 'Off');
  }
  const closed = [line.from, line.to].some(
    (id) => ctx.data.recovery?.['building:' + id]?.phase === 'reserved'
  );
  if (closed) return result;
  const stopped = [a, b].find((s) => ctx.disabled[s.id]);
  if (line.paused) result.quick = { kind: 'resume', label: 'Resume line' };
  else if (stopped)
    result.quick = {
      kind: 'enable',
      id: stopped.id,
      label: stopped === a ? 'Enable source' : 'Enable receiver',
    };
  else if (signal.state === 'blocked') {
    if (
      line.kind === 'belt' &&
      !line.auto &&
      count > 0 &&
      count <= line.reserve &&
      room > 0 &&
      signal.heldByReserve
    ) {
      result.quick = {
        kind: 'reserve',
        keep: count - 1,
        label: 'Keep ' + (count - 1) + ' at pickup',
      };
    } else if (signal.follow)
      result.quick = {
        kind: 'manage',
        id: signal.follow,
        label: signal.follow === a.id ? 'Check source' : 'Check receiver',
      };
  } else result.quick = { kind: 'pause', label: 'Pause line' };
  return result;
}

export function factoryPort(bays: ProductionUnit['bays'], index: number) {
  const bay = bays?.[index];
  return bay ? index + 1 + ' · ' + bayCatalog[bay.kind].name : 'Shared buffer';
}
export function floorReadout(
  unit: ProductionUnit,
  belt: FactoryBelt,
  disabled: boolean
): Connection {
  const { from, to, cargo } = belt,
    source = unit.bays?.[from],
    dest = unit.bays?.[to];
  const count = dest?.received?.[belt.item] ?? 0;
  const reading: Reading = {
    state: 'ready',
    label: 'Waiting for ' + item(belt.item),
    detail: source?.status || 'Supply the shared buffer.',
    progress: cargo?.progress,
  };
  const result: Connection = {
    title: item(belt.item) + ' · Internal belt',
    endpoints: factoryPort(unit.bays, from) + ' → ' + factoryPort(unit.bays, to),
    reading,
    edit: 'Edit floor',
    stats: [
      { label: 'On belt', value: String(cargo?.quantity ?? 0) },
      {
        label: dest ? 'At inlet' : 'In buffer',
        value: dest
          ? count + ' / ' + inletLimit(dest, belt.item)
          : String(unit.stock[belt.item] ?? 0),
      },
    ],
  };
  const show = (state: Reading['state'], label: string, detail: string) =>
    Object.assign(reading, { state, label, detail });
  if (disabled) show('paused', 'Factory on standby', 'Enable the factory to restart the floor.');
  else if (belt.off) {
    show('paused', 'Belt off', 'Restart to move the next load.');
    result.quick = { kind: 'belt', label: 'Resume belt' };
  } else if (belt.merge?.weight === 0 || (!cargo && belt.split?.weight === 0))
    show('paused', 'Branch closed', 'Raise the share in factory routing.');
  else if (!unit.meter?.runningBelts.includes(beltKey(belt)))
    show('blocked', 'No belt power', 'Check the supply cable and factory battery.');
  else if (dest?.off || (source?.off && !cargo)) {
    const index = dest?.off ? to : from;
    show('paused', 'Bay ' + (index + 1) + ' off', 'Restart the machine to continue.');
    result.quick = { kind: 'bay', index, label: 'Enable bay ' + (index + 1) };
  } else if (cargo?.progress === 1)
    show(
      'blocked',
      'Inlet full',
      dest?.batches
        ? dest.status || 'Waiting for the next batch.'
        : 'Queue a recipe in bay ' + (to + 1) + '.'
    );
  else if (cargo)
    show(
      'running',
      cargo.quantity + ' ' + item(belt.item) + ' in transit',
      'Delivering to ' + factoryPort(unit.bays, to)
    );
  else if (source && !source.batches)
    show('ready', 'No source order', 'Queue a recipe in bay ' + (from + 1) + '.');
  if (!disabled && !result.quick && reading.state !== 'blocked')
    result.quick = { kind: 'belt', label: 'Pause belt' };
  return result;
}
