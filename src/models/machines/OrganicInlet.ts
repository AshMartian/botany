/** Leave the final buffer slot for a missing co-ingredient. A full chamber
 * needs a complete batch to run, regardless of which inlet was faster. */
export function organicRoom(
  blueprintId: string,
  stock: Readonly<Record<string, number>> | undefined,
  item: string,
  capacity: number
) {
  const digest = blueprintId === 'digester_01';
  if (!digest && blueprintId !== 'soil_reclaimer_01') return Infinity;
  const base = digest ? 'water' : 'regolith';
  const alternate = digest ? 'food' : 'nutrients';
  if (item !== base && item !== alternate && item !== 'biomass') return 0;
  const missingOther =
    item === base ? !stock?.[alternate] && !stock?.biomass : !stock?.[base];
  const used = Object.values(stock ?? {}).reduce((n, quantity) => n + quantity, 0);
  return Math.max(0, capacity - used - Number(missingOther));
}
