import { equipment } from '@/models/common/character/Workshop';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';

const recipes = CraftingRegistry.getAllRecipes().filter((r) => r.level && !r.retired);
export const parts = Object.entries(equipment(0, false, false, false)).flatMap(([slot, options]) =>
  Object.entries(options)
    .filter(([, gate]) => !!gate && slot !== 'right')
    .map(([name, gate]) => ({
      name: name + ' · ' + (slot === 'left' ? 'arms' : slot),
      gate,
    }))
);
export const levels = Array.from(
  { length: Math.max(5, ...recipes.map((r) => r.level ?? 1)) },
  (_, i) => {
    const level = i + 1;
    const tools = recipes
      .filter((r) => r.level === level)
      .map((r) => r.name.replace(/^(Craft|Assemble) /, ''));
    return {
      level,
      tools: [...new Set(tools)],
      gear: parts.filter((p) => p.gate === 'Level ' + level).map((p) => p.name),
    };
  }
);
export const milestones = [
  ...new Set(parts.filter((p) => !p.gate.startsWith('Level ')).map((p) => p.gate)),
];
export function availableUnlocks(level: number, remaining: Set<string>) {
  return new Set([
    ...levels.filter((row) => row.level <= level).flatMap((row) => row.tools),
    ...parts.filter((part) => !remaining.has(part.gate)).map((part) => part.name),
  ]);
}
