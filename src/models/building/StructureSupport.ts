import type { IBuildObject, ProceduralBuildingPreset } from './BuildObject';
import { factoryFootprint } from './FactoryLayout';
import { floorY, planRadius } from './FloorPlan';
import {
  FOUNDATION_DECK_HEIGHT,
  foundationRadius,
  type FoundationFootprint,
} from './FoundationFootprint';

export type SupportMode = 'grade' | 'surface' | 'mobile';
interface Datum {
  floor: number;
  kind: 'floor' | 'deck' | 'ground';
  mode?: SupportMode;
}
// Every procedural family declares what a matched level means. Bounds-based
// grounding in BuildingModel keeps each support plane at local y=0.
export const supportDatums: Record<ProceduralBuildingPreset, Datum> = {
  replicator: { floor: 0, kind: 'ground' },
  refinery: { floor: 0, kind: 'ground' },
  solar_array: { floor: 0, kind: 'ground' },
  wind_turbine: { floor: 0, kind: 'ground' },
  floodlight: { floor: 0, kind: 'ground' },
  power_pylon: { floor: 0, kind: 'ground' },
  powerpack: { floor: 0, kind: 'ground' },
  habitat_dome: { floor: 0.36, kind: 'floor' },
  moxie: { floor: 0, kind: 'ground' },
  sabatier: { floor: 0, kind: 'ground' },
  methane_generator: { floor: 0, kind: 'ground' },
  water_extractor: { floor: 0, kind: 'ground' },
  moss_seeder: { floor: 0, kind: 'ground' },
  terrain_pad: { floor: FOUNDATION_DECK_HEIGHT, kind: 'deck' },
  rover_pad: { floor: 0.22, kind: 'deck' },
  water_tank: { floor: 0, kind: 'ground' },
  pipe_joint: { floor: 0, kind: 'ground', mode: 'surface' },
  landing_pad: { floor: 0.3, kind: 'deck' },
  hydroponics: { floor: 0, kind: 'ground' },
  commons: { floor: 0.36, kind: 'floor' },
  excavator: { floor: 0, kind: 'ground' },
  hauler: { floor: 0, kind: 'ground', mode: 'mobile' },
  restaurant: { floor: 0.15, kind: 'floor' },
  grocery: { floor: 0.15, kind: 'floor' },
  freezer: { floor: 0, kind: 'ground' },
  digester: { floor: 0, kind: 'ground' },
  storage_depot: { floor: 0, kind: 'ground' },
  polar_harvester: { floor: 0, kind: 'ground' },
  industrial_factory: { floor: 0.072, kind: 'floor' },
  residential_tower: { floor: 0.072, kind: 'floor' },
  mycelium_dome: { floor: 0.12, kind: 'floor' },
  biology_lab: { floor: 0, kind: 'ground' },
  soil_reclaimer: { floor: 0, kind: 'ground' },
  mycelium_bed: { floor: 0, kind: 'ground' },
  living_dome: { floor: 0.11, kind: 'floor' },
  atmosphere_exchange: { floor: 0, kind: 'ground' },
  solar_mirror: { floor: 0, kind: 'ground' },
  carbon_vault: { floor: 0, kind: 'ground' },
  air_terminal: { floor: 0, kind: 'ground' },
  generic: { floor: 0, kind: 'ground' },
};
export type SupportBlueprint = Pick<
  IBuildObject,
  | 'id'
  | 'proceduralPreset'
  | 'floorPlan'
  | 'foundationFootprint'
  | 'previewFactoryExpansion'
  | 'footprintRadius'
>;
export function structureSupport(blueprint: SupportBlueprint) {
  const datum = supportDatums[blueprint.proceduralPreset ?? 'generic'];
  const footprint: FoundationFootprint | undefined =
    blueprint.id === 'industrial_factory_01'
      ? factoryFootprint(blueprint.previewFactoryExpansion)
      : blueprint.foundationFootprint;
  const radius = blueprint.floorPlan
    ? planRadius(blueprint.floorPlan)
    : footprint
      ? foundationRadius(footprint)
      : (blueprint.footprintRadius ?? 2);
  return {
    ...datum,
    mode: datum.mode ?? 'grade',
    footprint,
    radius,
    floor: blueprint.floorPlan ? floorY(0) + 0.018 : datum.floor,
  };
}
