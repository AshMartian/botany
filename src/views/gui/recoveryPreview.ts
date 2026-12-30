import { EXPANSION_COST } from '@/models/machines/FactoryBays';
import { salvageQuote } from '@/models/machines/Recovery';
import { materialId } from '@/models/machines/MaterialAccess';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import type { ProductionState } from '@/models/machines/Production';

export function recoveryPreview(site: PlacedBuildingData, production: ProductionState) {
  const paid = { ...site.paidMaterials };
  if (production.units[site.id]?.expanded) {
    for (const [name, n] of Object.entries(EXPANSION_COST)) paid[name] = (paid[name] ?? 0) + n;
  }
  const links = [...(production.lines ?? []), ...(production.transitPlans ?? [])].filter(
    (line) => line.from === site.id || line.to === site.id
  ).length;
  try {
    const recovered = salvageQuote(paid, materialId);
    const payouts = Object.entries(recovered)
      .map(([id, n]) => n + ' ' + getItemDisplayName(id))
      .join(' · ');
    const losses = Object.entries(paid)
      .filter(([, n]) => n > 0)
      .map(([name, n]) => n - (recovered[materialId(name)] ?? 0) + ' ' + name)
      .join(' · ');
    return {
      recover: payouts
        ? 'Recover ' + payouts + ' within 8 m of this site.'
        : 'No parts to recover.',
      lost: losses ? 'Lose ' + losses + '.' : 'No recorded payment.',
      links,
    };
  } catch {
    return undefined;
  }
}
