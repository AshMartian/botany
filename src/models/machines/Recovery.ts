import { MAX_FLOOR_MODULES } from '@/models/building/FactoryLayout';
import { validResidue, type Residue } from './RegolithRecovery';
import { POWERPACK, validPowerpack } from './Powerpack';
import { GRID_BATTERY } from './FactoryEnergy';
import type { WorldPoint } from './Spatial';
import { structureUpgradeStages } from '@/models/building/StructureUpgrades';

export type RecoveryMode = 'pack' | 'salvage';

/** A serial number on the inventory kit refers to this durable record. The
 * item never carries its own copy of the paid bill or machine state. */
export interface PackedBuilding {
  paidMaterials: Record<string, number>;
  upgradeLevel?: number;
  condition?: number;
  energyWh?: number;
  expanded?: true | number;
  chargeKwh?: number;
  reserveKwh?: number;
  powerpackModules?: number;
  residue?: Residue;
  deployedAs?: string;
}

export function packedClaimId(itemId?: string) {
  return itemId?.startsWith('packed:') ? itemId.slice('packed:'.length) : undefined;
}

export interface RecoveryClaim {
  id: string;
  buildingId: string;
  blueprintId: string;
  position: WorldPoint;
  stock: Record<string, number>;
  kit?: PackedBuilding;
  phase: 'reserved' | 'ready' | 'claimed';
}
export function salvageQuote(
  paid: Record<string, number> | undefined,
  resolve: (name: string) => string
): Record<string, number> {
  const stock: Record<string, number> = {};
  for (const [name, q] of Object.entries(paid ?? {})) {
    if (!Number.isSafeInteger(q) || q < 0) throw new Error('Invalid paid-material record.');
    const amount = Math.floor(q * 0.5);
    if (amount) stock[resolve(name)] = (stock[resolve(name)] ?? 0) + amount;
  }
  return stock;
}

function validKit(c: RecoveryClaim, kit: PackedBuilding) {
  const optionalAmount = (v: number | undefined, max: number) =>
    v === undefined || (Number.isFinite(v) && v >= 0 && v <= max);
  const stages = structureUpgradeStages(c.blueprintId);
  const level = kit?.upgradeLevel;
  const upgradePaid =
    level === undefined ||
    (Number.isSafeInteger(level) &&
      level >= 0 &&
      !!stages &&
      level < stages.length &&
      Object.entries(
        stages.slice(1, level + 1).reduce<Record<string, number>>((cost, stage) => {
          for (const [item, amount] of Object.entries(stage.cost))
            cost[item] = (cost[item] ?? 0) + amount;
          return cost;
        }, {})
      ).every(([item, amount]) => (kit.paidMaterials?.[item] ?? 0) >= amount));
  return (
    !!kit &&
    c.id === 'building:' + c.buildingId &&
    // A packed garden also returns its contents. Never restore those inputs
    // a second time when deploying the empty structure.
    (!Object.keys(c.stock).length ||
      (c.blueprintId === 'hydroponics_01' &&
        c.phase !== 'claimed' &&
        c.stock.soil === 1 &&
        Object.keys(c.stock).every((id) => ['soil', 'soy_seed', 'biomass'].includes(id)) &&
        (c.stock.soy_seed ?? 0) <= 14)) &&
    !!kit.paidMaterials &&
    typeof kit.paidMaterials === 'object' &&
    !Array.isArray(kit.paidMaterials) &&
    Object.values(kit.paidMaterials).every((q) => Number.isSafeInteger(q) && q >= 0) &&
    upgradePaid &&
    optionalAmount(kit.condition, 100) &&
    optionalAmount(kit.energyWh, 200) &&
    (kit.energyWh === undefined || c.blueprintId === 'hauler_01') &&
    (kit.expanded === undefined ||
      ((kit.expanded === true ||
        (Number.isInteger(kit.expanded) &&
          Number(kit.expanded) >= 1 &&
          Number(kit.expanded) <= MAX_FLOOR_MODULES)) &&
        c.blueprintId === 'industrial_factory_01')) &&
    validResidue(kit.residue) &&
    (kit.residue === undefined ||
      ['refinery_01', 'industrial_factory_01', 'replicator_01'].includes(c.blueprintId)) &&
    (kit.powerpackModules !== undefined
      ? c.blueprintId === POWERPACK.host && validPowerpack(kit)
      : kit.reserveKwh === undefined ||
        (c.blueprintId === GRID_BATTERY.host &&
          optionalAmount(kit.reserveKwh, GRID_BATTERY.capacityKwh))) &&
    (kit.chargeKwh === undefined ||
      (c.blueprintId === 'industrial_factory_01' && optionalAmount(kit.chargeKwh, 0.25))) &&
    (kit.deployedAs === undefined ||
      (c.phase === 'claimed' && typeof kit.deployedAs === 'string' && !!kit.deployedAs))
  );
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
    Object.values(c.stock).every((q) => Number.isSafeInteger(q) && q > 0) &&
    (c.kit === undefined || validKit(c, c.kit))
  );
}
