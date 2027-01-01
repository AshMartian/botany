import { FLOODLIGHT } from './FloodlightSpec';
import { METHANE_GENERATOR } from '@/models/machines/MethaneGenerator';
import { POWERPACK } from '../machines/Powerpack';
import { PLANET_INDUSTRY, industryPurpose } from '../machines/PlanetIndustry';
import { REGOLITH_CELL_CAPACITY } from '@/models/machines/ResourceBudgets';
// src/models/building/BuildRegistry.ts
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { BuildCategory, BuildObject, IBuildObject } from './BuildObject';
import { Replicator } from './objects/Replicator';

export interface BuildCategoryMeta {
  id: BuildCategory;
  label: string;
  description: string;
}

export const BUILD_CATEGORIES: Array<{
  id: BuildCategory;
  label: string;
  description: string;
}> = [
  {
    id: 'colony',
    label: 'Colony & Services',
    description: 'Core colony infrastructure, power generation, habitats, and resource processing.',
  },
  {
    id: 'terrain',
    label: 'Terrain & Excavation',
    description: 'Foundations, leveling pads, and surface excavation structures.',
  },
  {
    id: 'terraforming',
    label: 'Terraforming & Biology',
    description: 'Bio-seeders and ecological equipment for transforming the Martian surface.',
  },
  {
    id: 'vehicles',
    label: 'Vehicles & Mobility',
    description: 'Rover charging pads and surface transport support infrastructure.',
  },
];

export class BuildRegistryStore {
  private blueprints = new Map<string, IBuildObject>();

  public registerBlueprint(bp: IBuildObject): void {
    this.blueprints.set(bp.id, bp);
  }

  public getAllBlueprints(): IBuildObject[] {
    return Array.from(this.blueprints.values());
  }

  public getByCategory(cat: BuildCategory): IBuildObject[] {
    return this.getAllBlueprints().filter((bp) => bp.category === cat);
  }

  public getById(id: string): IBuildObject | undefined {
    return this.blueprints.get(id);
  }
}

