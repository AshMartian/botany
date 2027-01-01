import { FLOODLIGHT } from '@/models/building/FloodlightSpec';
import { METHANE_GENERATOR, methaneStatus, methanePowerKw } from './MethaneGenerator';
import { conveyorCargo, conveyorSites, networkSpan } from './ConveyorNetwork';
import { conveyorSeconds } from './ConveyorRouting';
import { recoverSoil } from './RegolithRecovery';
import { cycleSeconds } from './ProcessorQueue';
import { automationCapability } from './MachineAutomation';
import { autoBeltWait, beltItem } from './TransferFlow';
import { beltSourceAvailable } from './BeltSource';
import { waterHubStatus } from './WaterPresentation';
import { foodStage } from './Freshness';
import { DIGESTER, DIGEST_SECONDS, digesterFeed, digesterStatus } from './Digester';
import { atmosphericProcess } from './AtmosphericProcessing';
import { outputPaths } from './FactoryFlow';
import { acceptsLoad } from './FactoryJunctions';
import { gasPipe, gases } from './PipeMedia';
import { planetIndustry, TARGET_MET } from './PlanetIndustry';
import { AWAIT_NUTRIENTS, LAB, DOME, MAT, COMPOSTER, COMPOST_SECONDS, GLASSHOUSE } from '../biology/Biosphere';
import { POWERPACK, powerpackModules } from './Powerpack';
import { beltKey, isModular } from './FactoryEnergy';
import { CraftingRegistry, recipeOutputs } from '@/models/building/CraftingRecipe';
import { wiredSites, beltSpeed, BELT_TRAVEL, type SiteLine } from '@/models/building/SitePlan';
import { getItemDisplayName as item } from '@/models/inventory/ItemIconRegistry';
import { getMachineDemandKw, getMachineGenerationKw, MachineRegistry } from './MachineSDK';
import {
  bufferCapacity,
  usedCapacity,
  recipeInputs,
  type ProductionState,
  type ProductionSite,
  type ProductionUnit,
} from './Production';
import { FARM, PIPE, TANK, type Circuit } from './Irrigation';
import { tankCapacity } from '@/models/building/StructureUpgrades';
import { ROVER_BATTERY_WH } from './ServiceJobs';
import { waterSpans } from './WaterSpans';

export type Signal = 'running' | 'blocked' | 'ready' | 'paused';
export interface MissingInput {
  itemId: string;
  /** A continuous supply fault (for example, a dry pipe) has no batch size. */
  quantity?: number;
  alternative?: boolean;
}
export interface Reading {
  state: Signal;
  label: string;
  /** Short form when the resource is already named by the connection. */
  compact?: { label: string; detail: string };
  detail: string;
  progress?: number;
  /** Single pack deposit offered on foot. */
  need?: { itemId: string; quantity: number };
  /** Display-only when more than one input is short or the supply is routed. */
  missing?: MissingInput[];
  // Follow an upstream supplier, downstream buffer or a stopped port.
  follow?: string;
  heldByReserve?: boolean;
}
export function missingInputs(signal: Reading) {
  if (signal.state !== 'blocked') return;
  return signal.missing ?? (signal.need && [signal.need]);
}
export interface RouteReading extends Reading {
  /** Signed visual travel per second. For conveyors this is the powered production rate. */
  speed: number;
  reverse: boolean;
}
const reading = (
  state: Signal,
  label: string,
  detail: string,
  follow?: string,
  progress?: number
): Reading => ({ state, label, detail, follow, progress });
const blocked = (label: string, detail: string, follow?: string, resource?: string) => {
  const result = reading('blocked', label, detail, follow);
  if (resource) result.missing = [{ itemId: resource }];
  return result;
};
const power = () => blocked('No grid power', 'Enable a generator or reduce demand on the grid.');
const rate = (n: number) => Number(n.toFixed(2)) + ' L/min';
type Order = Pick<ProductionUnit, 'recipeId' | 'batches' | 'status' | 'progress'>;

export interface FlowContext {
  sites: readonly ProductionSite[];
  data: ProductionState;
  circuits: ReadonlyMap<string, Circuit>;
  stored: Record<string, number>;
  disabled: Record<string, boolean>;
  scheduledOff?: ReadonlySet<string>;
  efficiency: number;
  wireKw?: ReadonlyMap<string, number>;
  growLights?: ReadonlyMap<string, { demandKw: number; idle?: 'Lights off' }>;
  generationKw?: ReadonlyMap<string, number>;
  batteryKw?: ReadonlyMap<string, number>;
  siteEfficiency?: ReadonlyMap<string, number>;
  level: number;
}

// Only physical freight counts here. A planned pickup can still change.
function incomingFreight(
  data: ProductionState,
  disabled: Record<string, boolean>,
  destination: string,
  resource: string,
  reserve = 0
): Reading | undefined {
  for (const [id, u] of Object.entries(data.units)) {
    if (
      u.destinationId !== destination ||
      !u.cargo ||
      u.cargo.itemId !== resource ||
      u.cargo.quantity <= reserve ||
      disabled[id] ||
      u.service ||
      (u.energyWh ?? 1) <= 0 ||
      data.recovery?.['building:' + id]?.phase === 'reserved' ||
      /held|missing|blocked|unavailable|unloaded|paused|exceeds|obstruct/i.test(u.status ?? '')
    )
      continue;
    const load = u.cargo.quantity + ' ' + item(resource);
    return reading('ready', 'Incoming ' + load, 'Terr-D is delivering ' + load + '.', id);
  }
}

