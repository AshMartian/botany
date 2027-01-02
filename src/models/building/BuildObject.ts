import type { FloorPlan } from '@/models/building/FloorPlan';
// src/models/building/BuildObject.ts
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { FoundationFootprint } from './FoundationFootprint';

export type BuildCategory = 'colony' | 'terrain' | 'terraforming' | 'vehicles';

export type ProceduralBuildingPreset =
  | 'replicator'
  | 'refinery'
  | 'solar_array'
  | 'wind_turbine'
  | 'floodlight'
  | 'power_pylon'
  | 'powerpack'
  | 'habitat_dome'
  | 'moxie'
  | 'sabatier'
  | 'methane_generator'
  | 'water_extractor'
  | 'moss_seeder'
  | 'terrain_pad'
  | 'rover_pad'
  | 'water_tank'
  | 'pipe_joint'
  | 'landing_pad'
  | 'hydroponics'
  | 'commons'
  | 'excavator'
  | 'hauler'
  | 'restaurant'
  | 'grocery'
  | 'freezer'
  | 'digester'
  | 'storage_depot'
  | 'polar_harvester'
  | 'industrial_factory'
  | 'residential_tower'
  | 'mycelium_dome'
  | 'biology_lab'
  | 'soil_reclaimer'
  | 'mycelium_bed'
  | 'living_dome'
  | 'atmosphere_exchange'
  | 'solar_mirror'
  | 'carbon_vault'
  | 'air_terminal'
  | 'generic';

export interface PlacedBuildingEffect {
  type: 'paint_moss';
  radius: number;
  strength?: number;
}

export interface BuildResourceCost {
  [resourceName: string]: number;
}

/** A fresh bill for a configured structure, recipe or furnishing. Pure so
 * production and floor plans can share it without loading the registries. */
export function bill(
  entry: { inputs: BuildResourceCost } | { resourceCost: BuildResourceCost },
  batches = 1
): BuildResourceCost {
  if (!Number.isSafeInteger(batches) || batches < 1) throw Error('Invalid batch count.');
  const inputs = 'inputs' in entry ? entry.inputs : entry.resourceCost;
  return Object.fromEntries(
    Object.entries(inputs).map(([name, q]) => {
      const quantity = q * batches;
      if (!Number.isSafeInteger(quantity) || quantity < 0)
        throw Error('Invalid material quantity.');
      return [name, quantity];
    })
  );
}

export interface BuildObjectOptions {
  category?: BuildCategory;
  tier?: number;
  tags?: string[];
  proceduralPreset?: ProceduralBuildingPreset;
  footprintRadius?: number;
  placementFactoryLayout?: 0 | 1;
  placementFootprint?: FoundationFootprint;
  foundationFootprint?: FoundationFootprint;
  onPlacedEffect?: PlacedBuildingEffect;
  powerOutputKw?: number;
  powerDrawKw?: number;
  powerRelayRadius?: number;
}

export interface IBuildObject {
  /** Transient scale for a recovered upgraded structure's placement preview. */
  previewPowerpackModules?: number;
  previewFactoryExpansion?: boolean | number;
  previewScale?: { width: number; height: number };
  floorPlan?: FloorPlan;
  id: string;
  name: string;
  description: string;
  resourceCost: BuildResourceCost;
  prefabPath: string;
  /** Legacy authored-pivot hint. Gameplay now grounds model bounds instead. */
  placementOffset?: Vector3;
  category: BuildCategory;
  tier: number;
  tags: string[];
  proceduralPreset?: ProceduralBuildingPreset;
  footprintRadius?: number;
  placementFactoryLayout?: 0 | 1;
  placementFootprint?: FoundationFootprint;
  foundationFootprint?: FoundationFootprint;
  onPlacedEffect?: PlacedBuildingEffect;
  powerOutputKw?: number;
  powerDrawKw?: number;
  powerRelayRadius?: number;
}

export class BuildObject implements IBuildObject {
  public id: string;
  public name: string;
  public description: string;
  public resourceCost: BuildResourceCost;
  public prefabPath: string;
  public placementOffset: Vector3;
  public category: BuildCategory;
  public tier: number;
  public tags: string[];
  public proceduralPreset?: ProceduralBuildingPreset;
  public footprintRadius?: number;
  public placementFactoryLayout?: 0 | 1;
  public placementFootprint?: FoundationFootprint;
  public foundationFootprint?: FoundationFootprint;
  public onPlacedEffect?: PlacedBuildingEffect;
  public powerOutputKw?: number;
  public powerDrawKw?: number;
  public powerRelayRadius?: number;

  constructor(
    id: string,
    name: string,
    description: string,
    resourceCost: BuildResourceCost,
    prefabPath: string,
    placementOffset: Vector3 = Vector3.Zero(),
    options: BuildObjectOptions = {}
  ) {
    this.id = id;
    this.name = name;
    this.description = description;
    this.resourceCost = resourceCost;
    this.prefabPath = prefabPath;
    this.placementOffset = placementOffset;
    this.category = options.category ?? 'colony';
    this.tier = options.tier ?? 1;
    this.tags = options.tags ? [...options.tags] : [];
    this.proceduralPreset = options.proceduralPreset;
    this.footprintRadius = options.footprintRadius;
    this.placementFactoryLayout = options.placementFactoryLayout;
    this.placementFootprint = options.placementFootprint;
    this.foundationFootprint = options.foundationFootprint;
    this.onPlacedEffect = options.onPlacedEffect;
    this.powerOutputKw = options.powerOutputKw;
    this.powerDrawKw = options.powerDrawKw;
    this.powerRelayRadius = options.powerRelayRadius;
  }
}
