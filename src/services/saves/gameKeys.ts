import { STARSHIP_STORAGE_KEY } from '@/models/starship/ShipState';
import { WRECKS_STORAGE_KEY } from '@/models/starship/WreckInventory';
// Only this allowlist belongs to gameplay. Browser preferences, unrelated
// applications and internal inventory metadata never enter the importer.
export const COLONY_KEY = 'terraform-colony-v1';

export const deviceKeys = new Set([
  'terraform-build-grid-v1',
  'terraform-performance-v1',
  'terraform-supersample-v1',
  'terraform-player-camera-v1',
  'terraform-drone-layers-v1',
  'terraform-native-resume',
  'settings',
  'terraform.machine-controls.v1',
  'terraform-terr-a-favorites-v1',
  'terraform-terr-c-mode-v1',
]);

const keys: Record<string, string> = {
  'terraform-build-grid-v1': 'buildGrid',
  [COLONY_KEY]: 'colony',
  [STARSHIP_STORAGE_KEY]: 'starship',
  [WRECKS_STORAGE_KEY]: 'pioneerWrecks',
  'terraform-performance-v1': 'quality',
  'terraform-supersample-v1': 'flag',
  'terraform-player-camera-v1': 'flag',
  'terraform-drone-layers-v1': 'strings',
  'terraform-native-resume': 'flag',
  terraform_together_player_id: 'identity',
  completedLevelsIds: 'levels',
  lastCompletedLevelsId: 'levels',
  playerGlobalPosition: 'position',
  'terraform-navigation-v1': 'navigation',
  'terraform-guidance-v1': 'guidance',
  'terraform.machine-controls.v1': 'bindings',
  'terraform-playtest-v1': 'playtest',
  'terraform-objectives-v1': 'strings',
  'terraform-objectives-v1-active': 'strings',
  'terraform-terr-a-favorites-v1': 'favorites',
  settings: 'settings',
  'terraform-terr-c-mode-v1': 'terrCMode',
};

export function validatorFor(key: string) {
  if (Object.hasOwn(keys, key)) return keys[key];
  if (key.startsWith('replicator:recipe:')) return 'recipe';
  if (key.startsWith('terraform.storage.slots.v1.')) return 'strings';
}
export const legacyStrings = new Set(['terrCMode', 'quality', 'identity', 'flag', 'levels']);
