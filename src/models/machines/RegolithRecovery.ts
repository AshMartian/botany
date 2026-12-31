/** Mass per unit of Regolith, in millionths. See docs/gameplay-v1/REGOLITH_RECOVERY.md.
 * Soil abundance is distinct from separation efficiency and from the size of
 * one inventory item. A lithium dose is much smaller than an iron billet.
 */
export const metals = ['iron', 'silicon', 'aluminium', 'lithium'] as const;
export type Metal = (typeof metals)[number];
export type Residue = Record<Metal, number>;
export const assay = {
  iron: { ppm: 144000, item: 1000000, wet: 50, dry: 25 },
  silicon: { ppm: 200400, item: 1000000, wet: 50, dry: 25 },
  aluminium: { ppm: 49900, item: 310000, wet: 80, dry: 80 },
  lithium: { ppm: 10, item: 400, wet: 90, dry: 50 },
} as const;
const charges = {
  refine_iron: { regolith: 15, water: 1, target: 'iron' },
  refine_silicon: { regolith: 15, water: 1, target: 'silicon' },
  recover_aluminium: { regolith: 8, water: 0, target: 'aluminium' },
  recover_lithium: { regolith: 45, water: 3, target: 'lithium' },
} as const;

export function soilCharge(id: string) {
  if (Object.hasOwn(charges, id)) return charges[id as keyof typeof charges];
}

export function validResidue(value: Residue | undefined) {
  return (
    value === undefined ||
    (!!value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === metals.length &&
      metals.every(
        (id) => Number.isSafeInteger(value[id]) && value[id] >= 0 && value[id] < assay[id].item
      ))
  );
}

/** Pure preview. Commit the returned residue only when the paid inputs leave
 * the hopper. Factory bays share their building's separator in tick order. */
export function recoverSoil(id: string, carry?: Residue, batches = 1) {
  const charge = soilCharge(id);
  if (!charge) return;
  const residue = {} as Residue;
  const outputs: Record<string, number> = {};
  const possible: Record<string, number> = {};
  for (const metal of [charge.target, ...metals.filter((m) => m !== charge.target)]) {
    const rule = assay[metal];
    const perUnit = (rule.ppm * (charge.water ? rule.wet : rule.dry)) / 100;
    const recovered = perUnit * charge.regolith * batches;
    const total = (carry?.[metal] ?? 0) + recovered;
    residue[metal] = total % rule.item;
    const count = Math.floor(total / rule.item);
    if (count) outputs[metal] = count;
    possible[metal] = Math.ceil(recovered / rule.item);
  }
  return { outputs, residue, possible };
}

export function soilRecipe(id: keyof typeof charges) {
  const { regolith, water, target } = charges[id];
  const first = recoverSoil(id);
  if (!first) throw Error('Unknown regolith recipe.');
  const { [target]: outputQuantity, ...byproducts } = first.outputs;
  const inputs: Record<string, number> = { Regolith: regolith };
  if (water) inputs.Water = water;
  return {
    id,
    inputs,
    outputItemId: target,
    outputQuantity,
    byproducts,
  };
}
