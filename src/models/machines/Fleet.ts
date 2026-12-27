/** Terr letters identify a job family, never construction order or a tier. */
export const TERR_ROLES = [
  {
    code: 'A',
    name: 'Field robot',
    purpose: 'Player surveying, gathering and construction',
    blueprints: [],
  },
  {
    code: 'B',
    name: 'Processor',
    purpose: 'Refining and component fabrication',
    blueprints: ['replicator_01'],
  },
  {
    code: 'C',
    name: 'Excavator',
    purpose: 'Automatic finite regolith collection',
    blueprints: ['excavator_01'],
  },
  {
    code: 'D',
    name: 'Dumptruck rover',
    purpose: 'Physical battery-powered hauling between buffers and Storage Zones',
    blueprints: ['hauler_01'],
  },
  {
    code: 'E',
    name: 'Polar harvester',
    purpose: 'Collect exposed frozen CO₂, then underlying water ice',
    blueprints: ['polar_harvester_01'],
  },
  {
    code: 'F',
    name: 'Water extractor',
    purpose: 'Pump finite buried ice into the water network',
    blueprints: ['water_extractor_01'],
  },
  {
    code: 'G',
    name: 'Biosystems',
    purpose: 'Produce food and irrigate pioneer moss',
    blueprints: ['hydroponics_01', 'moss_seeder_01'],
  },
  {
    code: 'H',
    name: 'Service depot',
    purpose: 'Grid-powered charging and funded automatic maintenance',
    blueprints: ['rover_pad_01'],
  },
] as const;
export function terrRole(blueprintId: string) {
  return TERR_ROLES.find((role) => (role.blueprints as readonly string[]).includes(blueprintId));
}

/** Fixed process infrastructure; these plants do not introduce a Terr robot role. */
export const PROCESS_PLANT_IDS = ['moxie_01', 'sabatier_01'] as const;
