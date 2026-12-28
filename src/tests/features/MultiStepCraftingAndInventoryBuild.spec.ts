import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/vue';
import { h } from 'vue';
import '@testing-library/jest-dom';
import { setActivePinia, createPinia } from 'pinia';
import { NullEngine, Scene, Vector3, Quaternion } from '@babylonjs/core';
import { BuildRegistry, CraftingRegistry, createCraftedItem } from '@/models/building';
import { createProceduralBuilding } from '@/models/building/ProceduralBuildingBuilder';
import {
  Wire,
  SiliconWafer,
  SolarCell,
  RotorBlade,
  PowerCore,
  SolarArrayKit,
  WindTurbineKit,
  PowerPylonKit,
  ReplicatorKit,
} from '@/models/inventory/items';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import Inventory from '@/views/gui/Inventory.vue';

// Mock child components for Inventory UI test
vi.mock('@/views/gui/Hotbar.vue', () => ({
  default: {
    name: 'Hotbar',
    render() {
      return h('div', { 'data-testid': 'hotbar-component' }, 'Hotbar Mock');
    },
  },
}));

vi.mock('@/views/gui/InventoryItem.vue', () => ({
  default: {
    name: 'InventoryItem',
    props: {
      item: { type: Object, required: false },
    },
    setup(props: { item?: { name?: string } }) {
      return () => h('div', { 'data-testid': 'inventory-item' }, props.item?.name ?? 'Item Mock');
    },
  },
}));

// Mock IndexedDB
vi.mock('idb', () => ({
  openDB: vi.fn().mockResolvedValue({
    get: vi.fn().mockResolvedValue([]),
    getAll: vi.fn().mockResolvedValue([]),
    put: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
  }),
}));

