import { isPioneerPadReserved } from '@/models/starship/LandingPads';
import { consumeFood } from '@/models/machines/Freshness';
import { type RoomOwner } from '@/services/shared/SharedActions';
import { advancePassiveExperience, residentsWell } from '@/models/PassiveExperience';
import { levelProgress } from '@/models/ColonyLevels';
import { advanceAtmosphere, releaseCoolant, type ClimateReport } from '@/models/scene/Climate';
import { foodReserve, type SoyTray } from '@/models/biology/Soy';
import { buildingExperience } from '@/models/ExperienceRewards';
import { advanceMeals, availableRations, type DiningPower } from '@/services/Dining';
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
import { restoreShortage, advanceShortage } from '@/models/machines/EssentialServices';
import { allocateBeds, crewPower, liveShift, performanceBonus } from '@/services/Residents';
import { defineStore } from 'pinia';
import {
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
import type { ProductionState } from '@/models/machines/Production';
import { useProductionStore } from './productionStore';
import { usePlayerStore } from './playerStore';
import { terrRole } from '@/models/machines/Fleet';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import WorldManager from '@/models/terrain/WorldManager';
import { type Point2, type SpatialContext } from '@/models/machines/Spatial';

import {
  initial,
  skills,
  cargo,
  type Skill,
  type Cargo,
  type ColonyData,
  lifetimeXP,
  colonyLevel,
  availableParts,
} from '@/models/ColonyState';
export { initial, skills, cargo, type Skill, type Cargo };
import {
  ColonyDraft,
  waterContext,
  publishColony,
  type ColonyEdit,
  type OwnedColonyEdit,
} from '@/services/ColonySession';
import { savedRecord } from '@/services/GameRecords';
import { COLONY_KEY } from '@/services/saves/gameKeys';
import { withInventoryCommand } from './inventoryStore';

const memoryOnly = new WeakSet<object>();
export function useMemoryColony(store: { data: ColonyData }) {
  store.data = initial();
  memoryOnly.add(store);
}

/**
 * Both irrigation planning and the simulation reserve space for garden food
 * before drawing finite ice. Always credit picked crops before passive yield.
 */
export function planPantry(
  sites: readonly Site[],
  d: Pick<ReturnType<typeof initial>, 'food' | 'disabled' | 'gardenReceipts'> & { settlers?: number },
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
  // Only a starter reserve goes directly to the pantry. Surplus stays at the garden.
  if (soy) {
    for (const s of sites) {
      if (s.blueprintId !== FARM || d.disabled[s.id]) continue;
      const key = 'soy:' + s.id;
      const paid = d.gardenReceipts[key] ?? 0;
      const packed = soy[s.id]?.packed ?? 0;
      // The outlet owns these rations even after delivery. Receipt only for grower bonuses.
      const cargoKey = 'packed:' + s.id;
      if (packed > (d.gardenReceipts[cargoKey] ?? 0)) receipts[cargoKey] = packed;
      const unclaimed = (soy[s.id]?.produce ?? 0) - packed - paid - (soy[s.id]?.packing ?? 0);
      // A retired mixed tray can release its last fraction so it can be packed or moved.
      const finalFraction = !soy[s.id]?.planted && unclaimed < 1;
      const ceiling = finalFraction ? pantry : Math.min(pantry, foodReserve(d.settlers ?? 0));
      const credit = Math.min(unclaimed, ceiling - food);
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
function identify(data: ColonyData, id: string, blueprintId = '') {
  const existing = data.names[id];
  if (blueprintId === GLASSHOUSE && /^Mycelium Forest-\d+$/.test(existing)) {
    data.names[id] = existing.replace('Mycelium Forest', 'Glasshouse Forest');
    return;
  }
  if (existing && !/^Terr-[A-Z]+$/.test(existing)) return;
  const role = terrRole(blueprintId);
  const prefix = role
    ? `Terr-${role.code}`
    : (BuildRegistry.getById(blueprintId)?.name ?? 'Structure');
  data.names[id] = `${prefix}-${String(data.serial++).padStart(3, '0')}`;
}

function planTick(
  draft: ColonyDraft,
  sites: Site[],
  routes: Map<string, Circuit>,
  efficiency: number,
  surplus: number,
  production: ProductionState = useProductionStore().data,
  generationKw?: ReadonlyMap<string, number>,
  siteEfficiency?: ReadonlyMap<string, number>,
  ready: boolean = useProductionStore().ready,
  diningPower?: DiningPower
) {
  const d = draft.data,
    changed: string[] = [];
  d.charge = Math.min(120, d.charge + Math.max(0, surplus));
  d.clock++;
  const { biology: bio, soy } = production;
  const { pantry, food, receipts } = planPantry(sites, d, efficiency, bio, soy);
  // One grower bonus per garden, even when a mixed tray splits a payout.
  const gains = new Map<string, number>();
  for (const [key, paid] of Object.entries(receipts)) {
    if (!key.startsWith('soy:') && !key.startsWith('packed:')) continue;
    const id = key.slice(key.indexOf(':') + 1);
    gains.set(id, (gains.get(id) ?? 0) + paid - (d.gardenReceipts[key] ?? 0));
  }
  const farms = [...gains.values()];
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
    identify(d, s.id, s.blueprintId);
    if (d.disabled[s.id]) continue;
    const c = routes.get(s.id);
    if (c?.drawn) {
      const k = c.depositKey ?? surveyLocal(s.position, d.spent, draft.waterContext()).key;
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
    // Legacy simulation snapshots model fully sown farms.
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
      f.elapsed += efficiency * draft.flightRate;
      pads.push(s.id);
      if (f.elapsed + 1e-8 >= draft.baseFlightTime) {
        f.elapsed = 0;
        f.waiting = 4;
        f.enabled = false;
        d.aidState = 'used';
      }
    }
  }
  const stock = diningPower ? availableRations(d, sites, production, diningPower).admission : d.food;
  const support = readiness(sites, d.disabled, d.stored, stock, efficiency, bio);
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
    production,
    productionReady: ready,
    generationKw,
    disabled: d.disabled,
    stored: d.stored,
    residents: d.residents,
  });
  const essential: string[] = [];
  const supplied = crewPower(d.disabled, efficiency, siteEfficiency);
  if (
    d.settlers &&
    (d.residents.length ? d.residents.some((r) => r.home && !supplied(r.home)) : efficiency < 1)
  )
    essential.push('Habitat power');
  if (d.settlers > homes.length * 4) essential.push('Enabled housing');
  if (d.settlers) {
    const demand = d.settlers / RATION_SECONDS;
    const prepaid = advanceMeals(d, sites, production, diningPower);
    const pantryDemand = (d.settlers - prepaid.size) / RATION_SECONDS;
    const fed = pantryDemand ? Math.min(1, d.food / pantryDemand) : 1;
    if (production.pantryFood) consumeFood(production.pantryFood, pantryDemand);
    d.food = Math.max(0, d.food - pantryDemand);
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
    const { growers, operators } = liveShift(d, supplied, fed, 1 - thirsty / demand, prepaid);
    const labs =
      bio && !studyBlock(bio)
        ? sites.filter((s) => s.blueprintId === LAB && !d.disabled[s.id]).length
        : 0;
    const studying = new Set(
      researchers(d)
        .slice(0, labs)
        .map((r) => r.id)
    );
    assignVisits(d, sites, bio, d.disabled, studying, supplied);
    // One worker per active circuit. Only credit the extra output that fits.
    farms.sort((a, b) => b - a);
    growers
      .filter((r) => !r.dome && !studying.has(r.id))
      .slice(0, farms.length)
      .forEach((worker, i) => {
        const gain = Math.min(Math.max(0, pantry - d.food), farms[i] * performanceBonus(worker));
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
        const seconds = Math.min((draft.baseFlightTime - flight.elapsed) / draft.flightRate, boost);
        worker.dispatch += seconds;
        flight.elapsed += seconds * draft.flightRate;
        if (flight.elapsed + 1e-8 >= draft.baseFlightTime) {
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
          bonds: Object.fromEntries(Object.entries(r.bonds).filter(([id]) => +id !== victim?.id)),
        }))
    : d.residents;
  const settlers = d.settlers - (evacuate ? 1 : 0);
  const notice = evacuate
    ? `${victim?.name ?? 'One resident'} evacuated because essential services failed.`
    : d.evacuationNotice;
  const passive = advancePassiveExperience(
    d.passiveExperience,
    ready ? (production.factoryExperienceUnits ?? 0) : undefined,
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
  draft.stage(candidate);
  return { changed, climate: climate.report };
}

// The roster is reconciled by publishColony. Keep building and climate
// presentation isolated too, until the enclosing transaction commits.
export function stageTick(
  owner: { climateReport: ClimateReport | null },
  draft: ColonyDraft,
  sites: Site[],
  routes: Map<string, Circuit>,
  efficiency: number,
  surplus: number,
  production?: ProductionState,
  generationKw?: ReadonlyMap<string, number>,
  siteEfficiency?: ReadonlyMap<string, number>,
  diningPower?: DiningPower
) {
  const planned = sites.map((site) => ({ ...site }));
  const result = planTick(
    draft,
    planned,
    routes,
    efficiency,
    surplus,
    production,
    generationKw,
    siteEfficiency,
    undefined,
    diningPower
  );
  return Object.assign(
    () => {
      owner.climateReport = result.climate;
      const changed = new Set(result.changed);
      planned.forEach((site, i) => {
        if (changed.has(site.id) && sites[i]?.id === site.id)
          sites[i].irrigatedLitres = site.irrigatedLitres;
      });
      return result.changed;
    },
    { changed: result.changed, planned }
  );
}

export function removeSite(d: ColonyData, id: string) {
  if (d.aidPadId === id && d.aidState === 'reserved') d.aidState = 'used';
  delete d.flights[id];
  delete d.mines[id];
  delete d.names[id];
  delete d.stored[id];
  delete d.gardenReceipts[id];
  delete d.gardenReceipts['soy:' + id];
  delete d.gardenReceipts['packed:' + id];
  delete d.inlets[id];
  for (const [consumer, source] of Object.entries(d.inlets))
    if (source === id) delete d.inlets[consumer];
  delete d.layouts[id];
  delete d.disabled[id];
}

// Different Pinia roots must not share mutable publication targets, even
// when both bootstrap from the same worker cache. Histories are replaced
// wholesale on publication and are only ever edited in an owned draft.
function presentationData(): ColonyData {
  const row = savedRecord<ColonyData>(COLONY_KEY);
  return row
    ? { ...row, residents: row.residents.map((resident) => ({ ...resident })) }
    : initial();
}
export const useColonyStore = defineStore('colony', {
  state: () => ({
    data: presentationData(),
    climateReport: null as ClimateReport | null,
    preview: null as import('@/models/common/character/Workshop').Frame | null,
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
    reloadSharedSnapshot() {
      const saved = savedRecord<ColonyData>(COLONY_KEY);
      if (saved) publishColony(this.data, saved);
      else this.data = initial();
    },
    // Pure planners also power isolated previews. Only the explicit in-memory
    // adapter skips the inventory command and durable transaction.
    async edit(
      edit: ColonyEdit,
      owned?: OwnedColonyEdit,
      includeProduction = false,
      room?: RoomOwner
    ): Promise<boolean> {
      if (memoryOnly.has(this))
        return edit(this.data, includeProduction ? useProductionStore().data : undefined) !== false;
      try {
        return await (owned
          ? owned(edit, includeProduction)
          : withInventoryCommand(
              ({ editColony }) => editColony(edit, includeProduction),
              this,
              room
            ));
      } catch (error) {
        console.warn('Colony save failed', error);
        this.message = 'Local save failed. Free storage and try again.';
        return false;
      }
    },
    save() {
      return this.edit(() => true);
    },
    waterContext(): SpatialContext {
      return waterContext(this.data);
    },
    async initializeWaterFrame(room?: RoomOwner): Promise<boolean> {
      if (this.data.waterFrameBroken) {
        this.message = 'Water coordinate save needs recovery. Pumping paused to preserve stock.';
        return false;
      }
      if (this.data.waterFrame) return true;
      const { x, z } = WorldManager.getGlobalPlayerPosition();
      const ok = await this.edit(
        (d) => {
          if (d.waterFrameBroken) return false;
          d.waterFrame ??= { version: 1, origin: { x, z } };
        },
        undefined,
        undefined,
        room
      );
      if (!ok)
        this.message =
          'Water migration was not saved. Pumping paused; free browser storage and retry.';
      return ok;
    },
    surveyWater(point: { x: number; z: number }) {
      return surveyLocal(point, this.data.spent, this.waterContext());
    },
    setSite(
      field: 'layouts' | 'names' | 'inlets',
      id: string,
      value: string,
      owned?: OwnedColonyEdit,
      room?: RoomOwner
    ) {
      return this.edit(
        (d) => {
          if (value) d[field][id] = value;
          else delete d[field][id];
        },
        owned,
        undefined,
        room
      );
    },
    creditActivity(key: string, points: number, related: string[] = []) {
      return this.edit((d) => {
        if (
          !key ||
          Object.hasOwn(d.activityAwards, key) ||
          !Number.isSafeInteger(points) ||
          points <= 0
        )
          return false;
        d.activityAwards[key] = true;
        for (const item of related) d.activityAwards[item] = true;
        d.xp += points;
      });
    },
    creditDelivery(key: string, quantity: number, finished = false) {
      return this.edit((d) => {
        if (!Number.isSafeInteger(quantity) || quantity < 1) return false;
        const previous = d.deliveryRecords[key] ?? 0;
        if (quantity <= previous && !finished) return false;
        if (finished) delete d.deliveryRecords[key];
        else d.deliveryRecords[key] = quantity;
        d.xp += Number(quantity > previous);
      });
    },
    finishSite(blueprintId: string) {
      return this.edit((d) => {
        delete d.deliveryRecords['build:' + blueprintId];
        d.xp += buildingExperience(BuildRegistry.getById(blueprintId));
      });
    },
    ventCoolant(quantity: number, position: Point2, owned?: OwnedColonyEdit) {
      return this.edit((d) => {
        d.atmosphere = releaseCoolant(d.atmosphere, quantity, position);
      }, owned);
    },
    earn(points: number) {
      return this.edit((d) => {
        d.xp += points;
      });
    },
    upgrade(id: Skill) {
      return this.edit((d) => {
        const spec = skills[id];
        if (
          d.xp < spec.cost ||
          d.upgrades.includes(id) ||
          (spec.parent && !d.upgrades.includes(spec.parent as Skill))
        )
          return false;
        d.xp -= spec.cost;
        d.upgrades.push(id);
      });
    },
    identify(id: string, blueprintId = '') {
      return this.edit((d) => identify(d, id, blueprintId));
    },
    remove(id: string) {
      return this.edit((d) => {
        removeSite(d, id);
      });
    },
    canRequestAid(id: string, draft?: ColonyData, production = useProductionStore().data): boolean {
      const d = draft ?? this.data;
      if (isPioneerPadReserved(id)) return false;
      const trade = production.trades?.[id];
      if (trade?.escrow || (trade?.enabled && trade.phase !== 'complete')) return false;
      return d.aidState === 'available' || (d.aidState === 'reserved' && d.aidPadId === id);
    },
    setRoute(id: string, item: Cargo) {
      return this.edit(
        (d, production) => {
          if (isPioneerPadReserved(id)) {
            this.message = 'Pioneer is using this landing pad. Choose a free pad.';
            return false;
          }
          if (
            !cargo.includes(item) ||
            d.flights[id]?.waiting ||
            !this.canRequestAid(id, d, production)
          ) {
            this.message = 'Starter aid is limited to one shipment per world.';
            return false;
          }
          d.aidState = 'reserved';
          d.aidPadId = id;
          d.flights[id] = { item, enabled: true, elapsed: 0, waiting: 0 };
        },
        undefined,
        true
      );
    },
    toggleRoute(id: string) {
      return this.edit(
        (d, production) => {
          const route = d.flights[id];
          if (!route || route.waiting || (!route.enabled && !this.canRequestAid(id, d, production)))
            return false;
          route.enabled = !route.enabled;
        },
        undefined,
        true
      );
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
      if (this.busy || !this.data.flights[id]?.waiting) return;
      this.busy = true;
      try {
        const production = useProductionStore();
        const ok = await production.transact((draft) => {
          const d = draft.colony.data;
          const route = d.flights[id];
          if (!route?.waiting) throw Error('No cargo waiting.');
          const claim = route.legacyWaiting ? 'earth-aid-legacy:' + id : 'earth-aid-v1';
          const quantity = route.waiting;
          const claims = (draft.production.supplyClaims ??= {});
          const received = claims[claim];
          if (!received) {
            const stack = createCraftedItem(route.item, quantity);
            const plan = planInventoryAddition(
              draft.items,
              stack,
              useInventoryStore().maxInventorySize
            );
            if (plan.added !== quantity)
              throw Error('Clear inventory space first. Cargo remains on the pad.');
            draft.items = plan.items;
            claims[claim] = true;
          }
          route.waiting = route.elapsed = 0;
          route.enabled = false;
          draft.colony.stage({ landed: true, aidState: 'used' });
          return received
            ? 'Shipment receipt recovered. Cargo was already received.'
            : 'Received ' + quantity + ' × ' + route.item;
        });
        this.message = ok ? production.message : 'Transfer not saved. ' + production.message;
      } finally {
        this.busy = false;
      }
    },
    async dig(id: string, dx: number, dz: number) {
      if (this.busy) return;
      this.busy = true;
      try {
        const p = useProductionStore();
        await p.transact((draft) => {
          const d = draft.colony.data,
            mine = d.mines[id];
          if (d.disabled[id] || (mine ? Math.abs(dx) + Math.abs(dz) !== 1 : dx !== 0 || dz !== 0))
            throw Error('Select an adjacent cell.');
          const x = (mine?.x ?? 0) + dx,
            z = (mine?.z ?? 0) + dz;
          const cell = x + ',' + z;
          if (mine?.cells.includes(cell)) {
            mine.x = x;
            mine.z = z;
            draft.colony.stage();
            return 'Moved to ' + cell;
          }
          const cost = draft.colony.drillCost * (mine ? 1 : 2);
          if (d.charge < cost) throw Error('Charge the drill with surplus grid power.');
          const quantity = mine ? 2 : 4;
          const plan = planInventoryAddition(
            draft.items,
            createCraftedItem('regolith', quantity),
            useInventoryStore().maxInventorySize
          );
          if (plan.added !== quantity) throw Error('Clear inventory space first.');
          draft.items = plan.items;
          d.dug = true;
          d.charge -= cost;
          if (!mine) d.mines[id] = { cells: [cell], x, z };
          else {
            mine.cells.push(cell);
            mine.x = x;
            mine.z = z;
          }
          draft.colony.stage({ xp: d.xp + 1 });
          return 'Received ' + quantity + ' × regolith';
        });
        this.message = p.message;
      } finally {
        this.busy = false;
      }
    },
    async tick(
      sites: Site[],
      routes: Map<string, Circuit>,
      efficiency: number,
      surplus: number,
      generationKw?: ReadonlyMap<string, number>,
      siteEfficiency?: ReadonlyMap<string, number>
    ) {
      if (memoryOnly.has(this)) {
        const result = planTick(
          new ColonyDraft(this.data),
          sites,
          routes,
          efficiency,
          surplus,
          undefined,
          generationKw,
          siteEfficiency,
          undefined,
          () => efficiency
        );
        this.climateReport = result.climate;
        return result.changed;
      }
      let publish: ReturnType<typeof stageTick> | undefined;
      const ok = await this.edit(
        (d, production) => {
          publish = stageTick(
            this,
            new ColonyDraft(d),
            sites,
            routes,
            efficiency,
            surplus,
            production,
            generationKw,
            siteEfficiency
          );
        },
        undefined,
        true
      );
      if (!ok || !publish) {
        this.message = 'Colony save failed. Evacuation clock paused. Free storage and retry.';
        return [];
      }
      return publish();
    },
  },
});
