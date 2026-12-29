/** Upgrade catalog shared by structure inspectors, simulation, and rendering. */
export interface UpgradeStage {
  capacity: number;
  metric: string;
  unit: string;
  height: number;
  width: number;
  cost: Readonly<Record<string, number>>;
}
export interface UpgradeSite {
  blueprintId: string;
  upgradeLevel?: number;
}
const catalog: Readonly<Record<string, readonly UpgradeStage[]>> = {
  water_tank_01: [
    { metric: 'Capacity', unit: 'L', capacity: 96, height: 1, width: 1, cost: {} },
    {
      metric: 'Capacity',
      unit: 'L',
      capacity: 240,
      height: 1.4,
      width: 1,
      cost: { Iron: 8, Silicon: 3 },
    },
    {
      metric: 'Capacity',
      unit: 'L',
      capacity: 576,
      height: 1.7,
      width: 1.2,
      cost: { Iron: 16, Silicon: 6 },
    },
  ],
};
export function structureUpgradeStages(id: string): readonly UpgradeStage[] | undefined {
  return catalog[id];
}
export function structureUpgradeLevel(site: UpgradeSite): number {
  const stages = structureUpgradeStages(site.blueprintId);
  return stages &&
    Number.isInteger(site.upgradeLevel) &&
    site.upgradeLevel! >= 0 &&
    site.upgradeLevel! < stages.length
    ? site.upgradeLevel!
    : 0;
}
export function structureUpgrade(site: UpgradeSite): UpgradeStage | undefined {
  return structureUpgradeStages(site.blueprintId)?.[structureUpgradeLevel(site)];
}
export function nextStructureUpgrade(site: UpgradeSite): UpgradeStage | undefined {
  return structureUpgradeStages(site.blueprintId)?.[structureUpgradeLevel(site) + 1];
}
export function tankCapacity(site?: UpgradeSite): number {
  return site?.blueprintId === 'water_tank_01' ? (structureUpgrade(site)?.capacity ?? 96) : 96;
}

export const MAX_TANK_CAPACITY = Math.max(...catalog.water_tank_01.map((stage) => stage.capacity));
