import type { WorldPoint } from './Spatial';
export interface RecoveryClaim {
  id: string;
  buildingId: string;
  blueprintId: string;
  position: WorldPoint;
  stock: Record<string, number>;
  phase: 'reserved' | 'ready' | 'claimed';
}
export function salvageQuote(
  paid: Record<string, number> | undefined,
  resolve: (name: string) => string
): Record<string, number> {
  const stock: Record<string, number> = {};
  for (const [name, q] of Object.entries(paid ?? {})) {
    if (!Number.isFinite(q) || !Number.isInteger(q) || q < 0)
      throw new Error('Invalid paid-material record.');
    const amount = Math.floor(q * 0.5);
    if (amount) stock[resolve(name)] = (stock[resolve(name)] ?? 0) + amount;
  }
  return stock;
}
export function validRecovery(value: unknown): value is RecoveryClaim {
  const c = value as RecoveryClaim;
  return (
    !!c &&
    typeof c.id === 'string' &&
    typeof c.buildingId === 'string' &&
    typeof c.blueprintId === 'string' &&
    !!c.position &&
    [c.position.x, c.position.y, c.position.z].every(Number.isFinite) &&
    ['reserved', 'ready', 'claimed'].includes(c.phase) &&
    !!c.stock &&
    typeof c.stock === 'object' &&
    !Array.isArray(c.stock) &&
    Object.values(c.stock).every((q) => Number.isInteger(q) && q > 0)
  );
}
