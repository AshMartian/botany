import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useUtilityStore } from '@/stores/utilityStore';
import { automationFlow } from '@/models/machines/AutomationFlow';
import { unitFor, type ProductionUnit } from '@/models/machines/Production';
import type { SiteLine } from '@/models/building/SitePlan';

const player = 'water-test';
const tank = {
  id: 'tank',
  blueprintId: 'water_tank_01',
  position: { x: 6, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: player,
};
const sites = [
  tank,
  { ...tank, id: 'plant', blueprintId: 'refinery_01', position: { x: 0, y: 0, z: 0 } },
];
function pipe(): SiteLine {
  return {
    id: 'feed',
    kind: 'pipe',
    from: 'tank',
    to: 'plant',
    item: 'water',
    bends: [],
    reserve: 0,
    paused: false,
    fast: false,
    sections: 1,
    progress: 0,
  };
}
async function load() {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  useBuildingStore().placedBuildings = sites;
  expect(await useProductionStore().load()).toBe(true);
}
beforeEach(async () => {
  localStorage.clear();
  await load();
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], player);
  db.close();
  useInventoryStore().items = [];
  await useProductionStore().load();
  useColonyStore().savePatch({ stored: { tank: 2.5 } });
});
async function seed(edit?: (unit: ProductionUnit, line: SiteLine) => void) {
  const p = useProductionStore();
  const result = await p.transact(({ production }) => {
    const unit = unitFor(production, 'plant');
    unit.stock.regolith = 30;
    production.lines = [pipe()];
    edit?.(unit, production.lines[0]);
    return '';
  });
  expect(result, p.message).toBe(true);
}
function lineSignal() {
  return automationFlow({
    sites,
    data: useProductionStore().data,
    level: 1,
    efficiency: 1,
    stored: useColonyStore().data.stored,
    disabled: {},
    circuits: new Map(),
  }).lines.get('feed');
}
it('draws one litre per powered wet batch, exposes flow and respects the remaining reserve', async () => {
  await seed((u, l) => {
    u.refinery = { goal: 'silicon', auto: true, allowRegolith: true };
    l.reserve = 1;
  });
  const p = useProductionStore();
  await p.tick();
  expect(lineSignal()).toMatchObject({ state: 'running', label: 'Fed 1 L', speed: 0.32 });
  expect(p.data.units.plant).toMatchObject({
    recipeId: 'refine_silicon',
    stock: { water: 1 },
    progress: 1,
  });
  expect(useColonyStore().data.stored.tank).toBe(1.5);
  for (let i = 1; i <= 20; i++) await p.tick();
  expect(p.data.units.plant.stock).toMatchObject({ water: 0, regolith: 15, silicon: 1 });
  expect(useColonyStore().data.stored.tank).toBe(1.5);
  expect(lineSignal()).toMatchObject({ state: 'blocked', label: 'Need 1 L', follow: 'tank' });
});
it.each<[string, (u: ProductionUnit, l: SiteLine) => void]>([
  ['dry ore', (u: ProductionUnit) => (u.stock.iron_ore = 2)],
  ['insufficient aggregate', (u: ProductionUnit) => (u.stock.regolith = 14)],
  [
    'dry only',
    (u: ProductionUnit) => (u.refinery = { goal: 'iron', auto: true, allowRegolith: false }),
  ],
  [
    'idle',
    (u: ProductionUnit) => (u.refinery = { goal: 'iron', auto: false, allowRegolith: true }),
  ],
  ['full', (u: ProductionUnit) => (u.stock.regolith = 64)],
  ['pipe paused', (_u: ProductionUnit, l: SiteLine) => (l.paused = true)],
  ['closed', (_u: ProductionUnit, l: SiteLine) => (l.split = { weight: 0, priority: 1 })],
  ['tank paused', () => (useColonyStore().data.disabled.tank = true)],
  ['plant paused', () => (useColonyStore().data.disabled.plant = true)],
])('leaves stored water alone when %s', async (_, edit) => {
  await seed(edit);
  await useProductionStore().tick();
  expect(useProductionStore().data.units.plant.stock.water).toBeUndefined();
  expect(useColonyStore().data.stored.tank).toBe(2.5);
});
it('never credits unsaved water and recovers a failed acknowledgement once after reload', async () => {
  await seed();
  const c = useColonyStore(),
    p = useProductionStore();
  const save = vi.spyOn(c, 'savePatch').mockReturnValueOnce(false);
  await p.tick();
  expect(p.data.units.plant.stock.water).toBeUndefined();
  expect(c.data.stored.tank).toBe(2.5);
  save.mockRestore();
  const original = c.savePatch;
  const ack = vi
    .spyOn(c, 'savePatch')
    .mockImplementation((fields) => (fields.refineryDraws === null ? false : original(fields)));
  await p.tick();
  ack.mockRestore();
  expect(c.data.refineryDraws?.id).toEqual(p.data.refineryReceipt);
  await load();
  await useProductionStore().tick();
  expect(useProductionStore().data.units.plant.stock.water).toBe(1);
  expect(useColonyStore().data.stored.tank).toBe(1.5);
  expect(useColonyStore().data.refineryDraws).toBeNull();
});
it('recovers an interrupted unpaid draw to the source even after dismantling the refinery', async () => {
  await seed();
  const c = useColonyStore();
  const original = c.savePatch;
  const fail = vi.spyOn(c, 'savePatch').mockImplementationOnce((fields) => {
    original(fields);
    throw Error('Transaction aborted before production write');
  });
  await useProductionStore().tick();
  fail.mockRestore();
  expect(c.data.stored.tank).toBe(1.5);
  expect(c.data.refineryDraws?.tanks).toEqual(['tank']);
  await load();
  useBuildingStore().placedBuildings = [tank];
  await useProductionStore().tick();
  expect(useColonyStore().data.stored.tank).toBe(2.5);
  expect(useColonyStore().data.refineryDraws).toBeNull();
  expect(useProductionStore().data.units.plant.stock.water).toBeUndefined();
});
it('recovers to the existing bottle outbox if the tank no longer exists', async () => {
  useColonyStore().savePatch({ refineryDraws: { id: 'recovered', tanks: ['lost'] } });
  await useProductionStore().tick();
  await useUtilityStore().reconcile();
  await useUtilityStore().reconcile();
  expect(useInventoryStore().items.find((i) => i.id === 'water')?.quantity).toBe(1);
  expect(useColonyStore().data.refineryDraws).toBeNull();
});
