import { STREET_LIGHT } from '../building/StreetLightSpec';
import { METHANE_GENERATOR } from '@/models/machines/MethaneGenerator';
import { AutomationRegistry, type AutomationCapability } from './AutomationSDK';
import { PLANET_INDUSTRY, industryPurpose, planetIndustry } from './PlanetIndustry';
import { bioStations } from '../biology/Biosphere';
// src/models/machines/MachineSDK.ts
import { IInventoryItem } from '@/models/inventory/InventoryItem';
import { createCraftedItem } from '@/models/building/CraftingRecipe';

export type MachinePortType = 'power' | 'item' | 'fluid' | 'data';

export type MachinePortDirection = 'in' | 'out' | 'bidirectional';

export interface MachinePortSpec {
  id: string;
  label: string;
  type: MachinePortType;
  direction: MachinePortDirection;
  maxRate?: string;
}

export interface MachineActionButtonSpec {
  id: string;
  label: string;
  variant?: 'primary' | 'secondary' | 'danger';
  description?: string;
}

export type MachineWidgetSpec =
  | {
      type: 'status-banner';
      title?: string;
    }
  | {
      type: 'power-grid-panel';
    }
  | {
      type: 'crafting-station';
      filterByBuildingId?: string;
      allowBasicRefining?: boolean;
    }
  | {
      type: 'action-buttons';
      actions: MachineActionButtonSpec[];
    }
  | {
      type: 'automation-ports';
    };

export interface MachinePowerProfile {
  generationKw?: number;
  demandKw?: number;
  internalPowerKw?: number;
  relayRadius?: number;
}

export interface PowerGridStats {
  totalGenerationKw: number;
  totalDemandKw: number;
  netPowerKw: number;
  efficiency: number;
  generatorCount: number;
  consumerCount: number;
}

export interface MachineActionContext {
  buildingId: string;
  blueprintId: string;
  definition: MachineDefinition;
  isEnabled: boolean;
  isPowered: boolean;
  powerGrid: PowerGridStats;
  grantItem: (item: IInventoryItem) => Promise<boolean>;
  togglePower: () => Promise<boolean>;
  dismantle: () => Promise<void>;
}

export interface MachineDefinition {
  /** Runtime behavior for Auto item conveyors; never serialized. */
  automation?: AutomationCapability;
  blueprintId: string;
  title: string;
  subtitle: string;
  category: string;
  powerGenerationKw?: number;
  powerDemandKw?: number;
  internalPowerKw?: number;
  powerRelayRadius?: number;
  powerProfile?: MachinePowerProfile;
  ports: MachinePortSpec[];
  widgets: MachineWidgetSpec[];
  onAction?: (actionId: string, context: MachineActionContext) => Promise<string> | string;
}

