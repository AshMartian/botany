import {
  advancePassiveExperience,
  initialPassiveExperience,
  restorePassiveExperience,
  residentsWell,
} from '@/models/PassiveExperience';
import performanceService from '@/services/PerformanceService';
import { toRaw } from 'vue';
import type { SoyTray } from '@/models/biology/Soy';
import { MAX_TANK_CAPACITY } from '@/models/building/StructureUpgrades';
import { levelProgress, legacyLevelCredit } from '@/models/ColonyLevels';
import {
  advanceAtmosphere,
  newAtmosphere,
  releaseCoolant,
  restoreAtmosphere,
  type ClimateReport,
} from '@/models/scene/Climate';
import { buildingExperience } from '@/models/ExperienceRewards';
import { assignVisits } from '@/services/DomeVisits';
import {
  LAB,
  GLASSHOUSE,
  DOME,
  type Biosphere,
  gardenFood,
  researchers,
  studyBlock,
} from '@/models/biology/Biosphere';
import type { RefineryDraws } from '@/models/machines/RefineryWater';
import type { WaterOutbox } from '@/models/machines/UtilityTransfers';
import { newShortage, restoreShortage, advanceShortage } from '@/models/machines/EssentialServices';
import {
  allocateBeds,
  liveShift,
  performanceBonus,
  restoreResidents,
  type Resident,
} from '@/services/Residents';
import { validLayout } from '@/services/CrewRoute';
import { factoryBody, equipment, fittedFrame } from '@/models/common/character/Workshop';
import { defineStore } from 'pinia';
import {
  MAX_PANTRY,
  FOOD_PER_LITRE,
  RATION_SECONDS,
  pantryCapacity,
  FARM,
  LANDER,
  TANK,
  EXTRACTOR,
  SEEDER,
  MATURE_LITRES,
  surveyLocal,
  irrigate,
  Site,
  Circuit,
  Quantities,
} from '@/models/machines/Irrigation';
import { createCraftedItem } from '@/models/building/CraftingRecipe';
import { useInventoryStore, planInventoryAddition } from './inventoryStore';
import { useProductionStore } from './productionStore';
import { usePlayerStore } from './playerStore';
import { terrRole } from '@/models/machines/Fleet';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import WorldManager from '@/models/terrain/WorldManager';
import {
  finitePoint,
  type Point2,
  type ResourceFrame,
  type SpatialContext,
} from '@/models/machines/Spatial';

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
const key = 'terraform-colony-v1';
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
function lifetimeXP(data: ReturnType<typeof initial>) {
  return data.xp + data.upgrades.reduce((sum, k) => sum + skills[k].cost, 0);
}
function colonyLevel(data: ReturnType<typeof initial>) {
  return levelProgress(lifetimeXP(data) + data.levelCredit).level;
}
function availableParts(d: ReturnType<typeof initial>) {
  return equipment(colonyLevel(d), d.dug || Object.keys(d.mines).length > 0, d.green, d.landed);
}
function load(): ReturnType<typeof initial> {
  const defaults = initial();
  try {
    const saved = object(JSON.parse(localStorage.getItem(key) ?? '{}'));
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
    restored.waterProduced = entries(saved.waterProduced, (value): value is number =>
      finite(value)
    );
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
  } catch {
    return defaults;
  }
}
/**
 * Both irrigation planning and the simulation reserve space for garden food
 * before drawing finite ice. Always credit picked crops before passive yield.
 */
export function planPantry(
  sites: readonly Site[],
  d: Pick<ReturnType<typeof initial>, 'food' | 'disabled' | 'gardenReceipts'>,
  efficiency: number,
  bio?: Biosphere,
  soy?: Record<string, SoyTray>
) {
  const pantry = pantryCapacity(sites);
  let food = d.food;
  const receipts: Quantities = {};
  if (bio && food < pantry) {
    let passive = 0;
    for (const s of sites) {
      if (d.disabled[s.id]) continue;
      const bed = bio.beds[s.id];
      const produce = bed?.garden?.produce ?? bio.planterProduce?.[s.id];
      if (produce) {
        // Production and colony saves commit separately. Claim only the
        // uncredited portion, leaving overflow available after a reload.
        const paid = receipts[s.id] ?? d.gardenReceipts[s.id] ?? 0;
        const credit = Math.min(produce - paid, pantry - food);
        if (credit > 0) {
          receipts[s.id] = paid + credit;
          food += credit;
        }
      }
      if (s.blueprintId !== DOME && (s.blueprintId !== GLASSHOUSE || efficiency < 1)) continue;
      if (bed?.nutrients) passive += gardenFood(bed);
    }
    food = Math.min(pantry, food + passive);
  }
  // Harvest and pantry saves use different databases. Carry overflow until
  // it fits and keep the receipt independent of hand-picked specialty fruit.
  if (soy && food < pantry) {
    for (const s of sites) {
      if (s.blueprintId !== FARM || d.disabled[s.id]) continue;
      const key = 'soy:' + s.id;
      const paid = d.gardenReceipts[key] ?? 0;
      const credit = Math.min((soy[s.id]?.produce ?? 0) - paid, pantry - food);
      if (credit > 0) {
        receipts[key] = paid + credit;
        food += credit;
      }
    }
  }
  return { pantry, food, receipts, remaining: Math.max(0, pantry - food) };
}