function createStarterBlueprints(): IBuildObject[] {
  return [
    new Replicator(),
    new BuildObject(
      'refinery_01',
      'Refinery',
      'Smelt ore or separate four metals from Regolith. Start dry with Aluminium. Add water for higher yields. Built-in 5 kW RTG · 64 items.',
      { Regolith: 5 },
      '',
      Vector3.Zero(),
      {
        category: 'colony',
        tier: 1,
        proceduralPreset: 'refinery',
        footprintRadius: 2,
        powerDrawKw: 5,
        tags: ['Refining', 'Ore', 'Automation'],
      }
    ),
    new BuildObject(
      'residential_tower_01',
      'Residential Tower',
      'Four resident berths and a district station. Nearby towers, forests and factories connect within 48 m. Enter the marked airlock.',
      { Iron: 12, Regolith: 20, Wire: 6, 'Power Core': 2 },
      '',
      Vector3.Zero(),
      {
        proceduralPreset: 'residential_tower',
        footprintRadius: 6.5,
        tier: 3,
        powerDrawKw: 12,
        tags: ['Housing', 'Transit'],
      }
    ),
    new BuildObject(
      'industrial_factory_01',
      'Industrial Factory',
      'Fit 6 machines, expandable to 8. Cable a generator to the 0.25 kWh battery. Use F inside to fit machines and conveyors. Holds 192 items.',
      { Iron: 15, Regolith: 18, Wire: 8, 'Power Core': 3 },
      '',
      Vector3.Zero(),
      {
        proceduralPreset: 'industrial_factory',
        footprintRadius: 9.5,
        tier: 3,
        powerDrawKw: 0, // Empty shell. Each installed machine and conveyor has its own load.
        tags: ['Automation', 'Industry', 'Transit'],
      }
    ),
    new BuildObject(
      'mycelium_dome_01',
      'Glasshouse Forest',
      'A glass greenhouse with mature trees, recreation and pantry space. Add soil for edible understory crops. Connects to district transit.',
      { Iron: 10, Regolith: 15, Water: 8, 'Silicon Wafer': 4 },
      '',
      Vector3.Zero(),
      {
        proceduralPreset: 'mycelium_dome',
        footprintRadius: 11,
        tier: 3,
        category: 'terraforming',
        powerDrawKw: 10,
        tags: ['Forest', 'Biology', 'Transit'],
      }
    ),
    new BuildObject(
      'moxie_01',
      'MOXIE Oxygen Plant',
      'An atmospheric CO₂ filter, compressor and solid-oxide electrolysis stack. At 8 kW, each 60 powered seconds makes 1 Oxygen process unit and vents CO. No water feed. Holds 32 items; yields and timing are game-scaled.',
      { Iron: 6, Silicon: 3, Wire: 4, 'Power Core': 1 },
      '',
      Vector3.Zero(),
      {
        category: 'colony',
        tier: 2,
        proceduralPreset: 'moxie',
        footprintRadius: 2.4,
        powerDrawKw: 8,
        tags: ['Industry', 'Atmosphere', 'Oxygen', 'Automation'],
      }
    ),
    new BuildObject(
      'sabatier_01',
      'Sabatier Methane Plant',
      'Integrated water electrolysis and atmospheric CO₂ methanation with internal water recycling. At 18 kW, each 60 powered seconds consumes net 2 Water and makes 1 Methane + 2 Oxygen process units. Holds 32 items; yields and timing are game-scaled.',
      { Iron: 8, Silicon: 4, Wire: 4, 'Power Core': 2 },
      '',
      Vector3.Zero(),
      {
        category: 'colony',
        tier: 2,
        proceduralPreset: 'sabatier',
        footprintRadius: 2.4,
        powerDrawKw: 18,
        tags: ['Industry', 'Atmosphere', 'Methane', 'Automation'],
      }
    ),
    new BuildObject(
      METHANE_GENERATOR.host,
      METHANE_GENERATOR.name,
      METHANE_GENERATOR.description,
      METHANE_GENERATOR.cost,
      '',
      Vector3.Zero(),
      {
        category: 'colony',
        tier: 2,
        proceduralPreset: 'methane_generator',
        footprintRadius: 2.4,
        powerOutputKw: METHANE_GENERATOR.powerKw,
        tags: ['Power', 'Methane', 'Oxygen', 'Automation'],
      }
    ),
    new BuildObject(
      'restaurant_01',
      'Colony Restaurant',
      'Four seats. Deliver food for shared meals near homes.',
      { Iron: 6, Regolith: 6, Wire: 2 },
      '',
      Vector3.Zero(),
      { category: 'colony', proceduralPreset: 'restaurant', footprintRadius: 3.3, powerDrawKw: 2, tags: ['Food', 'Dining'] }
    ),
    new BuildObject(
      'grocery_01',
      'Grocery',
      'Neighborhood pickup for take-home meals. Supply food by belt or pack.',
      { Iron: 3, Regolith: 4 },
      '',
      Vector3.Zero(),
      { category: 'colony', proceduralPreset: 'grocery', footprintRadius: 2.3, powerDrawKw: 0, tags: ['Food', 'Market'] }
    ),
    new BuildObject(
      'freezer_01',
      'Freezer Chest',
      'Stores 48 food. Power the chest for automatic transfers.',
      { Iron: 2, Silicon: 1, Wire: 1 },
      '',
      Vector3.Zero(),
      { category: 'colony', proceduralPreset: 'freezer', footprintRadius: 0.8, powerDrawKw: 1, tags: ['Food', 'Storage'] }
    ),
    new BuildObject(
      'digester_01',
      'Bio Digester',
      'Water + biomass or food → methane and nutrients. Send nutrients to a Soil Reclaimer.',
      { Iron: 5, Regolith: 4, Wire: 2 },
      '',
      Vector3.Zero(),
      { category: 'terraforming', proceduralPreset: 'digester', footprintRadius: 2.2, powerDrawKw: 4, tags: ['Compost', 'Methane', 'Recycling'] }
    ),
    new BuildObject(
      'storage_depot_01',
      'Storage Zone',
      'Stores 240 items. Load or collect stock here; Terr-D moves cargo between buffers and zones.',
      { Iron: 2, Regolith: 2 },
      '',
      Vector3.Zero(),
      { proceduralPreset: 'storage_depot', footprintRadius: 2.2, tags: ['Storage', 'Logistics'] }
    ),
    new BuildObject(
      'excavator_01',
      'Terr-C Excavator',
      '4 m³ per Regolith · 32 items · 6 kW. Plan the opening in Manage; drive down to continue.',
      { Iron: 3, Wire: 2, Regolith: 2 },
      '',
      Vector3.Zero(),
      {
        proceduralPreset: 'excavator',
        category: 'terrain',
        footprintRadius: 2,
        powerDrawKw: 6,
        tags: ['Terr-C', 'Resource', 'Automation'],
      }
    ),
    new BuildObject(
      'hauler_01',
      'Terr-D Dumptruck Rover',
      'Deploy on open ground and configure pickup, delivery and resource. Physically drives up to 4 items between cleared docks within 80 m. Uses a 200 Wh battery and 2 kW traction; charges at a Service Depot.',
      { Iron: 4, Wire: 2, 'Power Core': 1 },
      '',
      Vector3.Zero(),
      {
        proceduralPreset: 'hauler',
        category: 'vehicles',
        tier: 2,
        footprintRadius: 2.2,
        powerDrawKw: 0,
        tags: ['Terr-D', 'Logistics', 'Automation'],
      }
    ),
    new BuildObject(
      'polar_harvester_01',
      'Terr-E Polar Harvester',
      'Collects 1 kg of exposed polar stock every 10 powered seconds. Removes CO₂ cover before water ice. Draws 6 kW.',
      { Iron: 3, Silicon: 2, Wire: 2 },
      '',
      Vector3.Zero(),
      {
        proceduralPreset: 'polar_harvester',
        category: 'terrain',
        tier: 2,
        footprintRadius: 1.8,
        powerDrawKw: 6,
        tags: ['Terr-E', 'Resource', 'Polar', 'Automation'],
      }
    ),
    new BuildObject(
      'water_tank_01',
      'Water Tank',
      'Stores 24 L and feeds connected machines when pumps stop.',
      { Iron: 3, Silicon: 1 },
      '',
      Vector3.Zero(),
      { proceduralPreset: 'water_tank', tags: ['Water', 'Storage'], footprintRadius: 1.5 }
    ),
    new BuildObject(
      'pipe_joint_01',
      'Pipe Junction',
      'Extends water lines by 18 m. Switch off to isolate branches.',
      { Iron: 1 },
      '',
      Vector3.Zero(),
      { proceduralPreset: 'pipe_joint', tags: ['Water', 'Pipe'], footprintRadius: 0.45 }
    ),
    new BuildObject(
      'landing_pad_01',
      'Earth Landing Pad',
      'Receives one four-unit starter aid shipment per world and supports resident arrivals. Draws 6 kW.',
      { Iron: 6, Wire: 2, Regolith: 4 },
      '',
      Vector3.Zero(),
      {
        proceduralPreset: 'landing_pad',
        category: 'vehicles',
        tags: ['Supply', 'Rocket'],
        footprintRadius: 4,
        powerDrawKw: 6,
      }
    ),
    new BuildObject(
      'hydroponics_01',
      'Hydroponic Garden',
      'Sow soy in soil. Supply 1 L/min and 2–4 kW. Grow lights dim in sunlight.',
      { Iron: 2, Silicon: 2, Water: 1 },
      '',
      Vector3.Zero(),
      {
        proceduralPreset: 'hydroponics',
        category: 'terraforming',
        tags: ['Food', 'Water'],
        footprintRadius: 2,
        powerDrawKw: 4,
      }
    ),
    new BuildObject(
      'commons_01',
      'Recreation Dome',
      'A powered gathering space for six residents. Draws 3 kW.',
      { Iron: 3, Silicon: 2 },
      '',
      Vector3.Zero(),
      { proceduralPreset: 'commons', tags: ['Entertainment'], footprintRadius: 3.7, powerDrawKw: 3 }
    ),
    new BuildObject(
      'solar_array_01',
      'Solar Array',
      'Sun-tracking petals supply up to 12 kW. Closes during dust storms and cleans inside its night shelter.',
      { 'Photovoltaic Cell': 2, Wire: 2, Iron: 1 },
      '',
      Vector3.Zero(),
      {
        category: 'colony',
        tier: 1,
        tags: ['Power', 'Colony'],
        proceduralPreset: 'solar_array',
        footprintRadius: 1.8,
        powerOutputKw: 12,
      }
    ),
    new BuildObject(
      'wind_turbine_01',
      'Wind Turbine',
      'Up to 18 kW in strong wind. Calm stops generation. Craft rotor blades and an aluminium Alternator at Terr-B without silicon.',
      { 'Rotor Blade': 3, Alternator: 1, Wire: 2 },
      '',
      Vector3.Zero(),
      {
        category: 'colony',
        tier: 1,
        tags: ['Power', 'Wind', 'Colony'],
        proceduralPreset: 'wind_turbine',
        footprintRadius: 2.0,
        powerOutputKw: 18,
      }
    ),
    new BuildObject(
      POWERPACK.host,
      'Powerpack',
      'Store spare grid power and cover shortages automatically. Stack up to four 120 kWh modules.',
      { ...POWERPACK.cost },
      '',
      Vector3.Zero(),
      {
        category: 'colony',
        tier: 1,
        tags: ['Power', 'Storage', 'Batteries', 'Battery', 'Lithium'],
        proceduralPreset: 'powerpack',
        powerRelayRadius: 24,
        footprintRadius: 1.9,
      }
    ),
    new BuildObject(
      FLOODLIGHT.id,
      'Floodlight',
      'Rotate to aim the beam. Uses up to 0.3 kW when light fades.',
      { Iron: 2, Wire: 1, Silicon: 1 },
      '',
      Vector3.Zero(),
      {
        category: 'colony',
        tier: 1,
        tags: ['Power', 'Lighting', 'Spotlight', 'Street Light', 'Streetlight', 'Lamp'],
        proceduralPreset: 'floodlight',
        footprintRadius: 0.55,
        powerDrawKw: FLOODLIGHT.kw,
      }
    ),
    new BuildObject(
      'power_pylon_01',
      'Power Pylon',
      'Relay wires in 24 m spans for 10% lower demand. Install a lithium battery here to store spare power.',
      { Iron: 2, Wire: 3 },
      '',
      Vector3.Zero(),
      {
        category: 'colony',
        tier: 1,
        tags: ['Power', 'Relay', 'Automation', 'Battery', 'Lithium'],
        proceduralPreset: 'power_pylon',
        footprintRadius: 1.0,
        powerRelayRadius: 24,
      }
    ),
    new BuildObject(
      'habitat_dome_01',
      'Habitat Dome',
      'Provides four resident beds. Life support draws 10 kW; arrivals also need stored water, food, jobs and recreation.',
      { Iron: 6, Silicon: 3, Regolith: 5 },
      '',
      Vector3.Zero(),
      {
        category: 'colony',
        tier: 2,
        tags: ['Shelter', 'Oxygen'],
        proceduralPreset: 'habitat_dome',
        footprintRadius: 3.7,
      }
    ),
    new BuildObject(
      'water_extractor_01',
      'Water Extractor',
      'Survey with V. Pumps 6 L/min from finite ice into pipes within 18 m. Draws 8 kW.',
      { Iron: 3, Regolith: 2 },
      '',
      Vector3.Zero(),
      {
        category: 'colony',
        tier: 1,
        tags: ['Resource', 'Water'],
        proceduralPreset: 'water_extractor',
        footprintRadius: 1.6,
      }
    ),
    new BuildObject(
      'terrain_pad_01',
      'Terrain Leveler Pad',
      'Cast a reinforced level deck. Mix Concrete from Regolith and Water. Snap modules onto the slab.',
      { Concrete: 4, Iron: 1 },
      '',
      Vector3.Zero(),
      {
        category: 'terrain',
        tier: 1,
        tags: ['Terrain', 'Foundation'],
        proceduralPreset: 'terrain_pad',
        footprintRadius: 4.5,
      }
    ),
    new BuildObject(
      'biology_lab_01',
      'Biological Research Center',
      'Housed colonists study surface mycelium, living domes, forest succession and pollinators. Collect starter cultures here.',
      { Iron: 8, Wire: 4, Water: 4, 'Silicon Wafer': 2 },
      '',
      Vector3.Zero(),
      {
        proceduralPreset: 'biology_lab',
        footprintRadius: 4.8,
        tier: 2,
        category: 'terraforming',
        powerDrawKw: 5,
        tags: ['Research', 'Colonists'],
      }
    ),
    new BuildObject(
      'soil_reclaimer_01',
      'Soil Reclaimer',
      'Mix regolith with nutrients for 2 soil, or biomass or waste for 1.',
      { Iron: 4, Wire: 2, Regolith: 4 },
      '',
      Vector3.Zero(),
      {
        proceduralPreset: 'soil_reclaimer',
        footprintRadius: 2.6,
        tier: 2,
        category: 'terraforming',
        powerDrawKw: 2,
        tags: ['Soil', 'Waste'],
      }
    ),
    new BuildObject(
      'mycelium_bed_01',
      'Mycelium Bed',
      'Plant a culture from the research center. Feed soil or water to spread a network up to 36 m across the surface. Dig enriched ground for soil.',
      { 'Mycelium Culture': 1 },
      '',
      Vector3.Zero(),
      {
        proceduralPreset: 'mycelium_bed',
        footprintRadius: 1.8,
        tier: 2,
        category: 'terraforming',
        tags: ['Soil', 'Fungus'],
      }
    ),
    new BuildObject(
      'living_dome_01',
      'Living Spore Dome',
      'Plant on fertile ground. Feed soil or water to grow two full-size daughters. Plant 12–16.6 m from another dome to share a roof.',
      { 'Dome Spore': 1 },
      '',
      Vector3.Zero(),
      {
        proceduralPreset: 'living_dome',
        footprintRadius: 12,
        tier: 3,
        category: 'terraforming',
        tags: ['Fungus', 'Forest', 'Transit'],
      }
    ),
    new BuildObject(
      'moss_seeder_01',
      'Moss Seeder',
      'Draws 4 kW. Spray lab spores and water to build soil before sowing moss. Prime the bed with 2 L from a pump within 18 m for wider irrigation.',
      { Regolith: 2, Water: 1 },
      '',
      Vector3.Zero(),
      {
        category: 'terraforming',
        tier: 1,
        tags: ['Biology', 'Moss', 'Terraforming'],
        proceduralPreset: 'moss_seeder',
        footprintRadius: 1.5,
        onPlacedEffect: {
          type: 'paint_moss',
          radius: 10,
          strength: 0.9,
        },
      }
    ),
    new BuildObject(
      'rover_pad_01',
      'Terr-H Service Depot',
      'Charges 200 Wh rover batteries and repairs nearby machines using manufactured Maintenance Kits. Draws 5 kW; holds 16 kits.',
      { Iron: 5, Silicon: 2 },
      '',
      Vector3.Zero(),
      {
        category: 'vehicles',
        tier: 2,
        tags: ['Vehicles', 'Power'],
        proceduralPreset: 'rover_pad',
        powerDrawKw: 5,
        footprintRadius: 3.2,
      }
    ),
    new BuildObject(
      'atmosphere_exchange_01',
      'Atmospheric Exchange',
      'Draws 6 kW to boost CO₂ capture and O₂ release near an active garden, forest, living dome or moss bed. Install within 120 m.',
      { 'Exchange Membrane': 4, 'Alloy Frame': 3, Wire: 4, 'Power Core': 2 },
      '',
      Vector3.Zero(),
      {
        category: 'terraforming',
        tier: 3,
        tags: ['Atmosphere', 'Oxygen', 'Climate', 'Factory', 'Filtration'],
        proceduralPreset: 'atmosphere_exchange',
        powerDrawKw: 6,
        footprintRadius: 2.4,
      }
    ),
    ...PLANET_INDUSTRY.map(
      (s) =>
        new BuildObject(s.id, s.name, industryPurpose(s), s.cost, '', Vector3.Zero(), {
          category: 'terraforming',
          tier: 3,
          tags: s.tags,
          proceduralPreset: s.preset,
          powerDrawKw: s.kw,
          footprintRadius: s.radius,
        })
    ),
  ];
}

export const BuildRegistry = new BuildRegistryStore();

for (const blueprint of createStarterBlueprints()) {
  BuildRegistry.registerBlueprint(blueprint);
}
