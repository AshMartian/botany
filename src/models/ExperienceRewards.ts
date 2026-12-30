import type { ICraftingRecipe } from '@/models/building/CraftingRecipe';
import type { IBuildObject } from '@/models/building/BuildObject';
import type { LineKind } from '@/models/building/SitePlan';
import type { ScannerMode } from '@/models/terrain/SurveyEquipment';

/** XP reflects the work committed, not the size of its output stack. */
export function craftExperience(recipe: ICraftingRecipe | undefined, batches: number): number {
  if (!recipe || !Number.isInteger(batches) || batches < 1 || batches > 100) return 0;
  const ingredients = Object.values(recipe.inputs).filter((amount) => amount > 0);
  if (!ingredients.length) return 0;
  const tier = Math.max(1, Math.min(3, Math.floor(recipe.tier)));
  const tool = recipe.tags.includes('Tool') || recipe.tags.includes('Equipment');
  const complex = ingredients.length >= 3;
  const substantial = ingredients.reduce((sum, amount) => sum + amount, 0) >= 12;
  return Math.min(5, tier + Number(tool) + Number(complex) + Number(substantial)) * batches;
}

/** Direct construction and completed worksites use the same blueprint reward. */
export function buildingExperience(blueprint: IBuildObject | undefined): number {
  if (!blueprint) return 2;
  return 2 * Math.max(1, Math.min(3, Math.floor(blueprint.tier)));
}

export function lineExperience(kind: LineKind): number {
  return { wire: 1, pipe: 2, belt: 3 }[kind] ?? 1;
}

/** Repeated scans retain their paid-work reward; new discoveries get one bonus. */
export function surveyExperience(mode: ScannerMode, discovered: boolean): number {
  return (mode === 'Directional' ? 2 : 1) + (discovered ? 2 : 0);
}

/** Credit only committed inventory grants, with underground ore worth more than soil. */
export function excavationExperience(grants: Record<string, number>): number {
  return Object.entries(grants).reduce((sum, [item, amount]) => {
    if (!Number.isSafeInteger(amount) || amount <= 0) return sum;
    return sum + amount * (item === 'iron_ore' || item === 'silica_ore' ? 2 : 1);
  }, 0);
}

export const activityExperience = {
  repair: 2,
  replaceBattery: 2,
  installBay: 3,
  expandFactory: 5,
  buildStarterLine: 5,
  collectCulture: 2,
  spliceSeeds: 4,
  studyFlowers: 3,
  harvestFlower: 1,
  plantFlower: 1,
  manageGarden: 2,
  managePlants: 1,
} as const;
