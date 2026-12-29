import { describe, test, expect, vi, beforeEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { Vector3, Quaternion } from '@babylonjs/core';
import {
  BuildObject,
  BUILD_CATEGORIES,
  BuildRegistry,
  BuildRegistryStore,
  CraftingRegistry,
  CraftingRegistryStore,
  createCraftedItem,
} from '@/models/building';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';

// Mock IndexedDB so store persistence calls succeed in jsdom/node tests
vi.mock('idb', () => ({
  openDB: vi.fn().mockResolvedValue({
    get: vi.fn().mockResolvedValue([]),
    getAll: vi.fn().mockResolvedValue([]),
    put: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
  }),
}));

describe('BuildRegistry & CraftingRegistry', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  test('exposes all four build categories', () => {
    const ids = BUILD_CATEGORIES.map((c) => c.id);
    expect(ids).toEqual(['colony', 'terrain', 'terraforming', 'vehicles']);
    for (const category of BUILD_CATEGORIES) {
      expect(category.label.length).toBeGreaterThan(0);
      expect(category.description.length).toBeGreaterThan(0);
    }
  });

  test('pre-registers the complete starter blueprint catalog', () => {
    const all = BuildRegistry.getAllBlueprints();
    const ids = all.map((bp) => bp.id);

    expect(ids).toContain('replicator_01');
    expect(ids).toContain('solar_array_01');
    expect(ids).toContain('habitat_dome_01');
    expect(ids).toContain('water_extractor_01');
    expect(ids).toContain('terrain_pad_01');
    expect(ids).toContain('moss_seeder_01');
    expect(ids).toContain('rover_pad_01');

    const replicator = BuildRegistry.getById('replicator_01');
    expect(replicator?.resourceCost).toEqual({ Regolith: 3 });
    expect(replicator?.category).toBe('colony');
    expect(replicator?.proceduralPreset).toBe('replicator');
    expect(replicator?.prefabPath).toBe('/resources/graphics/prefabs/building/replicator.glb');

    const mossSeeder = BuildRegistry.getById('moss_seeder_01');
    expect(mossSeeder?.category).toBe('terraforming');
    expect(mossSeeder?.onPlacedEffect).toEqual({
      type: 'paint_moss',
      radius: 10,
      strength: 0.9,
    });

    const colonyBlueprints = BuildRegistry.getByCategory('colony');
    expect(colonyBlueprints.map((bp) => bp.id)).toEqual(
      expect.arrayContaining([
        'replicator_01',
        'solar_array_01',
        'habitat_dome_01',
        'water_extractor_01',
      ])
    );
  });

  test('supports registering custom blueprints in a registry instance', () => {
    const registry = new BuildRegistryStore();
    const custom = new BuildObject(
      'custom_beacon_01',
      'Comms Beacon',
      'Relays colony telemetry.',
      { Iron: 1 },
      '',
      Vector3.Zero(),
      {
        category: 'colony',
        tier: 2,
        tags: ['Comms'],
        proceduralPreset: 'generic',
      }
    );

    registry.registerBlueprint(custom);
    expect(registry.getById('custom_beacon_01')).toBe(custom);
    expect(registry.getAllBlueprints()).toHaveLength(1);
    expect(registry.getByCategory('colony')).toHaveLength(1);
    expect(registry.getByCategory('vehicles')).toHaveLength(0);
  });

  test('pre-registers starter crafting recipes and creates real inventory items', () => {
    const recipes = CraftingRegistry.getAllRecipes();
    expect(recipes.map((r) => r.id)).toEqual(
      expect.arrayContaining(['refine_iron', 'refine_silicon', 'melt_water_ice', 'craft_pickaxe'])
    );

    const pickaxeRecipe = CraftingRegistry.getById('craft_pickaxe');
    expect(pickaxeRecipe?.inputs).toEqual({ Iron: 2, Regolith: 2 });
    expect(pickaxeRecipe?.requiresBuildingId).toBe('replicator_01');

    const ironItem = createCraftedItem('iron', 2);
    expect(ironItem.id).toBe('iron');
    expect(ironItem.name).toBe('Iron');
    expect(ironItem.quantity).toBe(2);
    expect(ironItem.stackable).toBe(true);

    const pickaxeItem = createCraftedItem('pickaxe', 1);
    expect(pickaxeItem.id).toBe('pickaxe');
    expect(pickaxeItem.name).toBe('Pickaxe');
    expect(pickaxeItem.stackable).toBe(false);

    const customCraftingRegistry = new CraftingRegistryStore();
    customCraftingRegistry.registerRecipe({
      id: 'test_recipe',
      name: 'Test Recipe',
      description: 'Test',
      category: 'colony',
      tier: 1,
      inputs: { Regolith: 1 },
      outputItemId: 'iron',
      outputQuantity: 1,
      tags: ['Test'],
    });
    expect(customCraftingRegistry.getById('test_recipe')?.name).toBe('Test Recipe');
  });
});

