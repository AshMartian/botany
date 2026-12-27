import 'fake-indexeddb/auto';
import {openDB} from 'idb';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor } from '@testing-library/vue';
import '@testing-library/jest-dom';
import { createPinia, setActivePinia } from 'pinia';
import { PickingInfo } from '@babylonjs/core';
import {
  MachineDefinition,
  MachineRegistry,
  getMachineDemandKw,
  getMachineGenerationKw,
  getMachineInternalPowerKw,
  getMachineRelayRadius,
} from '@/models/machines';
import { computePowerGridStats, useMachineStore } from '@/stores/machineStore';
import { PlacedBuildingData, useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { createCraftedItem } from '@/models/building/CraftingRecipe';
import { MachineInteractionHandler } from '@/services/interactionHandlers/MachineInteractionHandler';
import MachineMenu from '@/views/gui/MachineMenu.vue';
import { nextTick } from 'vue';

async function consoleTab(mode: 'manage' | 'craft') {
  await nextTick();
  const tab = document.getElementById('machine-' + mode);
  if (!tab) throw Error('Missing console tab ' + mode);
  await fireEvent.click(tab);
}




function makePlacedBuilding(id: string, blueprintId: string): PlacedBuildingData {
  return {
    id,
    blueprintId,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'player-alpha',
  };
}

beforeEach(async()=>{
 localStorage.clear();setActivePinia(createPinia());usePlayerStore().setPlayerId('player-alpha');await useInventoryStore().initializeInventory('player-alpha');
 const db=await openDB('game-inventory');await db.delete('player-inventories','terraform-production-v1');await db.put('player-inventories',[],'player-alpha');db.close();
});
describe('MachineRegistry & Declarative Machine SDK', () => {
  const customBlueprintId = 'drone_logistics_hub_01';

  afterEach(() => {
    MachineRegistry.unregister(customBlueprintId);
  });

  test('pre-registers all starter colony machines with power profiles, ports, and widgets', () => {
    const expectedIds = [
      'replicator_01',
      'solar_array_01',
      'wind_turbine_01',
      'power_pylon_01',
      'water_extractor_01',
      'moss_seeder_01',
      'habitat_dome_01',
    ];

    for (const id of expectedIds) {
      expect(MachineRegistry.has(id)).toBe(true);
      const def = MachineRegistry.get(id);
      expect(def).toBeDefined();
      expect(def?.ports.length).toBeGreaterThan(0);
      expect(def?.widgets.length).toBeGreaterThan(0);
    }

    const getRequiredDef = (id: string): MachineDefinition => {
      const def = MachineRegistry.get(id);
      if (!def) {
        throw new Error(`Expected machine definition for ${id}`);
      }
      return def;
    };

    expect(getMachineDemandKw(getRequiredDef('replicator_01'))).toBe(5);
    expect(getMachineInternalPowerKw(getRequiredDef('replicator_01'))).toBe(5);
    expect(getMachineGenerationKw(getRequiredDef('solar_array_01'))).toBe(12);
    expect(getMachineGenerationKw(getRequiredDef('wind_turbine_01'))).toBe(18);
    expect(getMachineRelayRadius(getRequiredDef('power_pylon_01'))).toBe(24);
    expect(getMachineDemandKw(getRequiredDef('water_extractor_01'))).toBe(8);
    expect(getMachineInternalPowerKw(getRequiredDef('water_extractor_01'))).toBe(0);
    expect(getMachineDemandKw(getRequiredDef('moss_seeder_01'))).toBe(4);
    expect(getMachineInternalPowerKw(getRequiredDef('moss_seeder_01'))).toBe(0);
    expect(getMachineDemandKw(getRequiredDef('habitat_dome_01'))).toBe(10);
    expect(getMachineInternalPowerKw(getRequiredDef('habitat_dome_01'))).toBe(0);

    const replicatorWidgets = getRequiredDef('replicator_01').widgets.map((w) => w.type);
    expect(replicatorWidgets).toEqual(
      expect.arrayContaining([
        'status-banner',
        'power-grid-panel',
        'crafting-station',
        'automation-ports',
        'action-buttons',
      ])
    );
  });

  test('supports registering custom machine extensions via MachineRegistry.register()', () => {
    const customMachine: MachineDefinition = {
      blueprintId: customBlueprintId,
      title: 'Drone Logistics Hub',
      subtitle: 'Autonomous cargo drone dispatch bay.',
      category: 'vehicles',
      powerDemandKw: 15,
      ports: [
        { id: 'powerIn', label: 'Power Input', type: 'power', direction: 'in', maxRate: '15 kW' },
        { id: 'itemIn', label: 'Cargo Intake', type: 'item', direction: 'in', maxRate: '60/min' },
        {
          id: 'itemOut',
          label: 'Cargo Dispatch',
          type: 'item',
          direction: 'out',
          maxRate: '60/min',
        },
      ],
      widgets: [
        { type: 'status-banner', title: 'Drone Bay Status' },
        { type: 'power-grid-panel' },
        { type: 'automation-ports' },
        {
          type: 'action-buttons',
          actions: [{ id: 'dispatch-drone', label: 'Dispatch Cargo Drone', variant: 'primary' }],
        },
      ],
      onAction: (actionId) =>
        actionId === 'dispatch-drone' ? 'Cargo drone dispatched.' : 'Unknown',
    };

    MachineRegistry.register(customMachine);

    expect(MachineRegistry.has(customBlueprintId)).toBe(true);
    const retrieved = MachineRegistry.get(customBlueprintId);
    expect(retrieved?.title).toBe('Drone Logistics Hub');
    expect(retrieved?.powerDemandKw).toBe(15);
    expect(retrieved?.powerProfile?.demandKw).toBe(15);
    expect(MachineRegistry.getAll().some((d) => d.blueprintId === customBlueprintId)).toBe(true);
  });
});

describe('computePowerGridStats & machineStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  test('computes colony generation vs demand, respects disabled machines, and calculates efficiency', () => {
    const buildings: PlacedBuildingData[] = [
      makePlacedBuilding('solar_1', 'solar_array_01'), // +12 kW
      makePlacedBuilding('wind_1', 'wind_turbine_01'), // +18 kW
      makePlacedBuilding('rep_1', 'replicator_01'), // -5 kW
      makePlacedBuilding('water_1', 'water_extractor_01'), // -8 kW
    ];

    const fullStats = computePowerGridStats(buildings);
    expect(fullStats.totalGenerationKw).toBe(30);
    expect(fullStats.totalDemandKw).toBe(13);
    expect(fullStats.netPowerKw).toBe(17);
    expect(fullStats.efficiency).toBe(1);
    expect(fullStats.generatorCount).toBe(2);
    expect(fullStats.consumerCount).toBe(2);

    // Disable wind turbine -> 12 kW gen vs 13 kW demand
    const brownoutStats = computePowerGridStats(buildings, { wind_1: true });
    expect(brownoutStats.totalGenerationKw).toBe(12);
    expect(brownoutStats.totalDemandKw).toBe(13);
    expect(brownoutStats.netPowerKw).toBe(-1);
    expect(brownoutStats.efficiency).toBeCloseTo(12 / 13, 5);
    expect(brownoutStats.generatorCount).toBe(1);
    expect(brownoutStats.consumerCount).toBe(2);

    // Demand exceeds generation significantly (12 kW vs 24 kW => 50% efficiency)
    const heavyLoadBuildings: PlacedBuildingData[] = [
      makePlacedBuilding('solar_1', 'solar_array_01'), // +12 kW
      makePlacedBuilding('dome_1', 'habitat_dome_01'), // -10 kW
      makePlacedBuilding('dome_2', 'habitat_dome_01'), // -10 kW
      makePlacedBuilding('moss_1', 'moss_seeder_01'), // -4 kW
    ];
    const halfEfficiencyStats = computePowerGridStats(heavyLoadBuildings);
    expect(halfEfficiencyStats.totalGenerationKw).toBe(12);
    expect(halfEfficiencyStats.totalDemandKw).toBe(24);
    expect(halfEfficiencyStats.netPowerKw).toBe(-12);
    expect(halfEfficiencyStats.efficiency).toBe(0.5);
  });

  test('executes water extraction when powered, blocks when unpowered, and supports dismantle', async () => {
    const buildingStore = useBuildingStore();
    const inventoryStore = useInventoryStore();
    const playerStore = usePlayerStore();
    const machineStore = useMachineStore();

    playerStore.setPlayerId('player-alpha');
    buildingStore.placedBuildings.push(makePlacedBuilding('water_1', 'water_extractor_01'));

    machineStore.openMachine('water_1', 'water_extractor_01');
    expect(machineStore.isMachineEnabled('water_1')).toBe(true);
    expect(machineStore.isMachinePowered('water_1')).toBe(false);

    // Unpowered attempt should not grant water
    const unpoweredMsg = await machineStore.executeAction('extract-water');
    expect(unpoweredMsg).toMatch(/power/i);
    expect(buildingStore.getResourceCount('Water')).toBe(0);

    // Add Solar Array so colony grid has power
    buildingStore.placedBuildings.push(makePlacedBuilding('solar_1', 'solar_array_01'));
    expect(machineStore.isMachinePowered('water_1')).toBe(true);

    const poweredMsg = await machineStore.executeAction('extract-water');
    expect(poweredMsg).toMatch(/Extracted 1x Water/i);
    expect(buildingStore.getResourceCount('Water')).toBe(1);
    expect(inventoryStore.items.some((item) => item.id === 'water' && item.quantity === 1)).toBe(
      true
    );

    // Toggle power off -> standby
    await machineStore.executeAction('toggle-power');
    expect(machineStore.isMachineEnabled('water_1')).toBe(false);
    expect(machineStore.isMachinePowered('water_1')).toBe(false);

    // Dismantle removes the building and closes the menu
    await machineStore.executeAction('dismantle');
    expect(machineStore.isOpen).toBe(false);
    expect(buildingStore.placedBuildings.some((b) => b.id === 'water_1')).toBe(false);
  });

  test('MachineInteractionHandler detects placed buildings, formats prompts, and opens machineStore', () => {
    const buildingStore = useBuildingStore();
    const machineStore = useMachineStore();
    const handler = new MachineInteractionHandler();

    const exitPointerLockSpy = vi.fn();
    Object.defineProperty(document, 'exitPointerLock', {
      configurable: true,
      value: exitPointerLockSpy,
    });

    const mockHit = {
      pickedMesh: {
        metadata: {
          type: 'placedBuilding',
          buildingId: 'rep_1',
          blueprintId: 'replicator_01',
        },
      },
    } as unknown as PickingInfo;

    expect(handler.priority).toBe(8);
    expect(handler.canInteract(mockHit)).toBe(true);
    expect(handler.getInteractionText(mockHit)).toEqual([
      'Open Replicator Fabrication Console',
      'F',
      8,
    ]);

    buildingStore.isPlacing = true;
    expect(handler.canInteract(mockHit)).toBe(false);
    buildingStore.isPlacing = false;

    handler.onInteract(mockHit, 'F');
    expect(machineStore.isOpen).toBe(true);
    expect(machineStore.activeBuildingId).toBe('rep_1');
    expect(machineStore.activeBlueprintId).toBe('replicator_01');
    expect(exitPointerLockSpy).toHaveBeenCalledTimes(1);
    expect(handler.canInteract(mockHit)).toBe(false);
  });
});

