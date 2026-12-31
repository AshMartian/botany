import { afterEach, expect, it, vi } from 'vitest';
import { CraftingRegistry, type ICraftingRecipe } from '@/models/building/CraftingRecipe';
import { materialId } from '@/models/machines/MaterialAccess';
import { productionItem, productionItemIds } from '@/models/machines/Production';
const registry = Reflect.get(CraftingRegistry, 'recipes') as Map<string, ICraftingRecipe>;
const original = new Map(registry);
afterEach(() => {
  vi.restoreAllMocks();
  registry.clear();
  for (const recipe of original.values()) CraftingRegistry.registerRecipe(recipe);
});
function legacy(name: string) {
  const id = productionItemIds().find(
    (id) =>
      id.toLowerCase() === name.toLowerCase() ||
      productionItem(id).name.toLowerCase() === name.toLowerCase()
  );
  if (!id) throw new Error('Unsupported material: ' + name);
  return id;
}
function outcome(fn: () => string) {
  try {
    return { value: fn() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
it('preserves IDs, display names, case and unsupported-name behavior', () => {
  const names = new Set([
    'iron',
    'Iron',
    'IRON',
    'Wire',
    'silicon_wafer',
    'Silicon Wafer',
    'Frozen CO2',
    'water_ice',
    'Exchange Membrane',
    ' Iron',
    'unsupported material',
    ...productionItemIds().flatMap((id) => [id, productionItem(id).name, productionItem(id).name.toUpperCase()]),
  ]);
  for (const name of names)
    expect(outcome(() => materialId(name))).toEqual(outcome(() => legacy(name)));
  expect(productionItem('water_ice', 3)).toMatchObject({ id: 'water_ice', quantity: 3 });
  expect(productionItem('frozen_co2', 2)).toMatchObject({ id: 'frozen_co2', quantity: 2 });
  expect(() => productionItem('unsupported material')).toThrow('Unsupported production item.');
});
it('observes registration, replacement, direct edits, co-products and retirement on every lookup', () => {
  registry.clear();
  const recipe: ICraftingRecipe = {
    ...original.get('craft_wire')!,
    id: 'lookup-test',
    outputItemId: 'wire',
    byproducts: undefined,
  };
  CraftingRegistry.registerRecipe(recipe);
  expect(materialId('Wire')).toBe('wire');
  expect(() => materialId('Iron')).toThrow('Unsupported material: Iron');
  const replaced: ICraftingRecipe = { ...recipe, outputItemId: 'iron' };
  CraftingRegistry.registerRecipe(replaced);
  expect(materialId('Iron')).toBe('iron');
  expect(() => materialId('Wire')).toThrow('Unsupported material: Wire');
  replaced.outputItemId = 'silicon';
  expect(materialId('Silicon')).toBe('silicon');
  expect(() => materialId('Iron')).toThrow('Unsupported material: Iron');
  replaced.byproducts = { wire: 2 };
  expect(materialId('Wire')).toBe('wire');
  replaced.retired = 'archived test recipe';
  expect(() => materialId('Wire')).toThrow('Unsupported material: Wire');
  expect(materialId('Regolith')).toBe('regolith');
});
it('scans the live recipe registry once per lookup instead of once per candidate', () => {
  const scan = vi.spyOn(CraftingRegistry, 'getAllRecipes');
  outcome(() => legacy('unsupported material'));
  const oldCalls = scan.mock.calls.length;
  expect(oldCalls).toBeGreaterThan(10);
  scan.mockClear();
  expect(outcome(() => materialId('unsupported material'))).toEqual({
    error: 'Unsupported material: unsupported material',
  });
  expect(scan).toHaveBeenCalledTimes(1);
  scan.mockClear();
  expect(materialId('Silicon Wafer')).toBe('silicon_wafer');
  expect(scan).toHaveBeenCalledTimes(1);
});