// Both the moving scene markers and the inspection labels use this verdict.
// A committed transfer can leave the source at its reserve even while the last tick says Moving.
export function readRoute(
  l: SiteLine,
  {
    all,
    disabled,
    links,
    data,
    efficiency,
    circuits,
    water,
  }: {
    all: ReadonlyMap<string, ProductionSite>;
    disabled: Record<string, boolean>;
    links: ReadonlySet<string>;
    data: ProductionState;
    efficiency: number;
    circuits: ReadonlyMap<string, Circuit>;
    water: ReturnType<typeof waterSpans>;
  }
): Reading {
  if (l.paused) {
    const auto = l.kind === 'pipe' && !gasPipe(l) ? water(l.from, l.to) : 0;
    if (auto)
      return reading(
        'paused',
        'Paused · Hose ' + rate(Math.abs(auto)),
        'An automatic hose still carries water between these ports.'
      );
    return reading('paused', 'Paused', 'Resume this line to restore its connection.');
  }
  const dest = all.get(l.to);
  if (!dest || !all.has(l.from)) return blocked('Port missing', 'Choose a new endpoint.');
  for (const id of [l.from, l.to]) {
    if (data.recovery?.['building:' + id]?.phase === 'reserved')
      return blocked('Port closing', 'Finish or cancel dismantling.', id);
    if (disabled[id])
      return blocked(
        id === l.from ? 'Source off' : 'Destination off',
        'Enable the stopped endpoint.',
        id
      );
  }
  if (l.kind === 'wire')
    return links.has(l.from)
      ? reading('running', 'Live', 'Connected to a generator or charged reserve.')
      : blocked('No supply', 'Connect a generator or charge the upstream reserve.', l.from);
  if (gasPipe(l)) {
    if (l.status === 'Waiting for priority' || l.status === 'Outlet closed')
      return reading('ready', l.status, 'Adjust the gas split.', l.from);
    const gas = gases[l.item].name;
    return l.drive && (l.status === 'Moving' || l.status === 'Moving reverse')
      ? reading(
          'running',
          gas + ' · ' + Number(((l.drive * 60) / BELT_TRAVEL).toFixed(2)) + '/min',
          'From source stock to receiving buffer.',
          l.status === 'Moving reverse' ? l.from : l.to
        )
      : blocked(
          gas + ' · ' + (l.status ?? 'Starting'),
          'Supply this gas and leave room at the destination.',
          l.status === 'Destination full' ? l.to : l.from,
          l.status === 'Waiting for ' + l.item || l.status === 'Waiting for stock'
            ? l.item
            : undefined
        );
  }
  if (l.kind === 'pipe') {
    if (l.status === 'Fed 1 L' || l.status === 'Fed 1 L reverse')
      return reading(
        'running',
        'Fed 1 L',
        'Transferred to the refinery buffer.',
        l.status === 'Fed 1 L reverse' ? l.from : l.to
      );
    if (dest.blueprintId === 'refinery_01') {
      if (l.status === 'No connected tank' || l.status === 'No connected water source')
        return blocked(
          l.status,
          'Connect and enable an extractor or tank through open water pipes.',
          l.from
        );
      if (l.status === 'Need 1 L')
        return blocked(l.status, 'Check the water supply and its reserve.', l.from, 'water');
      if (l.status === 'Buffer full') return blocked(l.status, 'Clear a slot for Water.', l.to);
      if (l.status === 'Save failed')
        return blocked(l.status, 'Free browser storage to resume.', l.to);
      if (l.status === 'Outlet closed')
        return reading('ready', l.status, 'Adjust the water split.', l.from);
      return reading(
        'ready',
        l.status ?? 'On demand',
        'Water fills automatically for wet refining. Ore needs no water.',
        l.to
      );
    }
    const flow = water(l.from, l.to);
    if (flow)
      return reading(
        'running',
        rate(Math.abs(flow)),
        flow > 0
          ? 'Water is moving to the destination.'
          : 'Water is moving back toward the first port.',
        flow > 0 ? l.to : l.from
      );
    for (const id of [l.from, l.to]) {
      const c = circuits.get(id);
      if (c && /Dry|No |offline/.test(c.status))
        return blocked(
          c.status,
          'Check the water source, power and inlet.',
          id,
          c.status === 'No water' ? 'water' : undefined
        );
    }
    return reading(
      'ready',
      'No flow',
      'No water is crossing this span. Check demand and other connections.'
    );
  }
  const receiverReason = automationCapability(dest.blueprintId).reason(dest, data.units[dest.id]);
  if (receiverReason)
    return reading(
      'ready',
      receiverReason,
      'Supplies are held at the source until conditions change.'
    );
  const from = all.get(l.from);
  const availability =
    (from &&
      automationCapability(from.blueprintId).availability(
        from,
        data.units[from.id],
        data,
        'source'
      )) ??
    automationCapability(dest.blueprintId).availability(
      dest,
      data.units[dest.id],
      data,
      'destination'
    );
  if (availability) return blocked(availability, 'Check the connected structure.', l.to);
  const payer = isModular(all.get(l.from)) ? l.from : isModular(dest) ? l.to : null;
  if (payer) {
    if (!data.units[payer]?.meter?.runningLines.includes(l.id))
      return blocked('Belt unpowered', 'Check the factory battery and supply cable.', payer);
  } else if (!efficiency) return power();
  if (networkSpan(data, l)) {
    const parcel = conveyorCargo(data, l.id);
    if (parcel && l.drive && l.status === 'Moving')
      return reading(
        'running',
        item(parcel.item),
        'Leg ' +
          (parcel.leg + 1) +
          ' of ' +
          parcel.path.length +
          ' · ' +
          Math.round(parcel.progress * 100) +
          '%',
        parcel.to,
        parcel.progress
      );
    if (parcel)
      return blocked(l.status || 'Held', item(parcel.item) + ' held for the receiver.', parcel.to);
    return reading(
      'ready',
      l.status === 'Moving' ? 'Ready' : l.status || 'Waiting for demand',
      conveyorWaitDetail(l.status)
    );
  }
  const selectedItem = beltItem(data, l, dest, all.get(l.from), undefined, all);
  const stock = l.auto
    ? Object.entries(data.units[l.from]?.stock ?? {})
        .filter(([id]) => automationCapability(dest.blueprintId).accepts(id))
        .reduce(
          (sum, [id]) => sum + beltSourceAvailable(all.get(l.from), data.units[l.from], id),
          0
        )
    : (data.units[l.from]?.stock[l.item] ?? 0);
  const destSize = data.units[l.to] ? usedCapacity(data.units[l.to]) : 0;
  if (destSize >= bufferCapacity(dest.blueprintId))
    return blocked(
      'Destination full',
      'Take items from the receiving buffer or add an output route.',
      l.to
    );
  if (l.auto && !selectedItem) {
    const wait = autoBeltWait(data, l, dest, all.get(l.from));
    return reading(
      'ready',
      wait.label,
      wait.detail,
      [
        'No work queued',
        'Orders paused',
        'No demand for this stock',
        'Inputs supplied',
        'Inputs en route',
      ].includes(wait.label)
        ? l.to
        : l.from
    );
  }
  if (!l.auto && stock <= l.reserve) {
    const inbound = incomingFreight(data, disabled, l.from, l.item, l.reserve - stock);
    if (inbound) return inbound;
    const source = data.units[l.from];
    if (
      stock === l.reserve &&
      source?.status === 'Collecting ' + l.item &&
      stock < bufferCapacity(all.get(l.from)?.blueprintId ?? '')
    )
      return {
        ...reading(
          'ready',
          'Collecting ' + item(l.item),
          'Waiting for the next extraction · ' + l.reserve + ' reserved',
          l.from
        ),
        compact: { label: 'Collecting', detail: 'Waiting for the next extraction' },
      };
    const target = data.units[l.to];
    if (
      !l.reserve &&
      (dest.blueprintId === 'industrial_factory_01' ||
        dest.blueprintId === 'replicator_01' ||
        dest.blueprintId === 'refinery_01') &&
      !target?.batches &&
      !target?.bays?.some((bay) => bay?.batches)
    )
      return reading(
        'ready',
        'Idle',
        'No incoming stock or active recipe at this processor.',
        l.from
      );
    const why = l.reserve
      ? 'Keeping ' + l.reserve + ' at pickup. Lower the reserve or supply more.'
      : 'Supply ' + item(l.item) + ' at the pickup buffer.';
    return {
      ...blocked(
        l.reserve ? 'Reserve ' + l.reserve : 'No ' + item(l.item),
        why,
        l.from,
        l.reserve ? undefined : l.item
      ),
      heldByReserve: l.reserve > 0,
    };
  }
  if (l.status === 'Waiting for priority' || l.status === 'Outlet closed')
    return reading('ready', l.status, 'Adjust split at pickup.', l.from);
  if (
    [
      'Stock reserved for work',
      'Stock held at pickup',
      'Inputs en route',
      'Inputs supplied',
      'No work queued',
      'Orders paused',
      'No demand for this stock',
    ].includes(l.status ?? '')
  )
    return reading('ready', l.status!, conveyorWaitDetail(l.status), l.from);
  if (l.status !== 'Moving')
    return reading(
      'ready',
      'Starting',
      'Ports have stock and space. Waiting for the next powered tick.'
    );
  const seconds = BELT_TRAVEL / (l.drive || beltSpeed(l, payer ? 1 : efficiency));
  return reading(
    'running',
    '1 per ' + Number(seconds.toFixed(1)) + ' s',
    stock +
      (l.auto
        ? ' items at pickup'
        : ' ' + item(l.item) + ' at pickup · ' + l.reserve + ' reserved'),
    l.to,
    l.progress / BELT_TRAVEL
  );
}

