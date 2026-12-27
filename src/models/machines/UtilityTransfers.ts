export interface WaterCredit {
  id: string;
  tankId: string;
  litres: number;
  status: 'pending' | 'applied' | 'refunded';
}
export interface WaterOutbox {
  tankId: string;
  litres: number;
  xp?: number;
}
export function waterAmount(litres: number) {
  if (!Number.isInteger(litres) || litres < 1 || litres > 24)
    throw new Error('Choose 1–24 whole litres.');
}
export function validWaterCredit(value: unknown): value is WaterCredit {
  const c = value as WaterCredit;
  return (
    !!c &&
    typeof c.id === 'string' &&
    typeof c.tankId === 'string' &&
    Number.isInteger(c.litres) &&
    c.litres >= 1 &&
    c.litres <= 24 &&
    ['pending', 'applied', 'refunded'].includes(c.status)
  );
}
