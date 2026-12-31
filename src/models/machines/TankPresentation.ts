import { CAPACITY } from './Irrigation';
import type { WaterCredit } from './UtilityTransfers';
export interface TankLedger {
  id: string;
  capacity?: number;
  stored: Readonly<Record<string, number>>;
  credits?: Readonly<Record<string, WaterCredit>> | readonly WaterCredit[];
  receipts?: Readonly<Record<string, boolean>>;
}
/** Available liquid is already committed. Pending refills reserve headroom but
 * never inflate the liquid gauge; receipted credits must not reserve twice. */
export function tankPresentation(ledger: TankLedger) {
  const stored = ledger.stored[ledger.id];
  const availableLitres =
    typeof stored === 'number' && Number.isFinite(stored) && stored > 0 ? stored : 0;
  const reservedLitres = Object.values(ledger.credits ?? {})
    .filter(
      (credit) =>
        credit.tankId === ledger.id &&
        credit.status === 'pending' &&
        !ledger.receipts?.[credit.id] &&
        Number.isFinite(credit.litres) &&
        credit.litres > 0
    )
    .reduce((sum, credit) => sum + credit.litres, 0);
  const capacity = ledger.capacity ?? CAPACITY;
  return {
    availableLitres,
    reservedLitres,
    capacityLitres: capacity,
    freeLitres: Math.max(0, capacity - availableLitres - reservedLitres),
    overflowLitres: Math.max(0, availableLitres - capacity),
    fill: Math.min(1, availableLitres / capacity),
  };
}
export type TankPresentation = ReturnType<typeof tankPresentation>;