describe('buildingStore resource checks, crafting, and placement', () => {
  let buildingStore: ReturnType<typeof useBuildingStore>;
  let inventoryStore: ReturnType<typeof useInventoryStore>;
  let playerStore: ReturnType<typeof usePlayerStore>;

  beforeEach(() => {
    setActivePinia(createPinia());
    buildingStore = useBuildingStore();
    inventoryStore = useInventoryStore();
    playerStore = usePlayerStore();
    playerStore.setPlayerId('player-alpha');
  });

  test('initializes with starter blueprints, recipes, and UI defaults', () => {
    expect(buildingStore.availableBlueprints.length).toBeGreaterThanOrEqual(7);
    expect(buildingStore.availableRecipes.length).toBeGreaterThanOrEqual(4);
    expect(buildingStore.activeTab).toBe('build');
    expect(buildingStore.activeCategory).toBe('all');
    expect(buildingStore.searchQuery).toBe('');
    expect(buildingStore.showAffordableOnly).toBe(false);
  });

  test('matches resources case-insensitively by item name or id across multiple stacks', async () => {
    inventoryStore.setItems([
      {
        ...createCraftedItem('regolith', 2),
        stackId: 'stack-1',
        position: { type: 'inventory', index: 0 },
      },
      {
        ...createCraftedItem('regolith', 3),
        stackId: 'stack-2',
        position: { type: 'inventory', index: 1 },
      },
    ]);

    expect(buildingStore.getResourceCount('Regolith')).toBe(5);
    expect(buildingStore.getResourceCount('regolith')).toBe(5);
    expect(buildingStore.getResourceCount('REGOLITH')).toBe(5);
    expect(buildingStore.canAffordCost({ regolith: 5 })).toBe(true);
    expect(buildingStore.canAffordCost({ Regolith: 6 })).toBe(false);
  });

  test('craftRecipe consumes inputs and adds crafted output to inventory', async () => {
    await inventoryStore.addItem('player-alpha', createCraftedItem('regolith', 17));
    await inventoryStore.addItem('player-alpha', createCraftedItem('water', 1));

    expect((await buildingStore.craftRecipe('refine_iron')).success).toBe(false);
    const check = buildingStore.canCraftRecipe('mix_concrete');
    expect(check.ok).toBe(true);

    const result = await buildingStore.craftRecipe('mix_concrete');
    expect(result.success).toBe(true);
    expect(buildingStore.getResourceCount('Regolith')).toBe(14);
    expect(buildingStore.getResourceCount('Concrete')).toBe(4);
    expect(buildingStore.getResourceCount('Water')).toBe(0);
  });

  test('craft_pickaxe enforces requiresBuildingId for replicator_01', async () => {
    await inventoryStore.addItem('player-alpha', createCraftedItem('iron', 2));
    await inventoryStore.addItem('player-alpha', createCraftedItem('regolith', 2));

    // Replicator not yet placed
    const blockedCheck = buildingStore.canCraftRecipe('craft_pickaxe');
    expect(blockedCheck.ok).toBe(false);
    expect(blockedCheck.reason).toContain('Replicator');

    const blockedResult = await buildingStore.craftRecipe('craft_pickaxe');
    expect(blockedResult.success).toBe(false);
    expect(buildingStore.getResourceCount('Iron')).toBe(2);
    expect(buildingStore.getResourceCount('Regolith')).toBe(2);

    // Place a replicator
    buildingStore.placedBuildings.push({
      id: 'replicator_instance_1',
      blueprintId: 'replicator_01',
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'player-alpha',
    });
    expect(buildingStore.hasPlacedBuilding('replicator_01')).toBe(true);

    const allowedCheck = buildingStore.canCraftRecipe('craft_pickaxe');
    expect(allowedCheck.ok).toBe(true);

    const crafted = await buildingStore.craftRecipe('craft_pickaxe');
    expect(crafted.success).toBe(true);
    expect(buildingStore.getResourceCount('Iron')).toBe(0);
    expect(buildingStore.getResourceCount('Regolith')).toBe(0);
    expect(buildingStore.getResourceCount('pickaxe')).toBe(1);
  });

  test('confirmPlacement consumes resources using playerStore.selfPlayerId and persists placed building', async () => {
    await inventoryStore.addItem('player-alpha', createCraftedItem('regolith', 4));

    buildingStore.selectBlueprintToBuild('replicator_01');
    expect(buildingStore.isPlacing).toBe(true);
    expect(buildingStore.selectedBlueprintId).toBe('replicator_01');

    buildingStore.setPlacementStatus(true);
    const pos = new Vector3(12, 3, -4);
    const rot = Quaternion.Identity();

    const placed = await buildingStore.confirmPlacement(pos, rot);
    expect(placed).toBe(true);
    expect(buildingStore.isPlacing).toBe(false);
    expect(buildingStore.selectedBlueprintId).toBeNull();
    expect(buildingStore.canPlace).toBe(false);
    expect(buildingStore.getResourceCount('Regolith')).toBe(1);

    expect(buildingStore.placedBuildings).toHaveLength(1);
    const saved = buildingStore.placedBuildings[0];
    expect(saved.blueprintId).toBe('replicator_01');
    expect(saved.placedByPlayerId).toBe('player-alpha');
    expect(saved.position).toEqual({ x: 12, y: 3, z: -4 });
  });

  test('confirmPlacement falls back to local_player and succeeds for 0-cost blueprints with empty inventory', async () => {
    // Clear playerId to simulate uninitialized playerStore in tests
    playerStore.selfPlayerId = undefined;

    const freeMarker = new BuildObject(
      'free_marker_01',
      'Survey Marker',
      'Zero-cost navigation stake.',
      {},
      '',
      Vector3.Zero(),
      {
        category: 'terrain',
        tier: 1,
        tags: ['Marker'],
        proceduralPreset: 'generic',
      }
    );
    buildingStore.registerBlueprint(freeMarker);

    buildingStore.selectBlueprintToBuild('free_marker_01');
    expect(buildingStore.isPlacing).toBe(true);

    buildingStore.setPlacementStatus(true);
    const placed = await buildingStore.confirmPlacement(
      new Vector3(1, 2, 3),
      Quaternion.Identity()
    );
    expect(placed).toBe(true);
    expect(buildingStore.placedBuildings).toHaveLength(1);
    expect(buildingStore.placedBuildings[0].placedByPlayerId).toBe('local_player');
  });
});
