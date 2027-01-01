import { afterEach, expect, it, vi } from 'vitest';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { materialId } from '@/models/machines/MaterialAccess';

afterEach(() => vi.restoreAllMocks());

it('discovers the current recipe outputs once when resolving a material display name', () => {
  // Observe real catalog expansion, not a replacement lookup implementation.
  const expansions = vi.spyOn(CraftingRegistry, 'getAllRecipes');
  expect(materialId('Power Core')).toBe('power_core');
  expect(expansions.mock.calls.length).toBeLessThanOrEqual(1);
});

it('preserves case-insensitive IDs and display names without retaining retired outputs', () => {
  expect(materialId('IRON')).toBe('iron');
  expect(materialId('Power Core')).toBe('power_core');
  expect(materialId('Alternator')).toBe('alternator');
  const originals = CraftingRegistry.getAllRecipes(true).filter(
    (recipe) => recipe.outputItemId === 'alternator'
  );
  expect(originals.length).toBeGreaterThan(0);
  try {
    for (const recipe of originals)
      CraftingRegistry.registerRecipe({ ...recipe, retired: 'catalog-change-test' });
    expect(() => materialId('Alternator')).toThrow('Unsupported material: Alternator');
  } finally {
    for (const recipe of originals) CraftingRegistry.registerRecipe(recipe);
  }
  expect(materialId('Alternator')).toBe('alternator');
  expect(() => materialId('unregistered-material')).toThrow('Unsupported material');
});
