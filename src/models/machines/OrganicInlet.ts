/** Leave the final buffer slot for a missing co-ingredient. A full chamber
 * needs a complete batch to run, regardless of which inlet was faster. */
export function organicRoom(
  blueprintId: string,
  stock: Readonly<Record<string, number>> | undefined,
  item: string,
  capacity: number
) {
  if (blueprintId === 'hydroponics_01')
    return item === 'enriched_soil' && !stock?.enriched_soil ? 1 : 0;
  const digest = blueprintId === 'digester_01';
  if (!digest && blueprintId !== 'soil_reclaimer_01') return Infinity;
  const base = digest ? 'water' : 'regolith';
  const alternatives = digest ? ['spoiled_food', 'biomass', 'food'] : ['nutrients', 'biomass'];
  if (item !== base && !alternatives.includes(item)) return 0;
  const missingOther = item === base ? !alternatives.some((id) => stock?.[id]) : !stock?.[base];
  const used = Object.values(stock ?? {}).reduce((n, quantity) => n + quantity, 0);
  return Math.max(0, capacity - used - Number(missingOther));
}
