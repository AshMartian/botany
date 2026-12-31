import { initialPassiveExperience, restorePassiveExperience } from './PassiveExperience';
import { MAX_TANK_CAPACITY } from './building/StructureUpgrades';
import { levelProgress, legacyLevelCredit } from './ColonyLevels';
import { newAtmosphere, restoreAtmosphere } from './scene/Climate';
import type { RefineryDraws } from './machines/RefineryWater';
import type { WaterOutbox } from './machines/UtilityTransfers';
import { newShortage, restoreShortage } from './machines/EssentialServices';
import { restoreResidents, type Resident } from '@/services/Residents';
import { validLayout } from '@/services/CrewRoute';
import { factoryBody, equipment, fittedFrame } from './common/character/Workshop';
import { MAX_PANTRY, type Quantities } from './machines/Irrigation';
import { finitePoint, type ResourceFrame } from './machines/Spatial';

export const skills = {
  prospecting: { name: 'Deep scan', cost: 5, detail: 'Survey 5 × 5 cells', parent: '' },
  pumping: { name: 'Thermal drill', cost: 15, detail: 'Pump 7.5 L/min', parent: 'prospecting' },
  mining: { name: 'Efficient auger', cost: 5, detail: 'Halve excavation energy', parent: '' },
  logistics: { name: 'Orbital relay', cost: 15, detail: 'Flights take 40 s', parent: 'mining' },
};
export type Skill = keyof typeof skills;
export const cargo = ['iron', 'silicon', 'wire', 'water', 'regolith'] as const;
export type Cargo = (typeof cargo)[number];
interface Flight {
  item: Cargo;
  elapsed: number;
  enabled: boolean;
  waiting: number;
  legacyWaiting?: boolean;
}
interface Mine {
  cells: string[];
  x: number;
  z: number;
}

export function initial() {
  return {
    atmosphere: newAtmosphere(),
    spent: {} as Quantities,
    waterProduced: {} as Quantities,
    gardenReceipts: {} as Quantities,
    waterReceipts: {} as Record<string, boolean>,
    waterOutbox: {} as Record<string, WaterOutbox>,
    refineryDraws: null as RefineryDraws | null,
    waterFrame: null as ResourceFrame | null,
    waterFrameBroken: false,
    stored: {} as Quantities,
    inlets: {} as Record<string, string>,
    xp: 0,
    levelCredit: 0,
    questAwards: {} as Quantities,
    activityAwards: {} as Record<string, boolean>,
    passiveExperience: initialPassiveExperience(),
    deliveryRecords: {} as Quantities,
    upgrades: [] as Skill[],
    ...factoryBody(),
    helmet: 'Dome',
    visor: 'Screen',
    optics: 'Joy',
    torso: 'Keel',
    shoulders: 'Petal',
    sleeve: 'Shell',
    gauntlet: 'Blade',
    spine: 'Lamella',
    dorsal: 'Fairing',
    basin: 'Yoke',
    quad: 'Guard',
    greave: 'Taper',
    shoe: 'Tread',
    dust: 27,
    wear: 16,
    dug: false,
    green: false,
    landed: false,
    charge: 0,
    food: 0,
    settlers: 0,
    residents: [] as Resident[],
    clock: 0,
    nextResident: 1,
    arrival: 0,
    shortage: newShortage(),
    shortageReasons: [] as string[],
    evacuationNotice: '',
    aidVersion: 1,
    aidState: 'available' as 'available' | 'reserved' | 'used',
    aidPadId: '',
    flights: {} as Record<string, Flight>,
    mines: {} as Record<string, Mine>,
    names: {} as Record<string, string>,
    serial: 1,
    layouts: {} as Record<string, string>,
    disabled: {} as Record<string, boolean>,
  };
}
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function finite(value: unknown, minimum = 0, maximum = Infinity): value is number {
  return (
    typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum
  );
}
function entries<T>(value: unknown, valid: (entry: unknown) => entry is T): Record<string, T> {
  return Object.fromEntries(
    Object.entries(object(value)).filter((entry): entry is [string, T] => valid(entry[1]))
  );
}
export function lifetimeXP(data: ReturnType<typeof initial>) {
  return data.xp + data.upgrades.reduce((sum, k) => sum + skills[k].cost, 0);
}
export function colonyLevel(data: ReturnType<typeof initial>) {
  return levelProgress(lifetimeXP(data) + data.levelCredit).level;
}
export function availableParts(d: ReturnType<typeof initial>) {
  return equipment(colonyLevel(d), d.dug || Object.keys(d.mines).length > 0, d.green, d.landed);
}
export type ColonyData = ReturnType<typeof initial>;

