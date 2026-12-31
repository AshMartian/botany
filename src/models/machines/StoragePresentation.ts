import { bufferCapacity, type ProductionSite, type ProductionState } from './Production';

/** One visual vocabulary for sealed storage crates and the inventory console. */
export const STORAGE_GROUPS = [
  { id: 'minerals', label: 'Minerals', color: '#edaa66' },
  { id: 'volatiles', label: 'Fluids & ice', color: '#72d7f2' },
  { id: 'components', label: 'Components', color: '#a6dc89' },
] as const;
export type StorageGroup = (typeof STORAGE_GROUPS)[number]['id'];
export function storageGroup(itemId: string): StorageGroup {
  if (['regolith', 'iron', 'aluminium', 'lithium', 'silicon', 'iron_ore', 'silica_ore', 'slag'].includes(itemId)) return 'minerals';
  if (['water', 'water_ice', 'frozen_co2', 'oxygen', 'hydrogen', 'methane'].includes(itemId))
    return 'volatiles';
  return 'components';
}
function entries(stock: Readonly<Record<string, number>> = {}) {
  return Object.entries(stock)
    .filter(([, quantity]) => Number.isFinite(quantity) && quantity > 0)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, quantity]) => ({ id, quantity, group: storageGroup(id) }));
}

/** A custody line is outside the buffer already: never subtract or credit it twice. */
export interface StorageMovement {
  id: string;
  direction: 'incoming' | 'outbound';
  custody: 'rover' | 'export' | 'import';
  items: ReturnType<typeof entries>;
}
/** Read-only projection; this function cannot reserve, transfer or manufacture items. */
export function storagePresentation(
  site: Pick<ProductionSite, 'id' | 'blueprintId'>,
  state: Readonly<ProductionState>
) {
  const items = entries(state.units[site.id]?.stock);
  const used = items.reduce((n, item) => n + item.quantity, 0);
  const capacity = bufferCapacity(site.blueprintId);
  const movements: StorageMovement[] = [];
  for (const [id, unit] of Object.entries(state.units)) {
    if (!unit.cargo || !(unit.cargo.quantity > 0)) continue;
    const direction =
      unit.destinationId === site.id
        ? 'incoming'
        : unit.sourceId === site.id
          ? 'outbound'
          : undefined;
    if (direction)
      movements.push({
        id: 'rover:' + id,
        direction,
        custody: 'rover',
        items: entries({ [unit.cargo.itemId]: unit.cargo.quantity }),
      });
  }
  for (const [id, order] of Object.entries(state.trades ?? {})) {
    const manifest = order.escrow;
    if (!manifest) continue;
    if (manifest.kind === 'export' && order.sourceId === site.id)
      movements.push({
        id: 'trade:' + id,
        direction: 'outbound',
        custody: 'export',
        items: entries(manifest.stock),
      });
    if (manifest.kind === 'import' && order.destinationId === site.id)
      movements.push({
        id: 'trade:' + id,
        direction: 'incoming',
        custody: 'import',
        items: entries(manifest.stock),
      });
  }
  return {
    items,
    used,
    capacity,
    free: Math.max(0, capacity - used),
    overflow: Math.max(0, used - capacity),
    fill: capacity > 0 ? Math.min(1, used / capacity) : 0,
    groups: STORAGE_GROUPS.map((group) => {
      const quantity = items
        .filter((item) => item.group === group.id)
        .reduce((n, item) => n + item.quantity, 0);
      return { ...group, quantity, fill: capacity > 0 ? Math.min(1, quantity / capacity) : 0 };
    }),
    movements,
  };
}
export type StoragePresentation = ReturnType<typeof storagePresentation>;
