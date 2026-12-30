import type { ProductionSite } from './Production';
import { worldPosition, regionalDistance, type Point2 } from './Spatial';
import { STORAGE_ACCESS_RADIUS } from './MaterialAccess';

// One pad at each settlement, each with its own short ground leg.
export function padDistance(a: ProductionSite, b: ProductionSite, origin: Point2) {
  return regionalDistance(worldPosition(a, origin), worldPosition(b, origin), origin);
}
export function distantPad(a: ProductionSite, b: ProductionSite, origin: Point2) {
  return (
    a.id !== b.id &&
    b.blueprintId === 'landing_pad_01' &&
    padDistance(a, b, origin) > STORAGE_ACCESS_RADIUS
  );
}
export function servesDepot(pad: ProductionSite, zone: ProductionSite, origin: Point2) {
  return zone.blueprintId === 'storage_depot_01' && padDistance(pad, zone, origin) <= 80;
}
