import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor, screen, within } from '@testing-library/vue';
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
import BuildingSdkPanel from '@/views/gui/BuildingSdkPanel.vue';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import { nextTick } from 'vue';
import { productionItem } from '@/models/machines/Production';

async function consoleTab(mode: 'manage' | 'craft' | 'connections') {
  await nextTick();
  await fireEvent.click(
    screen.getByRole('tab', {
      name: mode === 'craft' ? 'Operate' : mode === 'manage' ? 'Manage' : 'Connections',
    })
  );
  if (mode === 'craft') {
    await fireEvent.click(screen.getByRole('combobox', { name: 'Building task' }));
    await fireEvent.click(screen.getByRole('option', { name: 'Craft' }));
  }
}
async function chooseManual(id: string) {
  const card = screen.getByTestId('recipe-card-' + id);
  await fireEvent.click(within(card).getByRole('button', { name: / details$/ }));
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

beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('player-alpha');
  await useInventoryStore().initializeInventory('player-alpha');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], 'player-alpha');
  db.close();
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

    // With 12 kW, protect the 8 kW pump and run the Replicator on its own supply.
    const fallbackStats = computePowerGridStats(buildings, { wind_1: true });
    expect(fallbackStats.totalGenerationKw).toBe(12);
    expect(fallbackStats.totalDemandKw).toBe(8);
    expect(fallbackStats.netPowerKw).toBe(4);
    expect(fallbackStats.efficiency).toBe(1);
    expect(fallbackStats.generatorCount).toBe(1);
    expect(fallbackStats.consumerCount).toBe(1);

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
  async function open(blueprints: string[], stock: Record<string, number>) {
    const pinia = createPinia();
    setActivePinia(pinia);
    usePlayerStore().setPlayerId('player-alpha');
    const inventory = useInventoryStore();
    await inventory.initializeInventory('player-alpha');
    for (const [id, q] of Object.entries(stock))
      await inventory.addItem('player-alpha', productionItem(id, q));
    const buildings = useBuildingStore();
    buildings.placedBuildings = blueprints.map((id, i) =>
      makePlacedBuilding(
        id === 'replicator_01' ? 'rep_1' : id === 'water_extractor_01' ? 'water_1' : 'source_' + i,
        id
      )
    );
    const machines = useMachineStore(),
      view = render(MachineMenu, { global: { plugins: [pinia] } });
    expect(view.queryByTestId('machine-building-inspector')).not.toBeInTheDocument();
    machines.openMachine('rep_1', 'replicator_01');
    await nextTick();
    expect(view.getAllByTestId('building-inspector')).toHaveLength(1);
    return { view, buildings, machines };
  }
  test('renders canonical inspector power, real recipe payment, and existing automation capabilities', async () => {
    const { view, buildings, machines } = await open(
      ['solar_array_01', 'wind_turbine_01', 'replicator_01'],
      { regolith: 18, water: 1 }
    );
    await consoleTab('manage');
    expect(view.getByRole('heading', { name: 'Replicator' })).toBeInTheDocument();
    expect(
      within(view.getByRole('tabpanel', { name: 'Manage' })).getByLabelText('Station power')
    ).toHaveTextContent('Demand5 kW');
    expect(machines.powerGridStats).toMatchObject({
      totalGenerationKw: 30,
      totalDemandKw: 5,
      netPowerKw: 25,
      efficiency: 1,
    });
    await consoleTab('craft');
    expect(view.queryByTestId('recipe-card-refine_iron')).toBeNull();
    await chooseManual('mix_concrete');
    expect(view.getByTestId('craft-button-mix_concrete')).not.toBeDisabled();
    const craft = vi.spyOn(buildings, 'craftRecipe');
    await fireEvent.click(view.getByTestId('craft-button-mix_concrete'));
    expect(craft).toHaveBeenCalledTimes(1);
    await craft.mock.results[0].value;
    await waitFor(() => expect(buildings.getResourceCount('Concrete')).toBe(4));
    expect(buildings.getResourceCount('Regolith')).toBe(15);
    expect(buildings.getResourceCount('Water')).toBe(0);
    await waitFor(() => expect(view.getByText(/Crafted 4x Concrete/)).toBeInTheDocument());
    await consoleTab('connections');
    for (const name of ['Power in', 'Conveyor in', 'Conveyor out'])
      expect(view.getByRole('button', { name })).toBeInTheDocument();
    expect(MachineRegistry.get('replicator_01')?.ports.map((port) => port.id)).toEqual(
      expect.arrayContaining(['powerIn', 'itemIn', 'itemOut', 'dataBus'])
    );
    await fireEvent.keyDown(window, { key: 'Escape' });
    expect(machines.isOpen).toBe(false);
    machines.openMachine('rep_1', 'replicator_01');
    await nextTick();
    expect(view.getAllByTestId('building-inspector')).toHaveLength(1);
    await fireEvent.click(view.getByRole('button', { name: 'Close building inspector' }));
    expect(machines.isOpen).toBe(false);
  });
  test('bootstraps paid manual work on the auxiliary RTG without exporting its power to the water extractor', async () => {
    const { view, buildings, machines } = await open(['replicator_01', 'water_extractor_01'], {
      regolith: 18,
      water: 1,
      iron: 4,
    });
    expect(machines.getMachinePowerMode('rep_1')).toBe('auxiliary');
    expect(machines.isMachinePowered('rep_1')).toBe(true);
    expect(machines.isMachineGridBoosted('rep_1')).toBe(false);
    expect(machines.getMachinePowerMode('water_1')).toBe('unpowered');
    expect(machines.isMachinePowered('water_1')).toBe(false);
    expect(machines.isMachineGridBoosted('water_1')).toBe(false);
    await consoleTab('manage');
    const power = within(view.getByRole('tabpanel', { name: 'Manage' })).getByLabelText(
      'Station power'
    );
    expect(power).toHaveTextContent('Auxiliary capacity5 kW · Active');
    // Manage shows capacity here. The active supply stays visible across tabs.
    expect(power).not.toHaveTextContent('Power source');
    expect(view.getByText('Power: auxiliary')).toBeVisible();
    await consoleTab('craft');
    expect(view.queryByRole('button', { name: /portable kits/i })).toBeNull();
    expect(view.getByTestId('recipe-card-craft_solar_cell')).toBeInTheDocument();
    const kit = buildings.availableRecipes.find((recipe) => recipe.id === 'craft_wind_turbine_kit');
    if (!kit) throw Error('Missing portable wind turbine recipe');
    const search = view.getByRole('searchbox', { name: 'Search recipes' });
    await fireEvent.update(search, kit.name);
    expect(view.getByTestId('recipe-card-craft_wind_turbine_kit')).toBeInTheDocument();
    await fireEvent.update(search, '');
    expect(view.queryByTestId('recipe-card-refine_iron')).toBeNull();
    await chooseManual('mix_concrete');
    const craft = vi.spyOn(buildings, 'craftRecipe');
    await fireEvent.click(view.getByTestId('craft-button-mix_concrete'));
    expect(craft).toHaveBeenCalledTimes(1);
    // Inventory is observable before shared save ownership is released.
    // Await the actual action, then check the same payment and UI state.
    expect(await craft.mock.results[0].value).toMatchObject({ success: true });
    await waitFor(() => expect(buildings.getResourceCount('Concrete')).toBe(4));
    expect(buildings.getResourceCount('Regolith')).toBe(15);
    expect(buildings.getResourceCount('Water')).toBe(0);
    await waitFor(() => expect(view.queryByRole('button', { name: 'Saving craft…' })).toBeNull());
    await chooseManual('craft_wire');
    await fireEvent.click(view.getByTestId('craft-button-craft_wire'));
    await waitFor(() => expect(buildings.getResourceCount('Wire')).toBe(3));
    expect(buildings.getResourceCount('Iron')).toBe(2);
    machines.openMachine('water_1', 'water_extractor_01');
    await nextTick();
    await consoleTab('manage');
    expect(
      within(view.getByRole('tabpanel', { name: 'Manage' })).getByLabelText('Station power')
    ).toHaveTextContent('Demand');
    expect(view.getByText('Power: unpowered')).toBeVisible();
  });
  test('shares atomic explicit batch crafting across auxiliary and external power modes', async () => {
    const { view, buildings, machines } = await open(['replicator_01'], { iron: 6 });
    await consoleTab('craft');
    await chooseManual('craft_wire');
    await fireEvent.update(view.getByRole('spinbutton', { name: 'Batches' }), '3');
    expect(view.getByTestId('craft-button-craft_wire')).not.toBeDisabled();
    buildings.placedBuildings.push(makePlacedBuilding('solar_1', 'solar_array_01'));
    expect(machines.getMachinePowerMode('rep_1')).toBe('grid');
    expect(machines.isMachinePowered('rep_1')).toBe(true);
    expect(machines.isMachineGridBoosted('rep_1')).toBe(true);
    const craft = vi.spyOn(buildings, 'craftRecipe');
    await fireEvent.click(view.getByTestId('craft-button-craft_wire'));
    await waitFor(() => expect(buildings.getResourceCount('Wire')).toBe(9));
    expect(buildings.getResourceCount('Iron')).toBe(0);
    expect(craft).toHaveBeenCalledOnce();
    expect(craft).toHaveBeenCalledWith('craft_wire', 3, undefined, 'rep_1');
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
  const add = vi.spyOn(inventory, 'addItem').mockResolvedValue(0);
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
  const add = vi
    .spyOn(useInventoryStore(), 'productionTransaction')
    .mockResolvedValue({ success: false, message: 'Transfer not saved: storage unavailable.' });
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

test('reports inactive auxiliary capacity on a wired grid and while paused', async () => {
  const station = makePlacedBuilding('power-readout', 'replicator_01');
  const source = makePlacedBuilding('power-source', 'wind_turbine_01');
  station.position.x = 2;
  useBuildingStore().placedBuildings = [station, source];
  useProductionStore().data.lines = [
    {
      id: 'power-readout-wire',
      from: source.id,
      to: station.id,
      kind: 'wire',
      item: 'iron',
      sections: 1,
      paused: false,
      progress: 0,
      reserve: 0,
      bends: [],
      fast: false,
    },
  ];
  const machines = useMachineStore();
  expect(machines.getMachinePowerMode(station.id)).toBe('grid');
  const view = render(BuildingSdkPanel, { props: { site: station } });
  expect(view.getByLabelText('Station power')).toHaveTextContent(
    'Auxiliary capacity5 kW · Inactive · grid'
  );
  expect(view.getByLabelText('Station power')).toHaveTextContent(
    'Power sourceGrid · 100% supplied'
  );
  useColonyStore().data.disabled[station.id] = true;
  await nextTick();
  expect(view.getByLabelText('Station power')).toHaveTextContent(
    'Auxiliary capacity5 kW · Inactive · standby'
  );
  expect(view.getByLabelText('Station power')).toHaveTextContent('Power sourcestandby');
  expect(view.getByLabelText('Station power')).not.toHaveTextContent('100% supplied');
});

test('keeps generator and passive source labels free of consumer supply percentages', async () => {
  const source = makePlacedBuilding('readout-wind', 'wind_turbine_01');
  const tank = makePlacedBuilding('readout-tank', 'water_tank_01');
  useBuildingStore().placedBuildings = [
    source,
    tank,
    makePlacedBuilding('load-one', 'habitat_dome_01'),
    makePlacedBuilding('load-two', 'habitat_dome_01'),
  ];
  expect(useMachineStore().powerDispatch.gridEfficiency).toBeLessThan(1);
  const view = render(BuildingSdkPanel, { props: { site: source } });
  expect(view.getByLabelText('Station power')).toHaveTextContent('Power sourcegrid');
  expect(view.getByLabelText('Station power')).not.toHaveTextContent('% supplied');
  await view.rerender({ site: tank });
  expect(view.getByLabelText('Station power')).toHaveTextContent(
    'Power sourcePassive · no power required'
  );
  expect(view.getByLabelText('Station power')).not.toHaveTextContent('% supplied');
});
