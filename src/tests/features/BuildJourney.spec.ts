import { expect, it } from 'vitest';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import {
  blueprintJourney,
  blueprintPower,
  orderBlueprints,
  orderRecipes,
  portableRecipe,
  recipeJourney,
} from '@/models/building/BuildJourney';

it('keeps every real blueprint exactly once and guides the base through power, water, automation and advanced industry', () => {
  const source = BuildRegistry.getAllBlueprints();
  const ids = orderBlueprints([...source].reverse()).map((b) => b.id);
  expect(new Set(ids)).toEqual(new Set(source.map((b) => b.id)));
  expect(ids.length).toBe(source.length);
  const before = (a: string, b: string) => expect(ids.indexOf(a)).toBeLessThan(ids.indexOf(b));
  before('replicator_01', 'solar_array_01');
  before('solar_array_01', 'water_extractor_01');
  before('storage_depot_01', 'excavator_01');
  before('water_extractor_01', 'terrain_pad_01');
  before('rover_pad_01', 'terrain_pad_01');
  before('terrain_pad_01', 'industrial_factory_01');
  before('hydroponics_01', 'sabatier_01');
  expect(blueprintJourney('terrain_pad_01').hint).toMatch(/water.*not before/i);
  expect(blueprintJourney('storage_depot_01').hint).toMatch(/early/);
});

it('preserves caller data, stable unknown availability and ordering across affordability ticks', () => {
  const items = [
    { id: 'future_a', funded: false },
    { id: 'solar_array_01', funded: false },
    { id: 'replicator_01', funded: false },
    { id: 'future_b', funded: false },
  ];
  const initial = JSON.stringify(items);
  const first = orderBlueprints(items).map((b) => b.id);
  expect(JSON.stringify(items)).toBe(initial);
  expect(first).toEqual(['replicator_01', 'solar_array_01', 'future_a', 'future_b']);
  expect(orderBlueprints(items.map((b) => ({ ...b, funded: true }))).map((b) => b.id)).toEqual(
    first
  );
  expect(blueprintJourney('future_a').stage).toBe(7);
});

it('reads generation, exact draw and Terr-B internal power from real catalogs', () => {
  const power = (id: string) => {
    const bp = BuildRegistry.getById(id);
    if (!bp) throw Error(id);
    return blueprintPower(bp);
  };
  expect(power('replicator_01')).toBe('5 kW demand · 5 kW internal RTG');
  expect(power('solar_array_01')).toBe('12 kW generation');
  expect(power('excavator_01')).toBe('6 kW demand');
  expect(power('water_extractor_01')).toBe('8 kW demand');
  expect(power('rover_pad_01')).toBe('5 kW demand');
  expect(power('sabatier_01')).toBe('18 kW demand');
  expect(power('industrial_factory_01')).toMatch(/Variable/);
  expect(blueprintJourney('storage_depot_01').hint).toMatch(/300 m.*80 m/);
});

it('orders mechanical bootstrap, ore, power components and real ice before wet fallback and optional kits', () => {
  const recipes = CraftingRegistry.getAllRecipes();
  const ordered = orderRecipes(recipes);
  expect(ordered.map((r) => r.id).slice(0, 4)).toEqual([
    'craft_wire',
    'assemble_field_auger',
    'refine_iron_ore',
    'refine_silica_ore',
  ]);
  expect(ordered).toHaveLength(recipes.length);
  const index = (id: string) => ordered.findIndex((r) => r.id === id);
  expect(index('melt_water_ice')).toBeLessThan(index('mix_concrete'));
  expect(index('refine_silicon')).toBeGreaterThan(index('craft_solar_cell'));
  for (const recipe of recipes.filter(portableRecipe)) {
    expect(recipeJourney(recipe).label).toBe('Portable kits');
    expect(index(recipe.id)).toBeGreaterThan(index('refine_iron'));
  }
  const wet = recipes.find((r) => r.id === 'refine_iron');
  if (!wet) throw Error('Missing wet recipe');
  expect(recipeJourney(wet).hint).toMatch(/15 Regolith.*1 Water/);
  expect(recipeJourney(ordered[0]).hint).toMatch(/5 loose Iron.*2 Regolith/);
});