describe('Multi-Step Crafting Chains & Inventory Build / Place', () => {
  let buildingStore: ReturnType<typeof useBuildingStore>;
  let inventoryStore: ReturnType<typeof useInventoryStore>;
  let playerStore: ReturnType<typeof usePlayerStore>;

  beforeEach(() => {
    vi.clearAllMocks();
    setActivePinia(createPinia());
    buildingStore = useBuildingStore();
    inventoryStore = useInventoryStore();
    playerStore = usePlayerStore();
    playerStore.setPlayerId('player-craft-1');
  });

  test('registers Wind Turbine, Power Pylon, Solar Array power metadata and component/kit items', () => {
    const solar = BuildRegistry.getById('solar_array_01');
    expect(solar?.powerOutputKw).toBe(12);
    expect(solar?.resourceCost).toEqual({ 'Photovoltaic Cell': 2, Wire: 2, Iron: 1 });

    const turbine = BuildRegistry.getById('wind_turbine_01');
    expect(turbine?.proceduralPreset).toBe('wind_turbine');
    expect(turbine?.powerOutputKw).toBe(18);
    expect(turbine?.footprintRadius).toBe(2.0);
    expect(turbine?.resourceCost).toEqual({ 'Rotor Blade': 3, Alternator: 1, Wire: 2 });

    const pylon = BuildRegistry.getById('power_pylon_01');
    expect(pylon?.proceduralPreset).toBe('power_pylon');
    expect(pylon?.powerRelayRadius).toBe(24);
    expect(pylon?.footprintRadius).toBe(1.0);
    expect(pylon?.resourceCost).toEqual({ Iron: 2, Wire: 3 });

    expect(new Wire().maxStackSize).toBe(50);
    expect(new SiliconWafer().maxStackSize).toBe(30);
    expect(new SolarCell().name).toBe('Photovoltaic Cell');
    expect(new RotorBlade().maxStackSize).toBe(20);
    expect(new PowerCore().maxStackSize).toBe(10);

    expect(new SolarArrayKit().placeableBlueprintId).toBe('solar_array_01');
    expect(new WindTurbineKit().placeableBlueprintId).toBe('wind_turbine_01');
    expect(new PowerPylonKit().placeableBlueprintId).toBe('power_pylon_01');
    expect(new ReplicatorKit().placeableBlueprintId).toBe('replicator_01');
    expect(new WindTurbineKit().maxStackSize).toBe(5);

    // Ensure inventoryStore.createItemClassFromId resolves every new component & kit cleanly
    expect(inventoryStore.createItemClassFromId('wire', 3)?.id).toBe('wire');
    expect(inventoryStore.createItemClassFromId('wind_turbine_kit', 1)?.placeableBlueprintId).toBe(
      'wind_turbine_01'
    );

    const recipeIds = CraftingRegistry.getAllRecipes().map((r) => r.id);
    expect(recipeIds).toEqual(
      expect.arrayContaining([
        'craft_wire',
        'craft_silicon_wafer',
        'craft_rotor_blade',
        'craft_solar_cell',
        'craft_power_core',
        'craft_solar_array_kit',
        'craft_wind_turbine_kit',
        'craft_power_pylon_kit',
        'craft_replicator_kit',
      ])
    );
  });

  test('executes full multi-step Solar Array Kit chain: Raw Ore/Iron/Silicon -> Wire + Silicon Wafer -> Photovoltaic Cell -> Solar Array Kit', async () => {
    // Provide actual vein ore plus existing refined material.
    await inventoryStore.addItem('player-craft-1', createCraftedItem('iron_ore', 2));
    await inventoryStore.addItem('player-craft-1', createCraftedItem('silica_ore', 2));
    await inventoryStore.addItem('player-craft-1', createCraftedItem('iron', 4));
    await inventoryStore.addItem('player-craft-1', createCraftedItem('silicon', 3));

    // Refine 2 ore per material -> total 5 Iron, 4 Silicon.
    expect((await buildingStore.craftRecipe('refine_iron_ore')).success).toBe(true);
    expect((await buildingStore.craftRecipe('refine_silica_ore')).success).toBe(true);
    expect(buildingStore.getResourceCount('Regolith')).toBe(0);
    expect(buildingStore.getResourceCount('Iron')).toBe(5);
    expect(buildingStore.getResourceCount('Silicon')).toBe(4);

    // Step 1: Craft Wire x2 (4 Iron -> 6 Wire) and Silicon Wafer x2 (4 Silicon -> 4 Silicon Wafer)
    expect((await buildingStore.craftRecipe('craft_wire')).success).toBe(true);
    expect((await buildingStore.craftRecipe('craft_wire')).success).toBe(true);
    expect((await buildingStore.craftRecipe('craft_silicon_wafer')).success).toBe(true);
    expect((await buildingStore.craftRecipe('craft_silicon_wafer')).success).toBe(true);
    expect(buildingStore.getResourceCount('Wire')).toBe(6);
    expect(buildingStore.getResourceCount('Silicon Wafer')).toBe(4);
    expect(buildingStore.getResourceCount('Iron')).toBe(1);

    // Step 2: Craft 2x Photovoltaic Cell (4 Silicon Wafer + 4 Wire -> 2 Photovoltaic Cell)
    expect((await buildingStore.craftRecipe('craft_solar_cell')).success).toBe(true);
    expect((await buildingStore.craftRecipe('craft_solar_cell')).success).toBe(true);
    expect(buildingStore.getResourceCount('Photovoltaic Cell')).toBe(2);
    expect(buildingStore.getResourceCount('Silicon Wafer')).toBe(0);
    expect(buildingStore.getResourceCount('Wire')).toBe(2);

    // Step 3: Craft Solar Array Kit (2 Photovoltaic Cell + 2 Wire + 1 Iron -> 1 Solar Array Kit)
    const kitResult = await buildingStore.craftRecipe('craft_solar_array_kit');
    expect(kitResult.success).toBe(true);
    expect(buildingStore.getResourceCount('Photovoltaic Cell')).toBe(0);
    expect(buildingStore.getResourceCount('Wire')).toBe(0);
    expect(buildingStore.getResourceCount('Iron')).toBe(0);

    const solarKit = inventoryStore.items.find((i) => i.id === 'solar_array_kit');
    expect(solarKit).toBeDefined();
    expect(solarKit?.quantity).toBe(1);
    expect(solarKit?.placeableBlueprintId).toBe('solar_array_01');
  });

  test('executes full multi-step Wind Turbine Kit chain and places from inventory consuming 1 kit (not raw resources)', async () => {
    // Terr-B owns the mechanical assembly. The wind route needs no silicon or water.
    buildingStore.placedBuildings.push({ id: 'bench', blueprintId: 'replicator_01', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, placedByPlayerId: 'player-craft-1' });
    await inventoryStore.addItem('player-craft-1', createCraftedItem('regolith', 4));
    await inventoryStore.addItem('player-craft-1', createCraftedItem('iron', 8));
    await inventoryStore.addItem('player-craft-1', createCraftedItem('aluminium', 4));
    expect((await buildingStore.craftRecipe('craft_rotor_blade', 2)).success).toBe(true);
    expect(buildingStore.getResourceCount('Rotor Blade')).toBe(4);
    expect((await buildingStore.craftRecipe('craft_wire', 2)).success).toBe(true);
    expect(buildingStore.getResourceCount('Wire')).toBe(6);
    expect((await buildingStore.craftRecipe('craft_alternator')).success).toBe(true);
    expect(buildingStore.getResourceCount('Alternator')).toBe(1);
    expect(buildingStore.getResourceCount('Wire')).toBe(4);
    expect(buildingStore.getResourceCount('Silicon')).toBe(0);
    expect(buildingStore.getResourceCount('Water')).toBe(0);

    const turbineKitResult = await buildingStore.craftRecipe('craft_wind_turbine_kit');
    expect(turbineKitResult.success).toBe(true);

    const kitStack = inventoryStore.items.find((i) => i.id === 'wind_turbine_kit');
    expect(kitStack).toBeDefined();
    expect(kitStack?.quantity).toBe(1);
    expect(kitStack?.placeableBlueprintId).toBe('wind_turbine_01');

    // Add spare raw materials that match wind_turbine_01.resourceCost to verify they stay untouched
    await inventoryStore.addItem('player-craft-1', createCraftedItem('rotor_blade', 3));
    await inventoryStore.addItem('player-craft-1', createCraftedItem('alternator', 1));
    await inventoryStore.addItem('player-craft-1', createCraftedItem('wire', 2));

    const rotorCountBefore = buildingStore.getResourceCount('Rotor Blade');
    const alternatorCountBefore = buildingStore.getResourceCount('Alternator');
    const wireCountBefore = buildingStore.getResourceCount('Wire');

    // Start placement from inventory
    inventoryStore.isInventoryOpen = true;
    const started = buildingStore.startPlacementFromInventory(
      kitStack!.stackId,
      kitStack!.placeableBlueprintId!
    );
    expect(started).toBe(true);
    expect(inventoryStore.isInventoryOpen).toBe(false);
    expect(buildingStore.isPlacing).toBe(true);
    expect(buildingStore.selectedBlueprintId).toBe('wind_turbine_01');
    expect(buildingStore.placingFromInventoryStackId).toBe(kitStack!.stackId);

    buildingStore.setPlacementStatus(true);
    const placed = await buildingStore.confirmPlacement(
      new Vector3(15, 2, -8),
      Quaternion.Identity()
    );
    expect(placed).toBe(true);

    // Kit consumed, placement state reset
    expect(buildingStore.isPlacing).toBe(false);
    expect(buildingStore.selectedBlueprintId).toBeNull();
    expect(buildingStore.placingFromInventoryStackId).toBeNull();
    expect(inventoryStore.items.find((i) => i.id === 'wind_turbine_kit')).toBeUndefined();

    // Raw blueprint resources were NOT consumed
    expect(buildingStore.getResourceCount('Rotor Blade')).toBe(rotorCountBefore);
    expect(buildingStore.getResourceCount('Alternator')).toBe(alternatorCountBefore);
    expect(buildingStore.getResourceCount('Wire')).toBe(wireCountBefore);

    // Building persisted in placedBuildings
    expect(buildingStore.placedBuildings).toHaveLength(2);
    expect(buildingStore.placedBuildings[1].blueprintId).toBe('wind_turbine_01');
    expect(buildingStore.placedBuildings[1].position).toEqual({ x: 15, y: 2, z: -8 });
  });

  test('inventory kit placement decrements stack > 1 and consumes earthworks fill Regolith without raw blueprint materials', async () => {
    await inventoryStore.addItem('player-craft-1', createCraftedItem('wind_turbine_kit', 2));
    await inventoryStore.addItem('player-craft-1', createCraftedItem('regolith', 5));

    const kitStack = inventoryStore.items.find((i) => i.id === 'wind_turbine_kit')!;
    expect(kitStack.quantity).toBe(2);

    const flattenSpy = vi.fn();
    expect(buildingStore.startPlacementFromInventory(kitStack.stackId, 'wind_turbine_01')).toBe(
      true
    );
    buildingStore.setPlacementStatus(true);

    const placed = await buildingStore.confirmPlacement(
      new Vector3(4, 1, 6),
      Quaternion.Identity(),
      {
        regolithNeeded: 3,
        regolithYield: 0,
        flattenTerrain: flattenSpy,
      }
    );

    expect(placed).toBe(true);
    expect(flattenSpy).toHaveBeenCalledTimes(1);
    expect(buildingStore.getResourceCount('Regolith')).toBe(2);
    expect(inventoryStore.items.find((i) => i.id === 'wind_turbine_kit')?.quantity).toBe(1);
    expect(buildingStore.placedBuildings).toHaveLength(1);
  });

  test('Inventory.vue shows Build / Place bar for selected placeable kit and launches placement mode', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);

    const pStore = usePlayerStore();
    pStore.setPlayerId('ui-player');
    const iStore = useInventoryStore();
    const bStore = useBuildingStore();

    const kit = new WindTurbineKit(1).serialize();
    iStore.isInventoryOpen = true;
    iStore.setItems([
      {
        ...kit,
        stackId: 'kit-stack-1',
        position: { type: 'inventory', index: 0 },
      },
    ]);

    const { container, queryByTestId, getByTestId } = render(Inventory, {
      global: { plugins: [pinia] },
    });

    // Action bar hidden before selection
    expect(queryByTestId('inventory-place-bar')).not.toBeInTheDocument();

    // Click slot 0 containing Wind Turbine Kit
    const firstSlot = container.querySelector('.inventory-slot');
    expect(firstSlot).not.toBeNull();
    await fireEvent.click(firstSlot!);

    // Action bar appears with kit name, description, and Build / Place button
    const placeBar = getByTestId('inventory-place-bar');
    expect(placeBar).toBeInTheDocument();
    expect(placeBar).toHaveTextContent('Wind Turbine Kit');
    expect(placeBar).toHaveTextContent(/18 kW/i);

    const buildPlaceBtn = getByTestId('inventory-build-place-btn');
    expect(buildPlaceBtn).toHaveTextContent('Build / Place');

    await fireEvent.click(buildPlaceBtn);

    expect(bStore.isPlacing).toBe(true);
    expect(bStore.selectedBlueprintId).toBe('wind_turbine_01');
    expect(bStore.placingFromInventoryStackId).toBe('kit-stack-1');
    expect(iStore.isInventoryOpen).toBe(false);
  });

  test('ProceduralBuildingBuilder builds wind_turbine (with spinning rotor & cleanup) and power_pylon', () => {
    const engine = new NullEngine();
    const scene = new Scene(engine);

    const initialObservers = scene.onBeforeRenderObservable.observers.length;

    const turbineRoot = createProceduralBuilding('wind_turbine', 'test_turbine', scene);
    const turbineMeshes = turbineRoot.getChildMeshes();
    expect(turbineMeshes.length).toBeGreaterThanOrEqual(10);

    const rotorHub = turbineRoot
      .getChildTransformNodes(false)
      .find((n) => n.name === 'test_turbine_rotorHub');
    expect(rotorHub).toBeDefined();
    expect(scene.onBeforeRenderObservable.observers.length).toBe(initialObservers + 1);

    const rotBefore = rotorHub!.rotation.z;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(rotorHub!.rotation.z).toBeGreaterThan(rotBefore);

    // Disposing root removes the spin observer cleanly
    turbineRoot.dispose();
    expect(scene.onBeforeRenderObservable.hasObservers()).toBe(false);

    // Build power_pylon and verify meshes
    const pylonRoot = createProceduralBuilding('power_pylon', 'test_pylon', scene);
    const pylonMeshes = pylonRoot.getChildMeshes();
    expect(pylonMeshes.length).toBeGreaterThanOrEqual(8);
    expect(pylonMeshes.some((m) => m.name.includes('insulatorNode'))).toBe(true);

    pylonRoot.dispose();
    scene.dispose();
    engine.dispose();
  });
});