describe('MachineMenu.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('dynamically renders Replicator power stats, crafting recipes, and automation ports', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);

    const playerStore = usePlayerStore();
    playerStore.setPlayerId('player-alpha');

    const inventoryStore = useInventoryStore();
    await inventoryStore.addItem('player-alpha', createCraftedItem('regolith', 18));
    await inventoryStore.addItem('player-alpha', createCraftedItem('water', 1));

    const buildingStore = useBuildingStore();
    buildingStore.placedBuildings.push(
      makePlacedBuilding('solar_1', 'solar_array_01'),
      makePlacedBuilding('wind_1', 'wind_turbine_01'),
      makePlacedBuilding('rep_1', 'replicator_01')
    );

    const machineStore = useMachineStore();

    const { queryByTestId, getByTestId, getByText } = render(MachineMenu, {
      global: {
        plugins: [pinia],
      },
    });

    // Closed initially
    expect(queryByTestId('machine-menu-overlay')).not.toBeInTheDocument();

    // Open Replicator console
    machineStore.openMachine('rep_1', 'replicator_01');

    await waitFor(() => {
      expect(getByTestId('machine-menu-overlay')).toBeInTheDocument();
    });

    await fireEvent.keyDown(window, { key: 'm', code: 'KeyM' });
    await consoleTab('manage');
    // Header & status banner
    expect(getByText('Replicator Fabrication Console')).toBeInTheDocument();
    expect(getByTestId('machine-status-badge')).toHaveTextContent('ONLINE');

    // Power grid stats: Solar (12) + Wind (18) = 30 kW gen vs Replicator (5 kW) demand
    expect(getByTestId('widget-power-grid-panel')).toHaveTextContent('Draws 5 kW');
    expect(getByTestId('grid-total-generation')).toHaveTextContent('30 kW');
    expect(getByTestId('grid-total-demand')).toHaveTextContent('5 kW');
    expect(getByTestId('grid-net-power')).toHaveTextContent('+25 kW');
    expect(getByTestId('grid-efficiency')).toHaveTextContent('100%');

    await consoleTab('craft');
    // Embedded crafting station renders Replicator + basic refining recipes
    expect(getByTestId('widget-crafting-station')).toBeInTheDocument();
    expect(getByTestId('machine-recipe-craft_pickaxe')).toBeInTheDocument();
    expect(getByTestId('machine-recipe-refine_iron')).toBeInTheDocument();

    // Craft Refine Iron directly inside Replicator menu
    const craftIronButton = getByTestId('machine-craft-button-refine_iron');
    expect(craftIronButton).not.toBeDisabled();
    await fireEvent.click(craftIronButton);

    await waitFor(() => {
      expect(buildingStore.getResourceCount('Regolith')).toBe(3);
      expect(buildingStore.getResourceCount('Water')).toBe(0);
      expect(buildingStore.getResourceCount('Iron')).toBe(1);
      expect(getByTestId('machine-feedback-banner')).toHaveTextContent(/Crafted 1x Iron/i);
    });

    await fireEvent.keyDown(window, { key: 'm', code: 'KeyM' });
    // Automation ports panel renders all declared Replicator I/O ports
    expect(getByTestId('widget-automation-ports')).toBeInTheDocument();
    expect(getByTestId('machine-port-powerIn')).toHaveTextContent('Power Input');
    expect(getByTestId('machine-port-itemIn')).toHaveTextContent('Feedstock Hopper');
    expect(getByTestId('machine-port-itemOut')).toHaveTextContent('Fabricated Output');
    expect(getByTestId('machine-port-dataBus')).toHaveTextContent('Blueprint Telemetry');

    // Escape closes modal
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(machineStore.isOpen).toBe(false);

    // Backdrop click also closes modal
    machineStore.openMachine('rep_1', 'replicator_01');
    await waitFor(() => {
      expect(getByTestId('machine-menu-overlay')).toBeInTheDocument();
    });
    await fireEvent.click(getByTestId('machine-menu-overlay'));
    expect(machineStore.isOpen).toBe(false);
  });

  test('bootstraps lone Replicator on internal Auxiliary RTG without leaking power to Water Extractor', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);

    const playerStore = usePlayerStore();
    playerStore.setPlayerId('player-alpha');

    const inventoryStore = useInventoryStore();
    await inventoryStore.addItem('player-alpha', createCraftedItem('regolith', 18));
    await inventoryStore.addItem('player-alpha', createCraftedItem('water', 1));
    await inventoryStore.addItem('player-alpha', createCraftedItem('iron', 4));

    const buildingStore = useBuildingStore();
    buildingStore.placedBuildings.push(
      makePlacedBuilding('rep_1', 'replicator_01'),
      makePlacedBuilding('water_1', 'water_extractor_01')
    );

    const machineStore = useMachineStore();

    // Lone Replicator runs on its internal 5 kW Auxiliary RTG cell
    expect(machineStore.getMachinePowerMode('rep_1')).toBe('auxiliary');
    expect(machineStore.isMachinePowered('rep_1')).toBe(true);
    expect(machineStore.isMachineGridBoosted('rep_1')).toBe(false);

    // Internal RTG does NOT export power to other colony structures
    expect(machineStore.getMachinePowerMode('water_1')).toBe('unpowered');
    expect(machineStore.isMachinePowered('water_1')).toBe(false);
    expect(machineStore.isMachineGridBoosted('water_1')).toBe(false);

    const { getByTestId, queryByTestId } = render(MachineMenu, {
      global: {
        plugins: [pinia],
      },
    });

    // Open Replicator console in auxiliary bootstrap mode
    machineStore.openMachine('rep_1', 'replicator_01');
    await waitFor(() => {
      expect(getByTestId('machine-menu-overlay')).toBeInTheDocument();
    });

    await fireEvent.keyDown(window, { key: 'm', code: 'KeyM' });
    await consoleTab('manage');
    expect(getByTestId('machine-status-badge')).toHaveTextContent('AUX POWER');
    expect(getByTestId('widget-power-grid-panel')).toHaveTextContent('Draws 5 kW');
    expect(getByTestId('machine-aux-rtg-pill')).toHaveTextContent('Built-in 5 kW Aux RTG');
    await consoleTab('craft');
    expect(getByTestId('widget-crafting-station')).toHaveTextContent('Aux RTG (5 kW)');
    expect(getByTestId('station-aux-banner')).toBeInTheDocument();
    expect(getByTestId('machine-recipe-craft_solar_cell')).toHaveTextContent('Photovoltaic Cell');
    expect(getByTestId('machine-recipe-craft_wind_turbine_kit')).toHaveTextContent(
      'Wind Turbine Kit'
    );

    // Batch controls are also available on internal power.
    const batchIronBtn = getByTestId('machine-craft-batch-refine_iron');
    expect(batchIronBtn).not.toBeDisabled();
    expect(batchIronBtn).toHaveAttribute('title', 'Batch fabricate up to 5 cycles of Wet Regolith Iron Recovery');

    // Single crafting still works on Aux RTG so players can bootstrap Solar Arrays / Wind Turbines
    const craftIronBtn = getByTestId('machine-craft-button-refine_iron');
    expect(craftIronBtn).not.toBeDisabled();
    await fireEvent.click(craftIronBtn);

    await waitFor(() => {
      expect(buildingStore.getResourceCount('Regolith')).toBe(3);
      expect(buildingStore.getResourceCount('Water')).toBe(0);
      expect(buildingStore.getResourceCount('Iron')).toBe(5);
      expect(getByTestId('machine-feedback-banner')).toHaveTextContent(/Crafted 1x Iron/i);
      expect(getByTestId('machine-craft-button-craft_wire')).not.toBeDisabled();
    });

    const craftWireBtn = getByTestId('machine-craft-button-craft_wire');
    await fireEvent.click(craftWireBtn);

    await waitFor(() => {
      expect(buildingStore.getResourceCount('Iron')).toBe(3);
      expect(buildingStore.getResourceCount('Wire')).toBe(3);
      expect(getByTestId('machine-feedback-banner')).toHaveTextContent(/Crafted 3x Wire/i);
    });

    // Switching to Water Extractor shows NO POWER badge
    machineStore.openMachine('water_1', 'water_extractor_01');
    await Promise.resolve();
    await fireEvent.keyDown(window, { key: 'm', code: 'KeyM' });
    await waitFor(() => {
      expect(getByTestId('machine-status-badge')).toHaveTextContent('NO POWER');
    });
    expect(queryByTestId('machine-aux-rtg-pill')).not.toBeInTheDocument();
  });

  test('shares atomic batch crafting across auxiliary and external power modes', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);

    const playerStore = usePlayerStore();
    playerStore.setPlayerId('player-alpha');

    const inventoryStore = useInventoryStore();
    // 6 Iron -> enough for 3 cycles of craft_wire (2 Iron -> 3 Wire each = 9 Wire)
    await inventoryStore.addItem('player-alpha', createCraftedItem('iron', 6));

    const buildingStore = useBuildingStore();
    buildingStore.placedBuildings.push(makePlacedBuilding('rep_1', 'replicator_01'));

    const machineStore = useMachineStore();
    machineStore.openMachine('rep_1', 'replicator_01');

    const { getByTestId, queryByTestId } = render(MachineMenu, {
      global: {
        plugins: [pinia],
      },
    });

    await fireEvent.keyDown(window, { key: 'm', code: 'KeyM' });
    await consoleTab('manage');
    await waitFor(() => {
      expect(getByTestId('machine-status-badge')).toHaveTextContent('AUX POWER');
    });
    await consoleTab('craft');
    expect(getByTestId('machine-craft-batch-craft_wire')).not.toBeDisabled();

    await fireEvent.keyDown(window, { key: 'm', code: 'KeyM' });
    // Deploy a Solar Array (12 kW) -> transitions Replicator to healthy external grid
    buildingStore.placedBuildings.push(makePlacedBuilding('solar_1', 'solar_array_01'));

    expect(machineStore.getMachinePowerMode('rep_1')).toBe('grid');
    expect(machineStore.isMachinePowered('rep_1')).toBe(true);
    expect(machineStore.isMachineGridBoosted('rep_1')).toBe(true);

    await waitFor(() => {
      expect(getByTestId('machine-status-badge')).toHaveTextContent('ONLINE');
    });
    await consoleTab('craft');
    await waitFor(() => {
      expect(queryByTestId('station-aux-banner')).not.toBeInTheDocument();
      expect(getByTestId('widget-crafting-station')).toHaveTextContent('Power Nominal');
    });

    // Click ×5 batch button -> crafts all 3 affordable cycles (9x Wire)
    const batchWireBtn = getByTestId('machine-craft-batch-craft_wire');
    expect(batchWireBtn).not.toBeDisabled();
    const craft = vi.spyOn(buildingStore, 'craftRecipe');
    await fireEvent.click(batchWireBtn);

    await waitFor(() => {
      expect(buildingStore.getResourceCount('Iron')).toBe(0);
      expect(buildingStore.getResourceCount('Wire')).toBe(9);
      expect(getByTestId('machine-feedback-banner')).toHaveTextContent(/Batch fabricated 9x Wire/i);
      expect(craft).toHaveBeenCalledOnce();
      expect(craft).toHaveBeenCalledWith('craft_wire', 3);
    });
  });
});