/** Read the same committed stocks, orders, links and power limits as the simulation. */
export function automationFlow({
  sites,
  data,
  circuits,
  stored,
  disabled,
  scheduledOff,
  efficiency,
  wireKw,
  generationKw,
  growLights,
  batteryKw,
  siteEfficiency,
  level,
}: FlowContext) {
  const all = new Map(sites.map((s) => [s.id, s])),
    lines = data.lines ?? [],
    noSupply = generationKw
      ? Object.fromEntries([...generationKw].filter(([, kw]) => !kw).map(([id]) => [id, true]))
      : {},
    links = wiredSites(
      sites,
      { ...disabled, ...noSupply },
      lines,
      (id) =>
        (data.units[id]?.reserveKwh ?? 0) > 0 &&
        data.recovery?.['building:' + id]?.phase !== 'reserved'
    );
  for (const s of conveyorSites(data, { x: 0, z: 0 })) if (!all.has(s.id)) all.set(s.id, s);
  const water = waterSpans(circuits);
  const throughput = new Map<string, number>();
  for (const [id, route] of circuits)
    for (const target of route.links) {
      const flow = water(id, target.id),
        from = flow > 0 ? id : target.id;
      throughput.set(from, (throughput.get(from) ?? 0) + Math.abs(flow));
    }
  const reserved = (id: string) => data.recovery?.['building:' + id]?.phase === 'reserved';
  const lineReadings = new Map<string, RouteReading>(),
    machines = new Map<string, Reading>();
  const context = { all, disabled, links, data, efficiency, circuits, water };
  for (const l of lines) {
    let signal = readRoute(l, context);
    if (l.kind === 'wire' && wireKw && signal.state === 'running') {
      const kw = wireKw.get(l.id) ?? 0;
      signal = reading(
        kw > 1e-8 ? 'running' : 'ready',
        Number(kw.toFixed(2)) + ' kW',
        kw > 1e-8
          ? 'Power delivered to connected loads.'
          : l.split?.weight === 0
            ? 'Outlet closed. Adjust split.'
            : 'Live wire with no draw.'
      );
    }
    const flow = l.kind === 'pipe' && signal.state === 'running' ? water(l.from, l.to) : 0;
    const dedicated = isModular(all.get(l.from)) || isModular(all.get(l.to));
    const speed =
      signal.state !== 'running'
        ? 0
        : gasPipe(l)
          ? ((l.status === 'Moving reverse' ? -1 : 1) * (l.drive ?? 0)) / BELT_TRAVEL
          : l.kind === 'pipe'
            ? (l.status === 'Fed 1 L reverse' ? -1 : l.status === 'Fed 1 L' ? 1 : Math.sign(flow)) *
              0.32
            : l.kind === 'wire'
              ? 0.48
              : (l.drive ?? beltSpeed(l, dedicated ? 1 : efficiency)) /
                (networkSpan(data, l) ? conveyorSeconds(l) : BELT_TRAVEL);
    lineReadings.set(l.id, {
      ...signal,
      speed,
      reverse: l.status === 'Fed 1 L reverse' || l.status === 'Moving reverse' || flow < 0,
    });
  }
  function machine(s: ProductionSite): Reading | undefined {
    const { id, blueprintId: type } = s,
      unit = data.units[id],
      status = unit?.status ?? '',
      circuit = circuits.get(id),
      c = circuit && {
        ...circuit,
        status: waterHubStatus(id, type, circuit, data.lines) ?? circuit.status,
      };
    const spec = MachineRegistry.get(type);
    if (!disabled[id] && type !== TANK && type !== PIPE && siteEfficiency?.get(id) === 0)
      return blocked('No allocation', 'Check upstream power split and priority.');
    const demand = spec ? getMachineDemandKw(spec) : 0,
      rated = spec ? getMachineGenerationKw(spec) : 0,
      generation =
        generationKw?.get(id) ??
        (type === METHANE_GENERATOR.host ? methanePowerKw(unit, 1, false) : rated);
    if (reserved(id))
      return reading('paused', 'Dismantling', 'Finish or cancel dismantling in the console.');
    if (scheduledOff?.has(id))
      return reading('paused', 'Outside active hours', 'Change active hours in Manage.');
    if (disabled[id]) return reading('paused', 'Standby', 'Enable this station to resume work.');
    if (type === FLOODLIGHT.id) {
      const lamp = growLights?.get(id);
      if (lamp?.idle === 'Lights off')
        return reading('paused', lamp.idle, 'Set brightness and choose an operating mode.');
      if (lamp?.demandKw === 0)
        return reading('ready', 'Daylight', 'Switches on automatically at dusk.');
      const supply = siteEfficiency?.get(id) ?? efficiency;
      if (!supply) return blocked('No power', 'Charge a Powerpack or restore grid supply.');
      const kw = lamp?.demandKw ?? demand;
      return reading('running', 'Floodlight', +(kw * supply).toFixed(2) + ' kW supplied');
    }
    if (type === FARM && data.soy) {
      if (!data.soy[id]?.planted) return reading('ready', 'Sow soy', 'Open the garden to plant.');
      if (c?.status === 'Buffer full' || c?.status === 'Pantry full')
        return blocked(
          'Buffer full',
          unit?.stock.spoiled_food
            ? 'Route waste to a Bio Digester.'
            : 'Take food or connect a belt.'
        );
    }
    if (generation)
      return reading(
        'running',
        '+' + Number(generation.toFixed(2)) + ' kW',
        'Supplying the shared power grid.'
      );
    if (type === METHANE_GENERATOR.host)
      return blocked(methaneStatus(unit), 'Load Methane and Oxygen or connect both gas pipes.');
    if (type === 'solar_array_01')
      return reading('ready', 'No solar output', 'Check the array or use stored power, wind or methane.');
    if (type === 'wind_turbine_01')
      return reading('ready', 'Calm wind', 'Output resumes above 3 m/s.');
    if (type === POWERPACK.host) {
      const kw = batteryKw?.get(id) ?? 0;
      const fraction = (unit?.reserveKwh ?? 0) / (POWERPACK.capacityKwh * powerpackModules(unit));
      const flow = Math.abs(kw) > 1e-8;
      return reading(
        flow ? 'running' : 'ready',
        flow
          ? (kw > 0 ? 'Supplying ' : 'Charging ') + Number(Math.abs(kw).toFixed(2)) + ' kW'
          : fraction >= 1
            ? 'Full'
            : fraction
              ? 'Ready'
              : 'Waiting for surplus',
        Math.round(fraction * 100) + '% stored · Wire to a factory for motor backup.',
        undefined,
        fraction
      );
    }
    if (type === 'power_pylon_01')
      return links.has(id)
        ? reading('running', 'Relay live', 'Connected to a generator or charged reserve.')
        : blocked('Unpowered relay', 'Wire the pylon to a generator.');
    if (/away|region inactive|outside loaded|out of region/i.test(status))
      return reading('paused', 'Away', status);
    if (
      !(siteEfficiency?.get(id) ?? efficiency) &&
      demand &&
      type !== 'replicator_01' &&
      type !== 'refinery_01' &&
      !isModular(s)
    )
      return power();
    if (c) {
      const storage =
        type === TANK ? (stored[id] ?? 0).toFixed(1) + ' / ' + tankCapacity(s) + ' L · ' : '';
      if (/No |offline|Dry/.test(c.status))
        return blocked(
          c.status,
          storage +
            (c.status === 'Dry lens'
              ? 'Relocate the pump to fresh ice.'
              : 'Check power, the water source and selected inlet.'),
          c.source?.id,
          c.status === 'No water' ? 'water' : undefined
        );
      const flow = type === PIPE ? (throughput.get(id) ?? 0) : c.litresPerMinute;
      return reading(
        flow || c.status === 'Supplying refinery' ? 'running' : 'ready',
        flow ? rate(flow) : type === TANK ? (stored[id] ?? 0).toFixed(1) + ' L' : c.status,
        storage + (flow && c.status === 'Idle' ? 'Supplying storage' : c.status)
      );
    }
    const used = unit ? usedCapacity(unit) : 0,
      capacity = bufferCapacity(type),
      space = used + ' / ' + capacity;
    // Grid-powered biology stations stop at partial supply. A saved pause
    // message cannot distinguish this from a switch the player turned off.
    if (
      (type === LAB || type === GLASSHOUSE || type === COMPOSTER) &&
      (siteEfficiency?.get(id) ?? efficiency) < 1 &&
      status.startsWith('Paused')
    )
      return blocked('Full power required', 'Add generation or reduce power demand.');
    if (type === LAB) {
      const work = data.biology?.research ?? 0;
      return reading(
        work === 96
          ? 'ready'
          : /Waiting|Raise|Grow|Free|Paused/.test(status)
            ? 'blocked'
            : 'running',
        work + ' / 96 research',
        status || 'Awaiting staff',
        undefined,
        work / 96
      );
    }
    if (type === MAT || type === DOME || type === GLASSHOUSE) {
      const h = data.biology?.beds[id];
      if (type === DOME && h?.health === 0)
        return blocked('Dome lost', 'Dismantle and plant a fresh spore.');
      const unfed = !unit?.stock.soil && (type === GLASSHOUSE || !unit?.stock.water);
      const soil = { itemId: 'soil', quantity: 1 };
      const nutrients = () =>
        type === GLASSHOUSE ? [soil] : [soil, { itemId: 'water', quantity: 1, alternative: true }];
      if (type === DOME && h?.growth === 1 && !h.nutrients && unfed) {
        const health = h.health ?? 1;
        return {
          ...blocked(
            'Need 1 Soil',
            Math.ceil(health * 100) +
              '% health · Feed by hand or belt.' +
              (h.pods ? ' ' + h.pods + ' ripe pods.' : '')
          ),
          progress: health,
          need: soil,
          missing: nutrients(),
        };
      }
      const patch = data.biology?.patches[id];
      const value =
        type === MAT
          ? patch?.quality
          : type === DOME && (h?.growth ?? 0) < 1
            ? h?.growth
            : h?.forest;
      const label =
        type === MAT
          ? ' soil quality'
          : type === DOME && (h?.growth ?? 0) < 1
            ? ' membrane'
            : ' forest';
      const detail = h?.pods ? h.pods + ' ripe · ' + status : status;
      const progress = Math.floor((value ?? 0) * 100) + '%' + label;
      if (
        unfed &&
        h &&
        !h.pods &&
        !h.nutrients &&
        value !== 1 &&
        (status === 'Feed soil or water' || status === 'Add soil for plant growth')
      )
        return { ...blocked('Need 1 Soil', progress), progress: value, missing: nutrients() };
      return reading(
        h?.pods || value === 1
          ? 'ready'
          : h?.nutrients || (type === DOME && h?.growth !== 1)
            ? 'running'
            : 'blocked',
        progress,
        detail,
        undefined,
        value
      );
    }
    if (['freezer_01', 'restaurant_01', 'grocery_01'].includes(type)) {
      const food = unit?.stock.food ?? 0;
      const spoiled = unit?.stock.spoiled_food ?? 0;
      if (spoiled && (!food || used >= capacity))
        return blocked(spoiled + ' spoiled', 'Route waste to a Bio Digester.');
      if (!food)
        return {
          ...blocked('Need food', 'Connect a belt or load from pack.'),
          need: { itemId: 'food', quantity: 1 },
        };
      const cold = type === 'freezer_01';
      const stage = cold
        ? (siteEfficiency?.get(id) ?? efficiency) >= 1
          ? 'Frozen'
          : 'Thawing'
        : foodStage(unit) || 'Fresh';
      return reading('ready', food + ' / ' + capacity + ' food', stage, undefined, used / capacity);
    }
    if (type === DIGESTER) {
      const stock = unit?.stock ?? {};
      const progress = (unit?.progress ?? 0) / DIGEST_SECONDS;
      const feed = digesterFeed(stock);
      if (feed && stock.water)
        return reading(
          'running',
          digesterStatus(stock),
          'Methane + nutrients',
          undefined,
          progress
        );
      const missing: MissingInput[] = [];
      if (!stock.water) missing.push({ itemId: 'water', quantity: 1 });
      if (!feed)
        missing.push(
          { itemId: 'spoiled_food', quantity: 1 },
          { itemId: 'biomass', quantity: 1, alternative: true }
        );
      const load = digesterStatus(stock);
      if (stock.nutrients || stock.methane) {
        const products = [
          stock.nutrients && stock.nutrients + ' nutrients',
          stock.methane && stock.methane + ' methane',
        ];
        return reading('ready', products.filter(Boolean).join(' · '), load, undefined, progress);
      }
      return {
        ...blocked(load, 'Supply by belt or pack.'),
        progress,
        need: { itemId: stock.water ? 'spoiled_food' : 'water', quantity: 1 },
        missing,
      };
    }
    if (type === COMPOSTER) {
      const soil = (unit?.stock.soil ?? 0) + (unit?.stock.enriched_soil ?? 0);
      const r = reading(
        soil ? 'ready' : status === 'Reclaiming soil' ? 'running' : 'blocked',
        soil + ' soil ready',
        status,
        undefined,
        (unit?.progress ?? 0) / COMPOST_SECONDS
      );
      if (r.state === 'blocked' && !unit?.stock.regolith) {
        r.need = { itemId: 'regolith', quantity: 1 };
        r.label = 'Need 1 Regolith';
        r.detail = 'Load from your pack or connect a feed conveyor.';
      } else if (r.state === 'blocked' && status === AWAIT_NUTRIENTS) {
        r.label = status;
        r.detail = 'Pause the nutrient belt to use habitat waste.';
        r.need = { itemId: 'nutrients', quantity: 1 };
      } else if (
        r.state === 'blocked' &&
        !unit?.stock.nutrients &&
        !unit?.stock.biomass &&
        (data.biology?.waste ?? 0) < 1
      ) {
        r.label = 'Load nutrients or biomass';
        r.detail = 'Nutrients yield 2 enriched soil. Biomass or waste yields 1.';
        r.need = { itemId: 'nutrients', quantity: 1 };
        r.missing = [r.need, { itemId: 'biomass', quantity: 1, alternative: true }];
      }
      return r;
    }
    if (type === 'storage_depot_01')
      return reading(
        used >= capacity ? 'blocked' : 'ready',
        space + ' items',
        used >= capacity
          ? 'Make room for deliveries.'
          : 'Stored items are available for transfers and construction.',
        undefined,
        used / capacity
      );
    if (type === 'replicator_01' || type === 'refinery_01' || type === 'industrial_factory_01') {
      if (/needs recovery/.test(status))
        return blocked(status, 'Check the factory layout in the console.');
      if (unit?.queueSlot === -1)
        return reading('paused', 'Orders paused', 'Open the Replicator queue to resume an order.');
      const goal = unit?.goal;
      if (
        (goal?.remaining || goal?.storage) &&
        goal.status &&
        (!unit.batches || unit.supplyFor === id)
      ) {
        if (goal.blocked) return blocked('Goal blocked', goal.status);
        if (
          goal.storage &&
          !goal.remaining &&
          !goal.routes.some((route) => route.from === id && route.amount > 0)
        )
          return reading('ready', 'Stocked', goal.status);
        return reading('running', 'Goal active', goal.status);
      }
      // Bay orders share a buffer. Allocate in slot order, on a private copy,
      // so two bays cannot both claim the same inputs.
      const available = { ...unit?.stock };
      const inspectOrder = (order: Order, index?: number): Reading => {
        const bay = index === undefined ? null : unit?.bays?.[index];
        if (bay && index !== undefined) {
          if (bay.off) return blocked('Powered off', 'Switch the machine on to resume.');
          if (unit?.meter && !unit.meter.powered.includes(index))
            return blocked(
              'Power deficit',
              unit.meter.connected
                ? 'Disconnect idle loads or cable another generator.'
                : 'Wire a generator to the factory or a relay.'
            );
        }
        const recipe = order.recipeId && CraftingRegistry.getById(order.recipeId);
        if (!recipe || !order.batches)
          return reading(
            'ready',
            order.status === 'Batch order complete' ? 'Order complete' : 'No order',
            space + ' items · Select a recipe and save a batch count.'
          );
        const outputs = recoverSoil(recipe.id, unit?.residue)?.outputs ?? recipeOutputs(recipe);
        if (unit && index !== undefined)
          for (const id of Object.keys(outputs))
            if (outputPaths(unit, index, id)?.length === 0)
              return blocked(
                'Output queued',
                'Clear the ' + item(id) + ' receiving machine or resume its conveyor.'
              );
        if ((recipe.level ?? 1) > level)
          return blocked(
            'Level ' + recipe.level + ' required',
            'Choose a recipe available at your colony level.'
          );
        const inputs = Object.entries(recipeInputs(recipe.id));
        // An attached inlet draws from its own bin. Only free inputs can use
        // the shared stock remaining after earlier bays have claimed a batch.
        const missing = inputs.flatMap(([itemId, cost]) => {
          const linked = unit?.belts?.some((b) => b.to === index && b.item === itemId);
          const quantity = cost - ((linked ? bay?.received : available)?.[itemId] ?? 0);
          return quantity > 0 ? [{ itemId, quantity }] : [];
        });
        if (missing.length) {
          const { itemId: resource, quantity: short } = missing[0];
          const feeds = unit?.belts?.filter((b) => b.to === index && b.item === resource) ?? [];
          const live = feeds.filter(
            (b) =>
              !b.off &&
              (b.cargo ? b.merge?.weight !== 0 : acceptsLoad(b)) &&
              (!unit?.meter || unit.meter.runningBelts.includes(beltKey(b)))
          );
          const inlet =
            live.find((b) => b.cargo) ?? live.find((b) => b.from === -1) ?? live[0] ?? feeds[0];
          if (inlet) {
            const powerLost = unit?.meter && !unit.meter.runningBelts.includes(beltKey(inlet));
            if (inlet.off || powerLost)
              return blocked(
                inlet.off ? 'Belt off' : 'Belt unpowered',
                'Restore the conveyor feeding ' + item(resource) + '.'
              );
            if (!live.length && !acceptsLoad(inlet))
              return blocked('Branch closed', 'Raise the belt share above zero.');
            if (inlet.cargo)
              return reading('ready', 'Incoming ' + item(resource), 'Conveyor load in transit.');
            if (inlet.from !== -1)
              return {
                ...blocked(
                  'Awaiting ' + short + ' ' + item(resource),
                  'Check machine ' + (inlet.from + 1) + ' and its supply.'
                ),
                missing,
              };
          }
          const delivery = incomingFreight(data, disabled, id, resource);
          const feed =
            lines.find(
              (l) =>
                l.kind === 'belt' &&
                l.to === id &&
                (l.auto
                  ? (conveyorCargo(data, l.id)?.item ?? beltItem(data, l, s, all.get(l.from))) ===
                    resource
                  : l.item === resource) &&
                lineReadings.get(l.id)?.state === 'running'
            ) ??
            lines.find((l) => l.kind === 'belt' && l.to === id && (l.auto || l.item === resource));
          const route = feed && lineReadings.get(feed.id);
          if (used >= capacity)
            return blocked('Input buffer full', 'Clear space for ' + item(resource) + '.');
          if (delivery) return delivery;
          if (
            route?.state === 'ready' &&
            route.follow &&
            all.get(route.follow)?.blueprintId === 'hauler_01'
          )
            return { ...route, detail: recipe.name + ' · ' + route.detail, follow: feed?.id };
          if (
            route?.state === 'running' &&
            (!feed?.auto ||
              (conveyorCargo(data, feed.id)?.item ??
                beltItem(data, feed, s, all.get(feed.from))) === resource)
          )
            return reading(
              'ready',
              'Incoming ' + item(resource),
              recipe.name + ' · Feed conveyor · ' + route.label,
              feed?.id
            );
          return {
            ...blocked(
              'Need ' + short + ' ' + item(resource),
              recipe.name +
                ' · ' +
                (route
                  ? 'Feed conveyor · ' + route.label
                  : 'Load from your pack or connect a feed conveyor.'),
              feed?.id
            ),
            need: missing[0],
            missing,
          };
        }
        if (
          used -
            inputs.reduce((n, [, q]) => n + q, 0) +
            Object.values(outputs).reduce((n, q) => n + q, 0) >
          capacity
        )
          return blocked('Output full', 'Collect finished stock or connect a conveyor.');
        for (const [resource, q] of inputs)
          if (!unit?.belts?.some((b) => b.to === index && b.item === resource))
            available[resource] -= q;
        const fraction = order.progress / cycleSeconds(order.recipeId);
        return reading(
          'running',
          item(recipe.outputItemId) + ' · ' + Math.floor(fraction * 100) + '%',
          recipe.name +
            ' · ' +
            order.batches +
            (order.batches === 1 ? ' batch left · ' : ' batches left · ') +
            space +
            ' items',
          undefined,
          fraction
        );
      };
      // Older factories only have a top-level order.
      const bays = unit?.bays;
      if (bays || isModular(s)) {
        if (!bays?.some(Boolean))
          return reading(
            'ready',
            'Empty bays',
            'Install a machine in a factory bay to start production.'
          );
        const queue = bays.flatMap((bay, i) =>
          bay?.batches ? [{ slot: i + 1, read: inspectOrder(bay, i) }] : []
        );
        if (!queue.length)
          return reading(
            'ready',
            'No orders',
            space + ' items · Schedule batches on an installed machine.'
          );
        const stopped =
          queue.find((row) => row.read.state === 'blocked') ??
          queue.find((row) => row.read.state !== 'running');
        const summary = queue
          .map(({ slot, read }) => 'Bay ' + slot + ' · ' + read.label)
          .join(' / ');
        if (stopped)
          return {
            ...stopped.read,
            label: 'Bay ' + stopped.slot + ' · ' + stopped.read.label,
            detail: stopped.read.detail + ' · ' + summary,
          };
        return reading(
          'running',
          queue.length + ' running',
          summary,
          undefined,
          queue[0].read.progress
        );
      }
      return unit
        ? inspectOrder(unit)
        : reading('ready', 'No order', 'Choose a recipe and set the batch count.');
    }
    if (type === 'hauler_01') {
      const battery =
        Math.round(((unit?.energyWh ?? ROVER_BATTERY_WH) * 100) / ROVER_BATTERY_WH) + '% battery';
      const load = unit?.cargo
        ? unit.cargo.quantity + ' ' + item(unit.cargo.itemId)
        : unit?.itemId
          ? item(unit.itemId)
          : '';
      const detail = [status, load, battery].filter(Boolean).join(' · ');
      if (
        unit?.autopilot &&
        !unit.sourceId &&
        !unit.service &&
        !unit.cargo &&
        status.startsWith('Autopilot')
      ) {
        return unit.blockedJobs?.length
          ? blocked('Route blocked', detail)
          : reading('ready', 'Autopilot', detail);
      }
      if (
        /empty|blocked|unavailable|held|full|missing|unloaded|not loaded|exceeds|waiting|stopped|obstruct/i.test(
          status
        )
      )
        return blocked(
          status.split(' · ')[0],
          detail,
          /pickup stock/i.test(status)
            ? unit?.sourceId
            : /buffer full/i.test(status)
              ? unit?.destinationId
              : unit?.service?.padId,
          status === 'Waiting for pickup stock' ? unit?.itemId : undefined
        );
      if (
        status.startsWith('Select pickup') &&
        unit?.sourceId &&
        (!all.has(unit.sourceId) || !all.has(unit.destinationId ?? ''))
      )
        return blocked('Stop missing', 'Select a new pickup or delivery buffer.');
      if (!unit?.sourceId && !unit?.service && !unit?.cargo)
        return reading('ready', 'No route', 'Choose pickup, delivery and cargo. ' + battery);
      return reading(
        'running',
        unit.service ? status.split(' · ')[0] : unit.cargo ? load : 'Pickup · ' + load,
        detail,
        unit.cargo ? unit.destinationId : unit.sourceId
      );
    }
    const atmosphere = atmosphericProcess(type);
    if (atmosphere) {
      for (const [resource, q] of Object.entries(atmosphere.inputs)) {
        const quantity = q - (unit?.stock[resource] ?? 0);
        if (quantity > 0)
          return {
            ...blocked(
              'Need ' + quantity + ' ' + item(resource),
              'Deliver by conveyor, Terr-D or Move items.'
            ),
            need: { itemId: resource, quantity },
          };
      }
      const consumed = Object.values(atmosphere.inputs).reduce((n, q) => n + q, 0);
      const made = Object.values(atmosphere.outputs).reduce((n, q) => n + q, 0);
      if (used - consumed + made > capacity)
        return blocked(
          'Output full',
          'Make room for every gas co-product. No water is spent while blocked.'
        );
      return reading(
        'running',
        atmosphere.name,
        (status || 'Atmospheric intake ready') + ' · ' + space + ' items',
        undefined,
        (unit?.progress ?? 0) / atmosphere.seconds
      );
    }
    if (type === 'excavator_01' || type === 'polar_harvester_01') {
      if (used >= capacity)
        return blocked('Output full', 'Route stock to storage or move items to your pack.');
      if (status === 'Goal supplied · waiting at station')
        return reading('ready', 'Goal supplied', status);
      if (/^(Clear the tracks|Load the local terrain|Return to the surveyed vein)/.test(status))
        return blocked('Drill stopped', status);
      if (
        /exhausted|unavailable|blocked|survey|missing|unable|outside|failed|obstruct|protected|unsafe/i.test(
          status
        )
      )
        return blocked(status.split(' · ')[0], status);
      const ore = unit?.oreDepositId && data.ore?.deposits[unit.oreDepositId];
      const output = ore ? ore.itemId : status.startsWith('Collecting ') ? status.slice(11) : '';
      return reading(
        status && !status.startsWith('Paused') ? 'running' : 'ready',
        output ? item(output) + ' · ' + (unit?.stock[output] ?? 0) : status || 'Starting',
        (status ? status.replace(/_/g, ' ') + ' · ' : '') + space + ' items',
        undefined,
        (unit?.progress ?? 0) / (type === 'excavator_01' ? 5 : 10)
      );
    }
    const industry = planetIndustry(type);
    if (industry) {
      if (status === TARGET_MET) return reading('ready', 'Target met', industry.effect);
      const { item: resource, quantity, activity, seconds } = industry;
      const remaining = unit?.planetSeconds ?? 0;
      const stock = unit?.stock[resource] ?? 0;
      if (!remaining && stock < quantity) {
        const delivery = incomingFreight(data, disabled, id, resource);
        if (delivery) return delivery;
        return {
          ...blocked(
            'Need ' + (quantity - stock) + ' ' + item(resource),
            'Connect a belt, send a hauler or load from your pack.'
          ),
          need: { itemId: resource, quantity: quantity - stock },
        };
      }
      return reading(
        remaining ? 'running' : 'ready',
        remaining ? activity : 'Supplied',
        `${Math.ceil(remaining)} s prepaid · ${stock} ${item(resource)} in reserve`,
        undefined,
        remaining / seconds
      );
    }
    if (type === 'rover_pad_01') {
      if (unit?.maintenanceTarget && !unit.stock.maintenance_kit)
        return {
          ...blocked('Need 1 Maintenance Kit', 'Deliver a kit to service nearby machines.'),
          need: { itemId: 'maintenance_kit', quantity: 1 },
        };
      return reading(
        unit?.maintenanceTarget ? 'running' : 'ready',
        (unit?.stock.maintenance_kit ?? 0) + ' kits',
        status || 'Service depot ready'
      );
    }
    if (demand)
      return reading(
        'ready',
        Number((growLights?.get(id)?.demandKw ?? demand * (links.has(id) ? 0.9 : 1)).toFixed(2)) +
          ' kW demand',
        'Grid supply ' + Math.round((siteEfficiency?.get(id) ?? efficiency) * 100) + '%'
      );
  }
  for (const site of sites) {
    const result = machine(site);
    if (result) machines.set(site.id, result);
  }
  return { machines, lines: lineReadings, water };
}

function conveyorWaitDetail(status?: string) {
  switch (status) {
    case 'Waiting for output':
      return 'Queue production or wait for finished output at the source.';
    case 'Waiting for stock':
      return 'Add compatible output to the pickup buffer.';
    case 'Orders paused':
      return 'Resume orders at the receiver.';
    case 'No demand for this stock':
      return 'Supply the ingredients requested by the receiver.';
    case 'No work queued':
      return 'Queue a recipe at a connected receiver.';
    case 'Inputs supplied':
      return 'This cargo is already supplied for the next batches.';
    case 'Inputs en route':
      return 'The next inputs are already travelling to a receiver.';
    case 'Stock held at pickup':
      return 'Keep or supply commitments hold this stock at the source.';
    case 'Stock reserved for work':
      return 'Queued work or supply commitments need this stock before overflow.';
    case 'Destination full':
      return 'Collect receiver stock or add an output route.';
    case 'Route busy':
    case 'Cargo en route':
      return 'Cargo is using a reserved part of this route.';
    case 'Waiting for priority':
      return 'Another outlet is taking its turn.';
    case 'No compatible output':
      return 'Choose a receiver that accepts the source products.';
    default:
      return 'Check the connected source, receiver and route.';
  }
}
