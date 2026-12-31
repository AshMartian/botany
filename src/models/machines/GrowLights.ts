import { STREET_LIGHT } from '@/models/building/StreetLightSpec';
// Supplemental fixtures are part of each building's existing nameplate
// rating. Pumps, environmental controls and other loads still run at noon.
const lampCapacity = new Map([
  [STREET_LIGHT.id, STREET_LIGHT.kw],
  ['hydroponics_01', 2],
  ['mycelium_dome_01', 2],
  ['habitat_dome_01', 0.5],
  ['residential_tower_01', 1],
]);
export function lampKw(blueprintId: string) {
  return lampCapacity.get(blueprintId) ?? 0;
}

// Daylight enough for the canopy at half of clear overhead sun. Dust and
// low sun both reduce the usable light, including during a long polar day.
export function requestedLight(solarFactor: number, blueprintId?: string) {
  // Streets need less light than crops. Fade up at dusk and in heavy dust.
  if (blueprintId === STREET_LIGHT.id) return Math.min(1, Math.max(0, 1 - solarFactor / 0.18));
  return Math.min(1, Math.max(0, 1 - solarFactor * 2));
}

export interface GrowLight {
  /** Fraction of full brightness actually powered. */
  level: number;
  /** Grid demand for the entire site, including the wiring discount. */
  demandKw: number;
}
