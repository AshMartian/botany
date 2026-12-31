import { BELT_TRAVEL, beltSpeed, type SiteLine } from '@/models/building/SitePlan';
import { spanRateLimit } from '@/models/machines/ConveyorRouting';

// Installed branch readouts use live drive. A quote describes the full-power
// span limit, before competing loads, available power and receiver demand.
export function conveyorRate(drive: number, sharedSpan?: SiteLine) {
  return sharedSpan ? spanRateLimit(sharedSpan, drive) : (60 * drive) / BELT_TRAVEL;
}

export function nominalRate(fast: boolean, shared: boolean, line?: SiteLine) {
  if (shared && !line?.surveyLength) return fast ? 'Fast' : 'Standard';
  const limit = conveyorRate(beltSpeed({ fast }, 1), shared ? line : undefined);
  return 'Max ' + (shared ? Math.floor(limit * 10) / 10 : Number(limit.toFixed(1))) + '/min';
}
