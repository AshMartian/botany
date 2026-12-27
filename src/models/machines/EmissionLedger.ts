import type { ProductionSite, ProductionState } from './Production';
/** Species-specific process units, not kg, CO2-equivalent or temperature. */
export interface EmissionAmounts {
  co2Captured: number;
  coVented: number;
}
export interface SiteEmissions extends EmissionAmounts {
  position?: { x: number; y: number; z: number };
}
export interface EmissionLedger {
  version: 1;
  totals: EmissionAmounts;
  sites: Record<string, SiteEmissions>;
}
function amounts(v: unknown): v is EmissionAmounts {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const q = v as EmissionAmounts;
  return [q.co2Captured, q.coVented].every((n) => Number.isSafeInteger(n) && n >= 0);
}
export function validEmissions(v: unknown): v is EmissionLedger {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const e = v as EmissionLedger;
  if (
    e.version !== 1 ||
    !amounts(e.totals) ||
    !e.sites ||
    typeof e.sites !== 'object' ||
    Array.isArray(e.sites)
  )
    return false;
  let captured = 0,
    vented = 0;
  for (const [id, site] of Object.entries(e.sites)) {
    if (!id || !amounts(site)) return false;
    if (
      site.position !== undefined &&
      (!site.position ||
        ![site.position.x, site.position.y, site.position.z].every(Number.isFinite))
    )
      return false;
    captured += site.co2Captured;
    vented += site.coVented;
  }
  return captured === e.totals.co2Captured && vented === e.totals.coVented;
}
export function recordEmission(
  state: ProductionState,
  site: ProductionSite,
  event: EmissionAmounts
) {
  if (!amounts(event)) throw new Error('Invalid process emissions.');
  if (!event.co2Captured && !event.coVented) return;
  const budget = (state.emissions ??= {
    version: 1,
    totals: { co2Captured: 0, coVented: 0 },
    sites: {},
  });
  const prior = Object.hasOwn(budget.sites, site.id) ? budget.sites[site.id] : undefined;
  const next: SiteEmissions = {
    co2Captured: (prior?.co2Captured ?? 0) + event.co2Captured,
    coVented: (prior?.coVented ?? 0) + event.coVented,
  };
  const p = site.globalPosition ?? prior?.position;
  if (p) next.position = { x: p.x, y: p.y, z: p.z };
  Object.defineProperty(budget.sites, site.id, {
    value: next,
    writable: true,
    enumerable: true,
    configurable: true,
  });
  budget.totals.co2Captured += event.co2Captured;
  budget.totals.coVented += event.coVented;
}
export function emissionReadout(state: Pick<ProductionState, 'emissions'>, siteId: string) {
  const local = state.emissions?.sites[siteId];
  return {
    local: { co2Captured: local?.co2Captured ?? 0, coVented: local?.coVented ?? 0 },
    global: { ...(state.emissions?.totals ?? { co2Captured: 0, coVented: 0 }) },
    temperatureEffect: 'Not modelled',
  };
}
