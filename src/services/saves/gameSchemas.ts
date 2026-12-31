import type { SaveSchema } from './protocol';

export const inventorySchema: SaveSchema = {
  name: 'game-inventory',
  version: 4,
  stores: { 'player-inventories': {}, 'polar-deposits': {}, 'game-json': {} },
  jsonStore: 'game-json',
};
export const buildingSchema: SaveSchema = {
  name: 'game-buildings',
  version: 2,
  stores: { 'placed-structures': { keyPath: 'id' } },
};
export const terrainSchema: SaveSchema = {
  name: 'game-terrain',
  version: 3,
  stores: { 'terrain-chunks': {}, 'terrain-metadata': {} },
};
