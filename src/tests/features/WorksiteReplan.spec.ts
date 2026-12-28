import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { replanWorksiteFill, progressOf, type Worksite } from '@/models/machines/Worksite';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { productionItem } from '@/models/machines/Production';
import WorldManager from '@/models/terrain/WorldManager';
const terrain = vi.hoisted(() => ({ fill: 4, flatten: vi.fn() }));
vi.mock('@/models/terrain/TerrainModificationManager', () => ({
  default: {
    getInstance: () => ({
      setScene() {
        /* Scene writes are outside this ledger fixture. */
      },
      previewFlattenAtPoint: () => ({ regolithNeeded: terrain.fill, regolithYield: 0 }),
      flattenTerrainAtPoint: terrain.flatten,
    }),
  },
}));
import BuildingPlacementService, {
  replanSiteEarthworks,
} from '@/services/BuildingPlacementService';
let counter = 0;
const id = 'site_replan';
function current(production: ReturnType<typeof useProductionStore>): Worksite {
  const value = production.data.worksites?.[id];
  if (!value) throw new Error('Expected a retained worksite');
  return value;
}
function site(): Worksite {
  const origin = WorldManager.getGlobalPlayerPosition();
  return {
    building: {
      id,
      blueprintId: 'replicator_01',
      paidMaterials: { Regolith: 3 },
      placedByPlayerId: 'replan',
      position: { x: 10, y: 0, z: 10 },
      globalPosition: { x: origin.x + 10, y: 0, z: origin.z + 10 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    },
    fill: 2,
    required: { regolith: 5 },
    delivered: { regolith: 5 },
  };
}
beforeEach(() => {
  setActivePinia(createPinia());
  terrain.fill = 4;
  terrain.flatten.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function setup() {
  const player = 'replan-' + ++counter;
  usePlayerStore().setPlayerId(player);
  const inventory = useInventoryStore(),
    production = useProductionStore(),
    buildings = useBuildingStore();
  await inventory.initializeInventory(player);
  await production.load();
  expect(
    await production.transact(({ production: state }) => {
      state.worksites = { [id]: site() };
      return '';
    })
  ).toBe(true);
  const service = Object.create(BuildingPlacementService.prototype) as BuildingPlacementService;
  Object.assign(service, {
    buildingStore: buildings,
    scene: { getMeshByName: () => null },
    routeConflict: '',
    validatePosition: vi.fn(() => true),
  });
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ chunkId: '0_0', y: 0 }) });
  return { service, inventory, production, buildings, player };
}

it('raises only the positive fill difference while retaining delivered blueprint costs and rejecting bad or sealing quotes', () => {
  const draft = site(),
    building = JSON.stringify(draft.building),
    delivered = JSON.stringify(draft.delivered);
  expect(replanWorksiteFill(draft, 4)).toBe(2);
  expect(draft.required).toEqual({ regolith: 7 });
  expect(draft.fill).toBe(4);
  expect(replanWorksiteFill(draft, 4)).toBe(0);
  expect(replanWorksiteFill(draft, 1)).toBe(0);
  expect(draft.fill).toBe(4);
  expect(draft.required.regolith).toBe(7);
  expect(JSON.stringify(draft.building)).toBe(building);
  expect(JSON.stringify(draft.delivered)).toBe(delivered);
  expect(() => replanWorksiteFill(draft, NaN)).toThrow();
  draft.sealing = true;
  expect(() => replanWorksiteFill(draft, 6)).toThrow(/finishing/);
});

