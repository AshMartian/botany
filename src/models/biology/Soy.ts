import type { ProductionState } from '../machines/Production';
import { ringSlots } from './HomePlanters';

export const SOY_POTS = 14;
export const SOY_SECONDS = 30;
export const SOY_BUFFER = 8;
export const ENRICHED_POTS = SOY_POTS * 4;

/** Keep a pantry ration per resident plus the next arrival before exporting. */
export const foodReserve = (settlers: number) => settlers + 1;

export interface SoyTray {
  soil: boolean;
  planted: number;
  /** Seconds of growth at full supply, independent of the number of planted pots. */
  progress: number;
  auto: boolean;
  harvests: number;
  /** One enriched soil dose pays a bonus ration after 56 harvested pots. */
  enrichedPots?: number;
  bonusFood?: number;
  /** Lifetime rations. The colony receipts this counter separately from specialty fruit. */
  produce: number;
  /** Lifetime whole rations diverted to the outlet, excluded from pantry credits. */
  packed?: number;
  /** Uncredited fraction waiting for the next crop on a mixed tray. */
  packing?: number;
  biomass: number;
  /** Unreturned seeds are held here when the backpack has no space. */
  savedSeeds: number;
  lastSeeds: number;
  lastReplanted: boolean;
  lastBiomass: number;
}

export function newSoyTray(planted = 0): SoyTray {
  return {
    soil: planted > 0,
    planted,
    progress: 0,
    auto: true,
    harvests: 0,
    produce: 0,
    biomass: 0,
    savedSeeds: 0,
    lastSeeds: 0,
    lastReplanted: false,
    lastBiomass: 0,
  };
}

const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
export function validSoyTray(tray: SoyTray) {
  return (
    !!tray &&
    typeof tray.soil === 'boolean' &&
    typeof tray.auto === 'boolean' &&
    count(tray.planted) &&
    count(tray.savedSeeds) &&
    tray.planted + tray.savedSeeds <= SOY_POTS &&
    (tray.soil || !(tray.planted || tray.savedSeeds || tray.harvests)) &&
    Number.isFinite(tray.progress) &&
    tray.progress >= 0 &&
    tray.progress <= SOY_SECONDS &&
    (!tray.progress || !!tray.planted) &&
    count(tray.harvests) &&
    Number.isFinite(tray.produce) &&
    tray.produce >= 0 &&
    (tray.enrichedPots === undefined ||
      (tray.soil && count(tray.enrichedPots) && tray.enrichedPots <= ENRICHED_POTS)) &&
    (tray.bonusFood === undefined ||
      (count(tray.bonusFood) &&
        tray.bonusFood * 4 <= tray.harvests &&
        tray.bonusFood <= tray.produce)) &&
    tray.produce <= tray.harvests + (tray.bonusFood ?? 0) &&
    (tray.packed === undefined || (count(tray.packed) && tray.packed <= tray.produce)) &&
    (tray.packing === undefined ||
      (Number.isFinite(tray.packing) &&
        tray.packing > 0 &&
        tray.packing < 1 &&
        tray.packing + (tray.packed ?? 0) <= tray.produce + 1e-9)) &&
    count(tray.biomass) &&
    tray.biomass <= tray.produce &&
    count(tray.lastSeeds) &&
    tray.lastSeeds <= SOY_POTS &&
    typeof tray.lastReplanted === 'boolean' &&
    (tray.lastBiomass === 0 || tray.lastBiomass === 1)
  );
}

export function soySlots(production: ProductionState, id: string) {
  const pots = production.biology?.planters?.[id];
  return SOY_POTS - ringSlots.filter((slot) => pots?.[slot.id]).length;
}

/** A full tray takes 1 L/min. Specialty cups keep their own growth and fruit logic. */
export function soyDemand(production: ProductionState, id: string) {
  if (production.recovery?.['building:' + id]?.phase === 'reserved') return 0;
  const tray = production.soy?.[id];
  return tray?.soil && tray.planted && tray.progress < SOY_SECONDS
    ? Math.min(tray.planted, soySlots(production, id)) / SOY_POTS
    : 0;
}

/** One irrigation tick. Only a completed crop pays out. Keep the fractional
 * remainder as harvested pots to avoid losing biomass to rounding on mixed trays. */
export function advanceSoy(tray: SoyTray, litresPerMinute: number, room = Infinity) {
  if (!tray.soil || !tray.planted || (!(litresPerMinute > 0) && tray.progress < SOY_SECONDS))
    return;
  if (tray.progress < SOY_SECONDS)
    tray.progress += Math.min(1, (litresPerMinute * SOY_POTS) / tray.planted);
  if (tray.progress < SOY_SECONDS - 1e-9) return;
  const harvested = Math.round(tray.produce * SOY_POTS) + tray.planted;
  const produce = harvested / SOY_POTS;
  const bonus = Number(!!tray.enrichedPots && tray.enrichedPots <= tray.planted);
  // The arm waits with ripe pods and spends neither water nor soil until the whole crop fits.
  if (produce + bonus - tray.produce > room + 1e-9) {
    tray.progress = SOY_SECONDS;
    return;
  }
  if (tray.enrichedPots) tray.enrichedPots = Math.max(0, tray.enrichedPots - tray.planted);
  if (bonus) tray.bonusFood = (tray.bonusFood ?? 0) + bonus;
  tray.lastBiomass = Math.floor(produce) - Math.floor(tray.produce);
  tray.biomass += tray.lastBiomass;
  tray.produce = produce + bonus;
  tray.harvests++;
  tray.lastSeeds = tray.planted;
  tray.lastReplanted = tray.auto;
  // Auto-sow reuses exactly the seeds just harvested. It never spends from the pack.
  if (tray.auto) {
    tray.progress = Math.max(0, tray.progress - SOY_SECONDS);
  } else {
    tray.progress = 0;
    tray.savedSeeds += tray.planted;
    tray.planted = 0;
  }
}