export function readiness(
  sites: readonly Site[],
  disabled: Record<string, boolean>,
  stored: Quantities,
  food: number,
  power: number,
  bio?: Biosphere
) {
  const count = (type: string) =>
    sites.filter((s) => s.blueprintId === type && !disabled[s.id]).length;
  const water = sites.reduce(
    (n, s) => n + (s.blueprintId === TANK && !disabled[s.id] ? (stored[s.id] ?? 0) : 0),
    0
  );
  const homes = (count('habitat_dome_01') + count('residential_tower_01')) * 4;
  const gardens = sites.filter((s) => {
    const h = bio?.beds[s.id];
    return s.blueprintId === DOME && !disabled[s.id] && h?.growth === 1 && h.health !== 0;
  });
  const jobs =
    gardens.length +
    count(LAB) +
    count(FARM) * 2 +
    count(EXTRACTOR) +
    count(LANDER) +
    count('industrial_factory_01') * 8;
  const recreation =
    count('commons_01') * 6 +
    count(GLASSHOUSE) * 24 +
    gardens.filter((s) => (bio?.beds[s.id]?.forest ?? 0) >= 0.5).length * 6;
  return {
    homes,
    jobs,
    recreation,
    water,
    food,
    capacity:
      power >= 1 && count(LANDER)
        ? Math.floor(Math.min(homes, jobs, recreation, water / 2, food))
        : 0,
  };
}
export const useColonyStore = defineStore('colony', {
  state: () => ({
    data: load(),
    climateReport: null as ClimateReport | null,
    scan: false,
    busy: false,
    message: '',
    aim: null as null | { x: number; z: number },
  }),
  getters: {
    lifetimeXP: ({ data }) => lifetimeXP(data),
    level: ({ data }) => colonyLevel(data),
    progress: ({ data }) => levelProgress(lifetimeXP(data) + data.levelCredit),
    equipment: ({ data }) => availableParts(data),
    range: (state) => (state.data.upgrades.includes('prospecting') ? 2 : 1),
    activeCore(): string {
      const core = this.data.core;
      return (this.equipment.core as Record<string, string>)[core] === '' ? core : 'Standard';
    },
    drillCost(): number {
      return (
        (this.data.upgrades.includes('mining') ? 15 : 30) *
        (this.activeCore === 'Seismic' ? 0.8 : 1)
      );
    },
    mossRate(): number {
      return this.activeCore === 'Nursery' ? 2.5 : 2;
    },
    baseFlightTime: (state) => (state.data.upgrades.includes('logistics') ? 40 : 60),
    flightTime(): number {
      return this.baseFlightTime * (this.activeCore === 'Orbital' ? 0.85 : 1);
    },
    // Store work in the existing units. Swapping cores only affects future ticks.
    flightRate(): number {
      return this.baseFlightTime / this.flightTime;
    },
  },
  actions: {
    reloadSharedSnapshot() { this.data = load(); },
    // All writes, including staged transactions, must respect the preview's in-memory store.
    writeSnapshot(snapshot: object) {
      // Read raw nested records instead of walking every resident/receipt through
      // Vue's proxy getters. Keep the synchronous acknowledgement: payments and
      // shortage recovery must still know whether this snapshot really saved.
      const serialized = performanceService.measure('save.colony.serialize', () =>
        JSON.stringify(snapshot, (_key, value) =>
          value && typeof value === 'object' ? toRaw(value) : value
        )
      );
      performanceService.measure('save.colony.write', () => localStorage.setItem(key, serialized));
    },
    waterContext(): SpatialContext {
      const origin = WorldManager.getGlobalPlayerPosition();
      return {
        engineOrigin: WorldManager.getSpatialOrigin(),
        resourceFrame: this.data.waterFrame ?? { version: 1, origin: { x: origin.x, z: origin.z } },
      };
    },

    initializeWaterFrame(): boolean {
      if (this.data.waterFrameBroken) {
        this.message = 'Water coordinate save needs recovery. Pumping paused to preserve stock.';
        return false;
      }
      if (this.data.waterFrame) return true;
      const origin = WorldManager.getGlobalPlayerPosition();
      const frame: ResourceFrame = { version: 1, origin: { x: origin.x, z: origin.z } };
      try {
        this.writeSnapshot({ ...this.data, waterFrame: frame });
        this.data.waterFrame = frame;
        return true;
      } catch {
        this.message =
          'Water migration was not saved. Pumping paused; free browser storage and retry.';
        return false;
      }
    },
    surveyWater(point: { x: number; z: number }) {
      return surveyLocal(point, this.data.spent, this.waterContext());
    },
    savePatch(fields: Partial<ReturnType<typeof initial>>): boolean {
      try {
        this.writeSnapshot({ ...this.data, ...fields });
        Object.assign(this.data, fields);
        return true;
      } catch {
        this.message =
          'Local save failed. Transfer remains recoverable; free browser storage and retry.';
        return false;
      }
    },
    save() {
      try {
        this.writeSnapshot(this.data);
      } catch {
        this.message = 'Local save failed. Check browser storage.';
      }
    },
    // Fully refundable factory work receives a durable one-time receipt.
    creditActivity(key: string, points: number, related: string[] = []) {
      if (!key || this.data.activityAwards[key] || !Number.isSafeInteger(points) || points <= 0)
        return false;
      const activityAwards = { ...this.data.activityAwards, [key]: true };
      for (const item of related) activityAwards[item] = true;
      return this.savePatch({ activityAwards, xp: this.data.xp + points });
    },
    // Credit a new record per material, so undoing a transfer never earns twice.
    creditDelivery(key: string, quantity: number, finished = false) {
      if (!Number.isSafeInteger(quantity) || quantity < 1) return;
      const previous = this.data.deliveryRecords[key] ?? 0;
      if (quantity <= previous && !finished) return;
      const records = { ...this.data.deliveryRecords, [key]: quantity };
      if (finished) delete records[key];
      this.savePatch({ deliveryRecords: records, xp: this.data.xp + Number(quantity > previous) });
    },
    // A fully funded ghost can still be cancelled and refunded. Reset
    // its record only after the building itself has been committed.
    finishSite(blueprintId: string) {
      const records = { ...this.data.deliveryRecords };
      delete records['build:' + blueprintId];
      this.savePatch({
        deliveryRecords: records,
        xp: this.data.xp + buildingExperience(BuildRegistry.getById(blueprintId)),
      });
    },
    /** Called only after the inventory transaction has consumed the canisters. */
    ventCoolant(quantity: number, position: Point2) {
      const next = releaseCoolant(this.data.atmosphere, quantity, position);
      if (next === this.data.atmosphere) return;
      this.data.atmosphere = next;
      this.save();
    },
    earn(points: number) {
      this.data.xp += points;
      this.save();
    },
    upgrade(id: Skill) {
      const spec = skills[id],
        d = this.data;
      if (
        d.xp < spec.cost ||
        d.upgrades.includes(id) ||
        (spec.parent && !d.upgrades.includes(spec.parent as Skill))
      )
        return;
      d.xp -= spec.cost;
      d.upgrades.push(id);
      this.save();
    },
    identify(id: string, blueprintId = '') {
      const existing = this.data.names[id];
      if (blueprintId === GLASSHOUSE && /^Mycelium Forest-\d+$/.test(existing)) {
        this.data.names[id] = existing.replace('Mycelium Forest', 'Glasshouse Forest');
        return;
      }
      if (existing && !/^Terr-[A-Z]+$/.test(existing)) return;
      const role = terrRole(blueprintId);
      const prefix = role
        ? `Terr-${role.code}`
        : (BuildRegistry.getById(blueprintId)?.name ?? 'Structure');
      this.data.names[id] = `${prefix}-${String(this.data.serial++).padStart(3, '0')}`;
    },
    remove(id: string) {
      const d = this.data;
      if (d.aidPadId === id && d.aidState === 'reserved') d.aidState = 'used';
      delete d.flights[id];
      delete d.mines[id];
      delete d.names[id];
      delete d.stored[id];
      delete d.gardenReceipts[id];
      delete d.gardenReceipts['soy:' + id];
      delete d.inlets[id];
      for (const [consumer, source] of Object.entries(d.inlets))
        if (source === id) delete d.inlets[consumer];
      delete d.layouts[id];
      delete d.disabled[id];
      this.save();
    },
    canRequestAid(id: string): boolean {
      const trade = useProductionStore().data.trades?.[id];
      if (trade?.escrow || (trade?.enabled && trade.phase !== 'complete')) return false;
      return (
        this.data.aidState === 'available' ||
        (this.data.aidState === 'reserved' && this.data.aidPadId === id)
      );
    },
    setRoute(id: string, item: Cargo) {
      if (!cargo.includes(item) || this.data.flights[id]?.waiting || !this.canRequestAid(id)) {
        this.message = 'Starter aid is limited to one shipment per world.';
        return;
      }
      const flight = { item, enabled: true, elapsed: 0, waiting: 0 };
      const candidate = {
        ...this.data,
        aidState: 'reserved',
        aidPadId: id,
        flights: { ...this.data.flights, [id]: flight },
      };
      try {
        this.writeSnapshot(candidate);
      } catch {
        this.message = 'Aid request not saved. Check browser storage and retry.';
        return;
      }
      this.data.aidState = 'reserved';
      this.data.aidPadId = id;
      this.data.flights[id] = flight;
    },
    async deliver(item: Cargo, quantity: number) {
      if (this.busy) return false;
      const inv = useInventoryStore(),
        stack = createCraftedItem(item, quantity);
      if (inv.inventoryItemCount >= inv.maxInventorySize || !inv.hasSpaceForItem(stack)) {
        this.message = 'Clear inventory space first.';
        return false;
      }
      this.busy = true;
      try {
        const accepted = await inv.addItem(usePlayerStore().selfPlayerId || 'local_player', stack);
        if (accepted !== stack.quantity) {
          this.message =
            'Transfer not saved. Clear inventory space or check browser storage, then retry.';
          return false;
        }
        this.message = 'Received ' + quantity + ' × ' + item;
        return true;
      } finally {
        this.busy = false;
      }
    },
    async unload(id: string) {
      const route = this.data.flights[id];
      if (this.busy || !route?.waiting) return;
      this.busy = true;
      try {
        const claim = route.legacyWaiting ? 'earth-aid-legacy:' + id : 'earth-aid-v1';
        const quantity = route.waiting;
        const success = await useProductionStore().transact((draft) => {
          const claims = (draft.production.supplyClaims ??= {});
          if (claims[claim]) return 'Shipment receipt recovered. Cargo was already received.';
          const stack = createCraftedItem(route.item, quantity);
          const plan = planInventoryAddition(
            draft.items,
            stack,
            useInventoryStore().maxInventorySize
          );
          if (plan.added !== quantity)
            throw new Error('Clear inventory space first. Cargo remains on the pad.');
          draft.items = plan.items;
          claims[claim] = true;
          return 'Received ' + quantity + ' × ' + route.item;
        });
        this.message = useProductionStore().message;
        if (!success) return;
        this.data.landed = true;
        this.data.aidState = 'used';
        route.waiting = 0;
        route.elapsed = 0;
        route.enabled = false;
        this.save();
      } finally {
        this.busy = false;
      }
    },
    async dig(id: string, dx: number, dz: number) {
      const d = this.data,
        mine = d.mines[id];
      if (
        this.busy ||
        d.disabled[id] ||
        (mine ? Math.abs(dx) + Math.abs(dz) !== 1 : dx !== 0 || dz !== 0)
      )
        return;
      const x = (mine?.x ?? 0) + dx,
        z = (mine?.z ?? 0) + dz;
      const cell = x + ',' + z;
      if (mine?.cells.includes(cell)) {
        mine.x = x;
        mine.z = z;
        this.message = 'Moved to ' + cell;
        this.save();
        return;
      }
      const cost = this.drillCost * (mine ? 1 : 2);
      if (d.charge < cost) {
        this.message = 'Charge the drill with surplus grid power.';
        return;
      }
      if (await this.deliver('regolith', mine ? 2 : 4)) {
        d.dug = true;
        d.charge -= cost;
        if (!mine) d.mines[id] = { cells: [cell], x, z };
        else {
          mine.cells.push(cell);
          mine.x = x;
          mine.z = z;
        }
        this.earn(1);
      }
    },
    tick(
      sites: Site[],
      routes: Map<string, Circuit>,
      efficiency: number,
      surplus: number,
      generationKw?: ReadonlyMap<string, number>
    ) {
      const d = this.data,
        changed: string[] = [];
      d.charge = Math.min(120, d.charge + Math.max(0, surplus));
      d.clock++;
      const { biology: bio, soy } = useProductionStore().data;
      const { pantry, food, receipts } = planPantry(sites, d, efficiency, bio, soy);
      const farms: number[] = [];
      for (const [key, paid] of Object.entries(receipts)) {
        if (key.startsWith('soy:')) farms.push(paid - (d.gardenReceipts[key] ?? 0));
      }
      d.food = food;
      Object.assign(d.gardenReceipts, receipts);
      const homes = sites
        .filter(
          (s) =>
            (s.blueprintId === 'habitat_dome_01' || s.blueprintId === 'residential_tower_01') &&
            !d.disabled[s.id]
        )
        .map((s) => s.id);
      const pads: string[] = [];
      for (const s of sites) {
        this.identify(s.id, s.blueprintId);
        if (d.disabled[s.id]) continue;
        const c = routes.get(s.id);
        if (c?.drawn) {
          const k = c.depositKey ?? this.surveyWater(s.position).key;
          d.spent[k] = (d.spent[k] ?? 0) + c.drawn;
          d.waterProduced[s.id] = (d.waterProduced[s.id] ?? 0) + c.drawn;
        }
        if (c?.storedDelta) d.stored[s.id] = (d.stored[s.id] ?? 0) + c.storedDelta;
        if (
          c?.litresPerMinute &&
          s.blueprintId === SEEDER &&
          (s.irrigatedLitres ?? 0) < MATURE_LITRES
        ) {
          s.irrigatedLitres = irrigate(s.irrigatedLitres ?? 0, c.litresPerMinute, 1);
          if (s.irrigatedLitres === MATURE_LITRES) {
            d.green = true;
            d.xp += 10;
          }
          changed.push(s.id);
        }
        // Legacy simulation snapshots model fully sown farms. Migrated games
        // only credit harvested crops via the durable receipts above.
        if (!soy && c?.litresPerMinute && s.blueprintId === FARM) {
          const yieldPerTick = (c.litresPerMinute * FOOD_PER_LITRE) / 60;
          if (d.food < pantry) d.food = Math.min(pantry, d.food + yieldPerTick);
          farms.push(yieldPerTick);
        }
        const f = d.flights[s.id];
        if (
          s.blueprintId === LANDER &&
          d.aidState === 'reserved' &&
          d.aidPadId === s.id &&
          f?.enabled &&
          !f.waiting
        ) {
          f.elapsed += efficiency * this.flightRate;
          pads.push(s.id);
          if (f.elapsed + 1e-8 >= this.baseFlightTime) {
            f.elapsed = 0;
            f.waiting = 4;
            f.enabled = false;
            d.aidState = 'used';
          }
        }
      }
      const support = readiness(sites, d.disabled, d.stored, d.food, efficiency, bio);
      if (support.capacity > d.settlers) {
        if (++d.arrival >= 30) {
          d.settlers++;
          d.arrival = 0;
        }
      } else d.arrival = 0;
      allocateBeds(d, homes);
      // Commit the air budget, district streaks and awards with the simulation second.
      const climate = advanceAtmosphere(d.atmosphere, {
        sites,
        origin: WorldManager.getGlobalPlayerPosition(),
        routes,
        efficiency,
        production: useProductionStore().data,
        generationKw,
        productionReady: useProductionStore().ready,
        disabled: d.disabled,
        stored: d.stored,
        residents: d.residents,
      });
      const essential: string[] = [];
      if (d.settlers && efficiency < 1) essential.push('Habitat power');
      if (d.settlers > homes.length * 4) essential.push('Enabled housing');
      if (d.settlers) {
        const demand = d.settlers / RATION_SECONDS;
        const fed = Math.min(1, d.food / demand);
        d.food = Math.max(0, d.food - demand);
        // Recycling reduces the draw of housed residents. No water enters stock.
        let thirsty =
          climate.report.residentsCondensing === d.settlers
            ? 0
            : Math.max(0, demand - climate.report.waterSavedPerMinute / 60);
        // Drinking reserves are shared. Use the fullest first so one district
        // cannot lose its last litre while neighbouring tanks are still full.
        const tanks = sites
          .filter((s) => s.blueprintId === TANK && !d.disabled[s.id] && d.stored[s.id] > 0)
          .sort((a, b) => d.stored[b.id] - d.stored[a.id] || a.id.localeCompare(b.id));
        for (const s of tanks) {
          if (!thirsty) break;
          const drink = Math.min(thirsty, d.stored[s.id]);
          d.stored[s.id] -= drink;
          thirsty -= drink;
        }
        if (fed < 1) essential.push('Food');
        if (thirsty > 1e-8) essential.push('Drinking water');
        const { growers, operators } = liveShift(d, efficiency >= 1, fed, 1 - thirsty / demand);
        const labs =
          bio && !studyBlock(bio)
            ? sites.filter((s) => s.blueprintId === LAB && !d.disabled[s.id]).length
            : 0;
        const studying = new Set(
          researchers(d)
            .slice(0, labs)
            .map((r) => r.id)
        );
        assignVisits(d, sites, bio, d.disabled, studying, efficiency >= 1);
        // One worker per active circuit. Only credit the extra output that fits.
        farms.sort((a, b) => b - a);
        growers
          .filter((r) => !r.dome && !studying.has(r.id))
          .slice(0, farms.length)
          .forEach((worker, i) => {
            const gain = Math.min(
              Math.max(0, pantry - d.food),
              farms[i] * performanceBonus(worker)
            );
            d.food += gain;
            worker.harvest += gain;
          });
        for (const worker of operators) {
          if (studying.has(worker.id)) continue;
          const id = pads.find((key) => !d.flights[key].waiting);
          const boost = performanceBonus(worker);
          if (id) {
            pads.splice(pads.indexOf(id), 1);
            const flight = d.flights[id];
            const seconds = Math.min(
              (this.baseFlightTime - flight.elapsed) / this.flightRate,
              boost
            );
            worker.dispatch += seconds;
            flight.elapsed += seconds * this.flightRate;
            if (flight.elapsed + 1e-8 >= this.baseFlightTime) {
              flight.elapsed = 0;
              flight.waiting = 4;
              flight.enabled = false;
              d.aidState = 'used';
            }
          } else if (surplus > 0) {
            // Recover otherwise unused energy. Never credit more than one surplus stream.
            const recovered = Math.min(120 - d.charge, surplus * boost);
            worker.charge += recovered;
            d.charge += recovered;
            break;
          }
        }
      }
      const shortage = restoreShortage(d.shortage),
        evacuate = advanceShortage(shortage, !!d.settlers && essential.length > 0);
      const victim = evacuate
        ? [...d.residents].sort(
            (a, b) =>
              Number(!!a.home) - Number(!!b.home) ||
              Math.min(a.nutrition, a.hydration) - Math.min(b.nutrition, b.hydration) ||
              a.id - b.id
          )[0]
        : undefined;
      const residents = evacuate
        ? d.residents
            .filter((r) => r !== victim)
            .map((r) => ({
              ...r,
              bonds: Object.fromEntries(
                Object.entries(r.bonds).filter(([id]) => +id !== victim?.id)
              ),
            }))
        : d.residents;
      const settlers = d.settlers - (evacuate ? 1 : 0);
      const notice = evacuate
        ? `${victim?.name ?? 'One resident'} evacuated because essential services failed.`
        : d.evacuationNotice;
      const passive = advancePassiveExperience(
        d.passiveExperience,
        useProductionStore().ready
          ? (useProductionStore().data.factoryExperienceUnits ?? 0)
          : undefined,
        residentsWell(residents, settlers, d.disabled, essential)
      );
      const candidate = {
        ...d,
        passiveExperience: passive.next,
        atmosphere: climate.next,
        xp: d.xp + climate.xp + passive.xp,
        shortage,
        shortageReasons: essential,
        residents,
        settlers,
        evacuationNotice: notice,
      };
      try {
        this.writeSnapshot(candidate);
        // Ordinarily residents already are the reactive roster. Only evacuation
        // creates new records that need reconciling with live character references.
        const existing = evacuate ? new Map(d.residents.map((r) => [r.id, r])) : undefined;
        const applied = existing
          ? residents.map((next) => {
              const previous = existing.get(next.id);
              return previous ? Object.assign(previous, next) : next;
            })
          : residents;
        this.climateReport = climate.report;
        Object.assign(d, {
          atmosphere: climate.next,
          passiveExperience: passive.next,
          xp: candidate.xp,
          shortage,
          shortageReasons: essential,
          residents: applied,
          settlers,
          evacuationNotice: notice,
        });
      } catch {
        this.message =
          'Colony save failed. Evacuation clock paused; free browser storage and retry.';
      }
      return changed;
    },
  },
});