it('keeps the safety blocker until explicit replan, durably adds exactly extra fill and survives duplicate requests/reload', async () => {
  const { service, production } = await setup();
  const supply = vi.spyOn(production, 'supplyWorksite').mockResolvedValue(true);
  expect(await service.finishSite(current(production))).toBe('Ground changed · replan site');
  expect(terrain.flatten).not.toHaveBeenCalled();
  expect(await service.replanSite(id)).toBe('');
  expect(await service.replanSite(id)).toBe('');
  expect(supply).toHaveBeenCalledWith(id);
  await production.load();
  expect(current(production)).toMatchObject({
    fill: 4,
    required: { regolith: 7 },
    delivered: { regolith: 5 },
    building: { paidMaterials: { Regolith: 3 } },
  });
  expect(progressOf(current(production)).complete).toBe(false);
  expect(terrain.flatten).not.toHaveBeenCalled();
});

it('charges only the remaining two loose regolith and completes the funded structure once', async () => {
  const { service, production, inventory, buildings, player } = await setup();
  vi.spyOn(production, 'supplyWorksite').mockResolvedValue(true);
  expect(await service.replanSite(id)).toBe('');
  expect(await inventory.addItem(player, productionItem('regolith', 2))).toBe(2);
  expect(await production.deliverWorksite(id, true), production.message).toBe(true);
  expect(
    inventory.items
      .filter((item) => item.id === 'regolith')
      .reduce((n, item) => n + item.quantity, 0)
  ).toBe(0);
  expect(await production.deliverWorksite(id, true)).toBe(false);
  expect(await service.finishSite(current(production))).toBe('');
  expect(terrain.flatten).toHaveBeenCalledTimes(1);
  expect(buildings.placedBuildings.filter((building) => building.id === id)).toHaveLength(1);
  expect(production.data.worksites?.[id]).toBeUndefined();
  expect(await service.replanSite(id)).toMatch(/changed/);
});

it('retains the increased durable requirement if supply fails rather than discarding prior deliveries', async () => {
  const { service, production } = await setup();
  vi.spyOn(production, 'supplyWorksite').mockImplementation(async () => {
    production.message = 'No reachable fill stock';
    return false;
  });
  expect(await service.replanSite(id)).toBe('No reachable fill stock');
  await production.load();
  expect(current(production).required.regolith).toBe(7);
  expect(current(production).delivered.regolith).toBe(5);
});

it('does not change payment or terrain when ground/support is unavailable or ledger saving fails', async () => {
  const { service, production } = await setup();
  const original = JSON.stringify(production.data.worksites);
  vi.stubGlobal('terrainManager', undefined);
  expect(await service.replanSite(id)).toBe('Return to site');
  expect(JSON.stringify(production.data.worksites)).toBe(original);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ chunkId: '0_0', y: 0 }) });
  vi.spyOn(production, 'transact').mockResolvedValue(false);
  production.message = 'Save failed';
  expect(await service.replanSite(id)).toBe('Save failed');
  expect(JSON.stringify(production.data.worksites)).toBe(original);
  expect(terrain.flatten).not.toHaveBeenCalled();
});

it('exposes a safe callable replan API when no mission placement service is active', async () => {
  expect(await replanSiteEarthworks('site_missing')).toBe(
    'Enter the site mission before replanning earthworks.'
  );
  expect(terrain.flatten).not.toHaveBeenCalled();
});

it('previews the exact extra fill without payment and rejects a changed confirmation quote', async () => {
  const { service, production } = await setup();
  const supply = vi.spyOn(production, 'supplyWorksite').mockResolvedValue(true);
  const before = JSON.stringify(production.data.worksites);
  expect(await service.quoteSiteReplan(id)).toEqual({
    fill: 4,
    maxFill: 4,
    additional: 2,
    issue: '',
  });
  expect(JSON.stringify(production.data.worksites)).toBe(before);
  expect(supply).not.toHaveBeenCalled();
  terrain.fill = 5;
  expect(await service.replanSite(id, 4)).toContain('Requote');
  expect(JSON.stringify(production.data.worksites)).toBe(before);
  expect(supply).not.toHaveBeenCalled();
  terrain.fill = 4;
  expect(await service.replanSite(id, 4)).toBe('');
  expect(current(production).required.regolith).toBe(7);
});