test('machine grant context reports failure when inventory rejects a durable grant', async () => {
  setActivePinia(createPinia());
  const blueprintId = 'durable_grant_regression';
  MachineRegistry.register({
    blueprintId,
    title: 'Transfer fixture',
    subtitle: '',
    category: 'colony',
    ports: [],
    widgets: [],
    onAction: async (_action, context) =>
      (await context.grantItem(createCraftedItem('wire', 2)))
        ? 'Received output'
        : 'Transfer rejected',
  });
  const inventory = useInventoryStore();
  const add = vi.spyOn(inventory,'addItem').mockResolvedValue(0);
  try {
    const machines = useMachineStore();
    machines.openMachine('fixture', blueprintId);
    expect(await machines.executeAction('collect')).toBe('Transfer rejected');
    expect(machines.lastActionMessage).toBe('Transfer rejected');
    add.mockResolvedValue(2);
    expect(await machines.executeAction('collect')).toBe('Received output');
  } finally {
    add.mockRestore();
    MachineRegistry.unregister(blueprintId);
  }
});

test('a rejected canister grant keeps the finite ice supply and XP unchanged', async () => {
  localStorage.removeItem('terraform-colony-v1');
  setActivePinia(createPinia());
  const { useColonyStore } = await import('@/stores/colonyStore');
  const { survey } = await import('@/models/machines/Irrigation');
  const buildings = useBuildingStore();
  buildings.placedBuildings.push(
    makePlacedBuilding('pump', 'water_extractor_01'),
    makePlacedBuilding('wind', 'wind_turbine_01')
  );
  const colony = useColonyStore();
  const ice = survey({ x: 0, z: 0 }, colony.data.spent);
  const spentBefore = colony.data.spent[ice.key] ?? 0;
  const xpBefore = colony.data.xp;
  const add = vi.spyOn(useInventoryStore(),'productionTransaction').mockResolvedValue({success:false,message:'Transfer not saved: storage unavailable.'});
  try {
    const machines = useMachineStore();
    machines.openMachine('pump', 'water_extractor_01');
    expect(machines.isMachinePowered('pump', 'water_extractor_01')).toBe(true);
    expect(await machines.executeAction('extract-water')).toMatch(/not saved|storage/i);
    expect(colony.data.spent[ice.key] ?? 0).toBe(spentBefore);
    expect(colony.data.xp).toBe(xpBefore);
  } finally {
    add.mockRestore();
    localStorage.removeItem('terraform-colony-v1');
  }
});