// Worker-only migration of the original localStorage record. Damaged scalar
// fields in a recognizable legacy save retain their historic repair rules.
export function restoreLegacyColony(value: unknown): ColonyData {
  const defaults = initial();
  const saved = object(value);
  if (!Object.keys(defaults).some((key) => Object.hasOwn(saved, key)))
    throw Error('Unrecognized colony save.');
  const restored: Record<string, unknown> = { ...defaults };
  if (saved.paint && !saved.helmet) Object.assign(restored, factoryBody());
  // Preserve valid legacy scalar fields, including body customization. Invalid
  // values do not overwrite defaults or become arithmetic/string operands.
  for (const [field, fallback] of Object.entries(defaults)) {
    const value = saved[field];
    if (typeof fallback === 'number' && finite(value)) restored[field] = value;
    else if (typeof fallback === 'boolean' && typeof value === 'boolean') restored[field] = value;
    else if (typeof fallback === 'string' && typeof value === 'string') restored[field] = value;
  }
  for (const field of ['paint', 'trim', 'frame', 'light'] as const) {
    if (!/^#[0-9a-f]{6}$/i.test(String(restored[field]))) restored[field] = defaults[field];
  }
  for (const field of ['width', 'depth', 'head', 'arms', 'legs', 'hips', 'boots'] as const) {
    if (!finite(restored[field], 1)) restored[field] = defaults[field];
  }
  for (const [field, maximum] of [
    ['food', MAX_PANTRY],
    ['charge', 120],
    ['arrival', 29],
  ] as const) {
    if (!finite(restored[field], 0, maximum)) restored[field] = defaults[field];
  }
  try {
    restored.shortage = restoreShortage(saved.shortage);
  } catch {
    restored.shortage = newShortage();
  }
  restored.atmosphere = restoreAtmosphere(saved.atmosphere);
  restored.passiveExperience = restorePassiveExperience(saved.passiveExperience);
  restored.shortageReasons = Array.isArray(saved.shortageReasons)
    ? saved.shortageReasons.filter((v): v is string => typeof v === 'string')
    : [];
  restored.settlers = Math.floor(Number(restored.settlers));
  const residents = restoreResidents(saved.residents, Number(restored.settlers));
  restored.residents = residents;
  restored.nextResident = residents.reduce(
    (n, r) => Math.max(n, r.id + 1),
    finite(saved.nextResident, 1, 1e9) ? Math.floor(saved.nextResident) : 1
  );
  restored.clock = finite(saved.clock, 0, 1e12) ? Math.floor(saved.clock) : 0;
  restored.serial = Math.max(1, Math.floor(Number(restored.serial)));
  restored.upgrades = Array.isArray(saved.upgrades)
    ? [
        ...new Set(
          saved.upgrades.filter(
            (id): id is Skill => typeof id === 'string' && Object.hasOwn(skills, id)
          )
        ),
      ]
    : [];
  const frame = object(saved.waterFrame);
  if (saved.waterFrame !== undefined && saved.waterFrame !== null) {
    if (frame.version === 1 && finitePoint(frame.origin))
      restored.waterFrame = { version: 1, origin: { x: frame.origin.x, z: frame.origin.z } };
    else restored.waterFrameBroken = true;
  }
  const draws = object(saved.refineryDraws);
  if (
    typeof draws.id === 'string' &&
    draws.id &&
    Array.isArray(draws.tanks) &&
    draws.tanks.every((id) => typeof id === 'string' && id) &&
    (draws.wells === undefined ||
      (Array.isArray(draws.wells) &&
        draws.wells.every((entry) => {
          const well = object(entry);
          return (
            typeof well.key === 'string' &&
            !!well.key &&
            typeof well.pump === 'string' &&
            !!well.pump &&
            (well.litres === undefined || (finite(well.litres, 0, 1) && well.litres > 0))
          );
        })))
  )
    restored.refineryDraws = {
      id: draws.id,
      tanks: draws.tanks,
      ...(draws.wells ? { wells: draws.wells } : {}),
    };
  restored.waterReceipts = entries(saved.waterReceipts, (v): v is boolean => v === true);
  restored.waterOutbox = entries(saved.waterOutbox, (v): v is WaterOutbox => {
    const o = object(v);
    return (
      typeof o.tankId === 'string' &&
      finite(o.litres, 1, 24) &&
      Number.isInteger(o.litres) &&
      (o.xp === undefined || finite(o.xp, 0, 24))
    );
  });
  restored.activityAwards = entries(
    saved.activityAwards,
    (value): value is boolean => value === true
  );
  restored.deliveryRecords = entries(
    saved.deliveryRecords,
    (n): n is number => finite(n) && Number.isSafeInteger(n)
  );
  restored.waterProduced = entries(saved.waterProduced, (value): value is number => finite(value));
  restored.gardenReceipts = entries(saved.gardenReceipts, (v): v is number => finite(v));
  restored.spent = entries(saved.spent, (value): value is number => finite(value));
  restored.stored = entries(saved.stored, (value): value is number =>
    finite(value, 0, MAX_TANK_CAPACITY)
  );
  restored.inlets = entries(saved.inlets, (value): value is string => typeof value === 'string');
  restored.names = entries(saved.names, (value): value is string => typeof value === 'string');
  restored.layouts = entries(saved.layouts, validLayout);
  restored.disabled = entries(
    saved.disabled,
    (value): value is boolean => typeof value === 'boolean'
  );
  restored.flights = entries(saved.flights, (value): value is Flight => {
    const flight = object(value);
    return (
      cargo.includes(flight.item as Cargo) &&
      typeof flight.enabled === 'boolean' &&
      finite(flight.elapsed, 0, 60) &&
      finite(flight.waiting, 0, 4) &&
      Number.isInteger(flight.waiting)
    );
  });
  const flights = restored.flights as Record<string, Flight>;
  if (
    saved.aidVersion === 1 &&
    ['available', 'reserved', 'used'].includes(String(saved.aidState))
  ) {
    restored.aidState = saved.aidState;
    restored.aidPadId = typeof saved.aidPadId === 'string' ? saved.aidPadId : '';
    if (saved.aidState === 'reserved' && !flights[String(restored.aidPadId)])
      restored.aidState = 'used';
  } else {
    const waiting = Object.values(flights).some((f) => f.waiting > 0);
    const first = Object.keys(flights).sort()[0];
    restored.aidState = restored.landed || waiting ? 'used' : first ? 'reserved' : 'available';
    restored.aidPadId = first ?? '';
    for (const f of Object.values(flights)) if (f.waiting) f.legacyWaiting = true;
  }
  for (const [id, f] of Object.entries(flights))
    if (restored.aidState !== 'reserved' || id !== restored.aidPadId) f.enabled = false;
  restored.mines = entries(saved.mines, (value): value is Mine => {
    const mine = object(value);
    return (
      Array.isArray(mine.cells) &&
      mine.cells.every((cell) => typeof cell === 'string' && /^-?\d+,-?\d+$/.test(cell)) &&
      typeof mine.x === 'number' &&
      Number.isSafeInteger(mine.x) &&
      typeof mine.z === 'number' &&
      Number.isSafeInteger(mine.z)
    );
  });
  const colony = restored as ReturnType<typeof initial>;
  colony.questAwards = entries(
    saved.questAwards,
    (q): q is number => finite(q, 1) && Number.isSafeInteger(q)
  );
  if (saved.levelCredit === undefined) colony.levelCredit = legacyLevelCredit(lifetimeXP(colony));
  Object.assign(colony, fittedFrame(colony, availableParts(colony)));
  return colony;
}

// Authoritative rows must already be valid. Never repair a malformed receipt,
// balance or roster by overwriting the original with migration defaults.
export function validateColony(value: unknown): ColonyData {
  const saved = value as ColonyData;
  const checked = restoreLegacyColony(saved);
  if (!Number.isSafeInteger(saved.xp) || !Number.isSafeInteger(saved.levelCredit))
    throw Error('Invalid saved experience.');
  for (const key of Object.keys(checked) as (keyof ColonyData)[]) {
    const field = saved[key];
    const normalized = checked[key];
    if (key === 'residents') {
      if (!Array.isArray(field) || field.length !== checked.residents.length)
        throw Error('Invalid saved roster.');
      for (const [i, resident] of saved.residents.entries()) {
        const clean = checked.residents[i];
        if (resident.dome && typeof resident.dome === 'string') clean.dome = resident.dome;
        if (resident.resumeDome && typeof resident.resumeDome === 'string')
          clean.resumeDome = resident.resumeDome;
        else delete clean.resumeDome;
      }
    }
    if (!equivalent(field, normalized)) throw Error('Invalid saved colony field: ' + key);
  }
  return saved;
}
function equivalent(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (
    !left ||
    !right ||
    typeof left !== 'object' ||
    typeof right !== 'object' ||
    Array.isArray(left) !== Array.isArray(right)
  )
    return false;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) =>
        Object.hasOwn(right, key) && equivalent(Reflect.get(left, key), Reflect.get(right, key))
    )
  );
}