export function getMachineGenerationKw(
  def: Pick<MachineDefinition, 'powerGenerationKw' | 'powerProfile'>
): number {
  const value = def.powerGenerationKw ?? def.powerProfile?.generationKw ?? 0;
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function getMachineDemandKw(
  def: Pick<MachineDefinition, 'powerDemandKw' | 'powerProfile'>
): number {
  const value = def.powerDemandKw ?? def.powerProfile?.demandKw ?? 0;
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function getMachineInternalPowerKw(
  def: Pick<MachineDefinition, 'internalPowerKw' | 'powerProfile'>
): number {
  const value = def.internalPowerKw ?? def.powerProfile?.internalPowerKw ?? 0;
  return Number.isFinite(value) && value > 0 ? value : 0;
}

// A starter RTG can run its own station. An explicit wire opts into
// cable dispatch (including split priorities) as a normal grid load.
export function usesAuxiliarySupply(def: MachineDefinition, wired: boolean) {
  const demand = getMachineDemandKw(def);
  return !wired && demand > 0 && getMachineInternalPowerKw(def) >= demand;
}

export function getMachineRelayRadius(
  def: Pick<MachineDefinition, 'powerRelayRadius' | 'powerProfile'>
): number {
  const value = def.powerRelayRadius ?? def.powerProfile?.relayRadius ?? 0;
  return Number.isFinite(value) && value > 0 ? value : 0;
}

const STANDARD_POWER_AND_DISMANTLE_ACTIONS: MachineActionButtonSpec[] = [
  {
    id: 'toggle-power',
    label: 'Toggle Power',
    variant: 'secondary',
    description: 'Switch this machine between active operation and standby mode.',
  },
  {
    id: 'dismantle',
    label: 'Dismantle Structure',
    variant: 'danger',
    description: 'Deconstruct this placed structure and remove it from the colony.',
  },
];

export function createFallbackMachineDefinition(
  blueprintId: string,
  overrides?: { title?: string; subtitle?: string; category?: string }
): MachineDefinition {
  const formattedTitle =
    overrides?.title ||
    blueprintId
      .replace(/_\d+$/, '')
      .split(/[_-]+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(' ') ||
    'Colony Structure';

  return {
    blueprintId,
    title: formattedTitle,
    subtitle: overrides?.subtitle || 'Manage this structure’s work, resource stocks and power.',
    category: overrides?.category || 'colony',
    powerGenerationKw: 0,
    powerDemandKw: 0,
    powerProfile: { generationKw: 0, demandKw: 0 },
    ports: [
      {
        id: 'dataLink',
        label: 'Telemetry Bus',
        type: 'data',
        direction: 'bidirectional',
        maxRate: '10 Mbps',
      },
    ],
    widgets: [
      { type: 'status-banner', title: 'Structure Status' },
      { type: 'power-grid-panel' },
      { type: 'automation-ports' },
      { type: 'action-buttons', actions: [...STANDARD_POWER_AND_DISMANTLE_ACTIONS] },
    ],
  };
}

export class MachineRegistryStore {
  private definitions = new Map<string, MachineDefinition>();

  public register(def: MachineDefinition): void {
    const generationKw = getMachineGenerationKw(def);
    const demandKw = getMachineDemandKw(def);
    const internalPowerKw = getMachineInternalPowerKw(def);
    const relayRadius = getMachineRelayRadius(def);

    const normalized: MachineDefinition = {
      ...def,
      powerGenerationKw: def.powerGenerationKw ?? (generationKw > 0 ? generationKw : undefined),
      powerDemandKw: def.powerDemandKw ?? (demandKw > 0 ? demandKw : undefined),
      internalPowerKw: def.internalPowerKw ?? (internalPowerKw > 0 ? internalPowerKw : undefined),
      powerRelayRadius: def.powerRelayRadius ?? (relayRadius > 0 ? relayRadius : undefined),
      powerProfile: {
        ...(def.powerProfile ?? {}),
        ...(generationKw > 0 ? { generationKw } : {}),
        ...(demandKw > 0 ? { demandKw } : {}),
        ...(internalPowerKw > 0 ? { internalPowerKw } : {}),
        ...(relayRadius > 0 ? { relayRadius } : {}),
      },
    };

    this.definitions.set(def.blueprintId, normalized);
    AutomationRegistry.registerDefinition(def.blueprintId, def.automation);
  }

  public get(blueprintId: string): MachineDefinition | undefined {
    return this.definitions.get(blueprintId);
  }

  public getAll(): MachineDefinition[] {
    return Array.from(this.definitions.values());
  }

  /** Auto conveyor behavior is a runtime capability, not saved machine data. */
  public getAutomation(blueprintId: string): AutomationCapability | undefined {
    return AutomationRegistry.get(blueprintId);
  }

  public has(blueprintId: string): boolean {
    return this.definitions.has(blueprintId);
  }

  public unregister(blueprintId: string): boolean {
    AutomationRegistry.registerDefinition(blueprintId);
    return this.definitions.delete(blueprintId);
  }
}

const machinePurpose: Record<string, string> = {
  moxie_01:
    'Draws 8 kW to filter atmospheric CO₂ and run solid-oxide electrolysis. Produces 1 Oxygen per 60 powered seconds, vents CO, and requires no water. Process quantities and timing are game-scaled.',
  sabatier_01:
    'Draws 18 kW for water electrolysis and atmospheric CO₂ methanation. Each 60 powered seconds consumes net 2 Water and produces 1 Methane + 2 Oxygen, with 2 Water recycled internally. Process quantities and timing are game-scaled.',
  excavator_01:
    'Excavates finite regolith or assigned underground ore. Haul its output to keep collecting.',
  hauler_01:
    'Moves items between buffers using battery power. A powered Terr-H depot recharges it automatically.',
  polar_harvester_01: 'Collects exposed CO₂ and water ice into buffers for Terr-B processing.',
  restaurant_01: 'Four seats. Deliver food for shared meals near homes.',
  grocery_01: 'Neighborhood pickup for take-home meals. Supply food by belt or pack.',
  freezer_01: 'Stores 48 food. Power the chest for automatic transfers.',
  digester_01: 'Water + biomass or food → methane and nutrients. Send nutrients to a Soil Reclaimer.',
  storage_depot_01:
    'Select an item in storage or in your pack to prepare a transfer. Nearby stock can fund building and crafting.',
  rover_pad_01:
    'Recharges rovers and uses manufactured Maintenance Kits to repair nearby machines.',
  landing_pad_01: 'Supports resident arrivals and exchanges paid exports for imported resources.',
  ...Object.fromEntries(PLANET_INDUSTRY.map((s) => [s.id, industryPurpose(s)])),
  atmosphere_exchange_01:
    'Boost CO₂ capture near active gardens, forests, living domes and moss beds. Requires 6 kW.',
  hydroponics_01:
    'Soil + soy seeds. Supply 1 L/min and 2–4 kW for food, biomass and O₂.',
  industrial_factory_01:
    'Fit empty bays, queue production and connect conveyors or methalox drones.',
  residential_tower_01:
    'Four berths and a transit station. Place other district buildings within 48 m.',
  biology_lab_01: 'Resident researchers produce starter cultures and dome spores.',
  soil_reclaimer_01: 'Mix regolith with nutrients for 2 soil, or biomass or waste for 1.',
  mycelium_bed_01: 'Feed soil or water to turn nearby regolith into fertile ground.',
  living_dome_01:
    'Deliver soil or water by hand or belt. Mature domes provide garden jobs and forest recreation.',
  mycelium_dome_01: 'Forest recreation and 48 extra pantry spaces. Supply soil to grow food.',
  commons_01: 'Provides recreation that helps the colony welcome more residents.',
  terrain_pad_01: 'Levels a building deck and provides access to the mine shaft below.',
  pipe_joint_01:
    'Connects water utilities within 18 m. Extend the network with additional junctions.',
  water_tank_01:
    'Stores utility water. Upgrade for more capacity, or bottle water for crafting.',
};
function createStarterMachineDefinitions(): MachineDefinition[] {
  const services: MachineDefinition[] = [
    ['moxie_01', 'MOXIE Oxygen Plant', 8, 'colony'],
    ['sabatier_01', 'Sabatier Methane Plant', 18, 'colony'],
    ['excavator_01', 'Terr-C Excavator', 6, 'terrain'],
    ['hauler_01', 'Terr-D Dumptruck Rover', 0, 'vehicles'],
    ['polar_harvester_01', 'Terr-E Polar Harvester', 6, 'terrain'],
    ['restaurant_01', 'Colony Restaurant', 2, 'colony'],
    ['grocery_01', 'Grocery', 0, 'colony'],
    ['freezer_01', 'Freezer Chest', 1, 'colony'],
    ['digester_01', 'Bio Digester', 4, 'terraforming'],
    ['storage_depot_01', 'Storage Zone', 0, 'colony'],
    ['rover_pad_01', 'Terr-H Service Depot', 5, 'vehicles'],
    ['landing_pad_01', 'Earth Landing Pad', 6, 'vehicles'],
    ['hydroponics_01', 'Hydroponic Garden', 4, 'terraforming'],
    ['atmosphere_exchange_01', 'Atmospheric Exchange', 6, 'terraforming'],
    ...PLANET_INDUSTRY.map((s) => [s.id, s.name, s.kw, 'terraforming']),
    ['industrial_factory_01', 'Industrial Factory', 18, 'colony'],
    ['residential_tower_01', 'Residential Tower', 12, 'colony'],
    ['biology_lab_01', 'Biological Research Center', 5, 'terraforming'],
    ['soil_reclaimer_01', 'Soil Reclaimer', 2, 'terraforming'],
    ['mycelium_bed_01', 'Mycelium Bed', 0, 'terraforming'],
    ['living_dome_01', 'Living Spore Dome', 0, 'terraforming'],
    ['mycelium_dome_01', 'Glasshouse Forest', 10, 'terraforming'],
    ['commons_01', 'Recreation Dome', 3, 'colony'],
    ['terrain_pad_01', 'Foundation and mine shaft', 0, 'terrain'],
    ['pipe_joint_01', 'Pipe Junction', 0, 'colony'],
    ['water_tank_01', 'Water Tank', 0, 'colony'],
  ].map(([id, title, kw, category]) => ({
    ...createFallbackMachineDefinition(String(id), {
      title: String(title),
      category: String(category),
      subtitle: machinePurpose[String(id)],
    }),
    ports: [
      ...bioStations,
      'moxie_01',
      'sabatier_01',
      ...PLANET_INDUSTRY.map((s) => s.id),
      'industrial_factory_01',
      'excavator_01',
      'hauler_01',
      'polar_harvester_01',
      'restaurant_01',
      'grocery_01',
      'freezer_01',
      'digester_01',
      'hydroponics_01',
      'storage_depot_01',
      'rover_pad_01',
    ].includes(String(id))
      ? [
          ...(id === 'hydroponics_01' ? [] : [
            { id: 'itemIn', label: 'Local Item Buffer In', type: 'item' as const, direction: 'in' as const },
          ]),
          ...(id === 'digester_01' ? [
            { id: 'methaneOut', label: 'Methane Output', type: 'fluid' as const, direction: 'out' as const },
          ] : []),
          ...(planetIndustry(String(id)) || id === 'restaurant_01' || id === 'grocery_01'
            ? []
            : [
                {
                  id: 'itemOut',
                  label: 'Local Item Buffer Out',
                  type: 'item' as const,
                  direction: 'out' as const,
                },
              ]),
          ...(id === 'sabatier_01'
            ? [
                {
                  id: 'waterIn',
                  label: 'Net Water Canister Feed',
                  type: 'item' as const,
                  direction: 'in' as const,
                  maxRate: '2 Water / 60 powered seconds',
                },
                {
                  id: 'methaneOut',
                  label: 'Methane Output',
                  type: 'fluid' as const,
                  direction: 'out' as const,
                  maxRate: '1 process unit / 60 powered seconds',
                },
              ]
            : []),
          ...(['moxie_01', 'sabatier_01'].includes(String(id))
            ? [
                {
                  id: 'oxygenOut',
                  label: 'Oxygen Output',
                  type: 'fluid' as const,
                  direction: 'out' as const,
                  maxRate: `${id === 'moxie_01' ? 1 : 2} process units / 60 powered seconds`,
                },
                {
                  id: 'dataBus',
                  label: 'Process Telemetry',
                  type: 'data' as const,
                  direction: 'bidirectional' as const,
                },
              ]
            : []),
          ...(Number(kw)
            ? [
                {
                  id: 'powerIn',
                  label: 'Power Input',
                  type: 'power' as const,
                  direction: 'in' as const,
                  maxRate: `${kw} kW`,
                },
              ]
            : []),
        ]
      : createFallbackMachineDefinition(String(id)).ports,
    powerDemandKw: Number(kw),
    powerProfile: { demandKw: Number(kw) },
  }));
  return [
    ...services,
    {
      blueprintId: 'refinery_01',
      title: 'Refinery',
      subtitle: 'Refine Iron or Silicon from ore. Recover Aluminium or Lithium from Regolith.',
      category: 'colony',
      powerDemandKw: 5,
      internalPowerKw: 5,
      powerProfile: { demandKw: 5, internalPowerKw: 5 },
      ports: [
        { id: 'powerIn', label: 'Power Input', type: 'power', direction: 'in', maxRate: '5 kW' },
        { id: 'itemIn', label: 'Raw material', type: 'item', direction: 'in', maxRate: '64 items' },
        {
          id: 'waterIn',
          label: 'Tank feed',
          type: 'fluid',
          direction: 'in',
          maxRate: 'Up to 3 L / batch',
        },
        { id: 'itemOut', label: 'Refined metals', type: 'item', direction: 'out', maxRate: '3 batches/min' },
      ],
      widgets: [
        { type: 'power-grid-panel' },
        { type: 'automation-ports' },
        { type: 'action-buttons', actions: [...STANDARD_POWER_AND_DISMANTLE_ACTIONS] },
      ],
    },
    {
      blueprintId: 'replicator_01',
      title: 'Replicator Fabrication Console',
      subtitle:
        'Molecular fabricator with a built-in 5 kW Auxiliary RTG bootstrap cell for colony tools, components, and equipment.',
      category: 'colony',
      powerDemandKw: 5,
      internalPowerKw: 5,
      powerProfile: { demandKw: 5, internalPowerKw: 5 },
      ports: [
        { id: 'powerIn', label: 'Power Input', type: 'power', direction: 'in', maxRate: '5 kW' },
        {
          id: 'itemIn',
          label: 'Feedstock Hopper',
          type: 'item',
          direction: 'in',
          maxRate: '12/min',
        },
        {
          id: 'itemOut',
          label: 'Fabricated Output',
          type: 'item',
          direction: 'out',
          maxRate: '12/min',
        },
        {
          id: 'dataBus',
          label: 'Blueprint Telemetry',
          type: 'data',
          direction: 'bidirectional',
          maxRate: '100 Mbps',
        },
      ],
      widgets: [
        { type: 'status-banner', title: 'Fabrication Unit Status' },
        { type: 'power-grid-panel' },
        {
          type: 'crafting-station',
          filterByBuildingId: 'replicator_01',
          allowBasicRefining: false,
        },
        { type: 'automation-ports' },
        {
          type: 'action-buttons',
          actions: [...STANDARD_POWER_AND_DISMANTLE_ACTIONS],
        },
      ],
    },
    {
      blueprintId: 'solar_array_01',
      title: 'Solar Array',
      subtitle:
        'Up to 12 kW in clear daylight. Dust reduces output.',
      category: 'colony',
      powerGenerationKw: 12,
      powerProfile: { generationKw: 12 },
      ports: [
        {
          id: 'powerOut',
          label: 'DC Grid Output',
          type: 'power',
          direction: 'out',
          maxRate: '12 kW',
        },
        {
          id: 'dataBus',
          label: 'Array Telemetry',
          type: 'data',
          direction: 'out',
          maxRate: '10 Mbps',
        },
      ],
      widgets: [
        { type: 'status-banner', title: 'Solar Collector Status' },
        { type: 'power-grid-panel' },
        { type: 'automation-ports' },
        {
          type: 'action-buttons',
          actions: [...STANDARD_POWER_AND_DISMANTLE_ACTIONS],
        },
      ],
    },
    {
      blueprintId: 'wind_turbine_01',
      title: 'Mars Wind Turbine',
      subtitle: 'Up to 18 kW in strong wind. Calm stops generation.',
      category: 'colony',
      powerGenerationKw: 18,
      powerProfile: { generationKw: 18 },
      ports: [
        {
          id: 'powerOut',
          label: 'AC Grid Output',
          type: 'power',
          direction: 'out',
          maxRate: '18 kW',
        },
        {
          id: 'dataBus',
          label: 'Anemometer Feed',
          type: 'data',
          direction: 'out',
          maxRate: '10 Mbps',
        },
      ],
      widgets: [
        { type: 'status-banner', title: 'Turbine Generator Status' },
        { type: 'power-grid-panel' },
        { type: 'automation-ports' },
        {
          type: 'action-buttons',
          actions: [...STANDARD_POWER_AND_DISMANTLE_ACTIONS],
        },
      ],
    },
    {
      blueprintId: METHANE_GENERATOR.host,
      title: METHANE_GENERATOR.name,
      subtitle: METHANE_GENERATOR.description,
      category: 'colony',
      powerGenerationKw: METHANE_GENERATOR.powerKw,
      ports: [
        { id: 'powerOut', label: 'Grid output', type: 'power', direction: 'out', maxRate: '12 kW' },
        { id: 'methaneIn', label: 'Methane', type: 'fluid', direction: 'in', maxRate: '1 / min' },
        { id: 'oxygenIn', label: 'Oxygen', type: 'fluid', direction: 'in', maxRate: '2 / min' },
        { id: 'itemIn', label: 'Fuel canisters', type: 'item', direction: 'in' },
      ],
      widgets: [
        { type: 'status-banner', title: 'Generator status' },
        { type: 'power-grid-panel' },
        { type: 'automation-ports' },
        { type: 'action-buttons', actions: [...STANDARD_POWER_AND_DISMANTLE_ACTIONS] },
      ],
    },
    {
      blueprintId: 'powerpack_01',
      title: 'Powerpack',
      powerRelayRadius: 24,
      powerProfile: { relayRadius: 24 },
      subtitle: 'Store surplus power and supply the grid during shortages.',
      category: 'colony',
      ports: [
        { id: 'powerIn', label: 'Grid input', type: 'power', direction: 'in', maxRate: '30 kW per module' },
        { id: 'powerOut', label: 'Grid output', type: 'power', direction: 'out', maxRate: '30 kW per module' },
      ],
      widgets: [
        { type: 'power-grid-panel' },
        { type: 'automation-ports' },
        { type: 'action-buttons', actions: [...STANDARD_POWER_AND_DISMANTLE_ACTIONS] },
      ],
    },
    {
      ...createFallbackMachineDefinition(STREET_LIGHT.id, {
        title: 'Street Light',
        subtitle: 'Automatic spotlight. Rotate during placement to aim.',
        category: 'colony',
      }),
      powerDemandKw: STREET_LIGHT.kw,
      powerProfile: { demandKw: STREET_LIGHT.kw },
      ports: [
        { id: 'powerIn', label: 'Grid input', type: 'power', direction: 'in', maxRate: '0.3 kW' },
      ],
    },
    {
      blueprintId: 'power_pylon_01',
      title: 'Power Relay Pylon',
      subtitle:
        'Inductive power distribution relay extending colony grid reach across rough terrain.',
      category: 'colony',
      powerRelayRadius: 24,
      powerProfile: { relayRadius: 24 },
      ports: [
        {
          id: 'powerIn',
          label: 'Grid Trunk In',
          type: 'power',
          direction: 'in',
          maxRate: '100 kW',
        },
        {
          id: 'powerOut',
          label: 'Grid Distribution Out',
          type: 'power',
          direction: 'out',
          maxRate: '100 kW',
        },
        {
          id: 'dataBus',
          label: 'Mesh Network Relay',
          type: 'data',
          direction: 'bidirectional',
          maxRate: '1 Gbps',
        },
      ],
      widgets: [
        { type: 'status-banner', title: 'Relay Node Status' },
        { type: 'power-grid-panel' },
        { type: 'automation-ports' },
        {
          type: 'action-buttons',
          actions: [...STANDARD_POWER_AND_DISMANTLE_ACTIONS],
        },
      ],
    },
    {
      blueprintId: 'water_extractor_01',
      title: 'Subsurface Water Extractor',
      subtitle: 'Thermal vapor drill condensing buried Martian ice lenses into potable water.',
      category: 'colony',
      powerDemandKw: 8,
      powerProfile: { demandKw: 8 },
      ports: [
        { id: 'powerIn', label: 'Pump Power In', type: 'power', direction: 'in', maxRate: '8 kW' },
        {
          id: 'fluidOut',
          label: 'Purified Water Pipe',
          type: 'fluid',
          direction: 'out',
          maxRate: '6 L/min',
        },
        {
          id: 'itemOut',
          label: 'Canister Dispenser',
          type: 'item',
          direction: 'out',
          maxRate: '1 Water/cycle',
        },
        {
          id: 'dataBus',
          label: 'Aquifer Sensor',
          type: 'data',
          direction: 'bidirectional',
          maxRate: '25 Mbps',
        },
      ],
      widgets: [
        { type: 'status-banner', title: 'Extractor Pump Status' },
        { type: 'power-grid-panel' },
        {
          type: 'action-buttons',
          actions: [
            {
              id: 'extract-water',
              label: 'Extract Water (+1)',
              variant: 'primary',
              description:
                'Run a powered condensation cycle to collect 1 Water into your inventory.',
            },
            ...STANDARD_POWER_AND_DISMANTLE_ACTIONS,
          ],
        },
        { type: 'automation-ports' },
      ],
      onAction: async (actionId, context) => {
        if (actionId === 'extract-water') {
          if (!context.isEnabled) {
            return 'Subsurface Water Extractor is in standby. Power it online first.';
          }
          if (!context.isPowered) {
            return 'Insufficient colony power. Connect a Solar Array or Wind Turbine to extract water.';
          }
          const waterItem = createCraftedItem('water', 1);
          const added = await context.grantItem(waterItem);
          if (!added) {
            return 'Inventory is full. Free up a slot before extracting water.';
          }
          return 'Extracted 1x Water into inventory.';
        }
        return `Unsupported action "${actionId}" on ${context.definition.title}.`;
      },
    },
    {
      blueprintId: 'moss_seeder_01',
      title: 'Biological Moss Seeder',
      subtitle: 'Spray spores to build soil, then sow moss. Prime with 2 L for wider irrigation.',
      category: 'terraforming',
      powerDemandKw: 4,
      powerProfile: { demandKw: 4 },
      ports: [
        { id: 'powerIn', label: 'Power Input', type: 'power', direction: 'in', maxRate: '4 kW' },
        {
          id: 'fluidIn',
          label: 'Nutrient Water In',
          type: 'fluid',
          direction: 'in',
          maxRate: '2 L/min',
        },
        {
          id: 'itemIn',
          label: 'Spore Cartridge In',
          type: 'item',
          direction: 'in',
          maxRate: '4/min',
        },
        {
          id: 'dataBus',
          label: 'Biome Telemetry',
          type: 'data',
          direction: 'bidirectional',
          maxRate: '50 Mbps',
        },
      ],
      widgets: [
        { type: 'status-banner', title: 'Bio-Seeder Status' },
        { type: 'power-grid-panel' },
        { type: 'automation-ports' },
        {
          type: 'action-buttons',
          actions: [...STANDARD_POWER_AND_DISMANTLE_ACTIONS],
        },
      ],
    },
    {
      blueprintId: 'habitat_dome_01',
      title: 'Pressurized Habitat Dome',
      subtitle:
        'Environmental life-support shelter maintaining breathable atmosphere and thermal balance.',
      category: 'colony',
      powerDemandKw: 10,
      powerProfile: { demandKw: 10 },
      ports: [
        {
          id: 'powerIn',
          label: 'Life-Support Power In',
          type: 'power',
          direction: 'in',
          maxRate: '10 kW',
        },
        {
          id: 'fluidIn',
          label: 'Water Supply In',
          type: 'fluid',
          direction: 'in',
          maxRate: '4 L/min',
        },
        {
          id: 'dataBus',
          label: 'Atmosphere Monitor',
          type: 'data',
          direction: 'bidirectional',
          maxRate: '100 Mbps',
        },
      ],
      widgets: [
        { type: 'status-banner', title: 'Life Support Status' },
        { type: 'power-grid-panel' },
        { type: 'automation-ports' },
        {
          type: 'action-buttons',
          actions: [...STANDARD_POWER_AND_DISMANTLE_ACTIONS],
        },
      ],
    },
  ];
}

export const MachineRegistry = new MachineRegistryStore();

for (const definition of createStarterMachineDefinitions()) {
  MachineRegistry.register(definition);
}
