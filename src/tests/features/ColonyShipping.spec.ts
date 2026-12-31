import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useBuildingStore } from '@/stores/buildingStore';
import {
  advanceProduction,
  newProduction,
  unitFor,
  restoreProduction,
} from '@/models/machines/Production';
import { newTrade } from '@/models/machines/Trade';
import { localStorageSites } from '@/models/machines/MaterialAccess';
const site = (id: string, x: number) => ({
  id,
  blueprintId: id.startsWith('pad') ? 'landing_pad_01' : 'storage_depot_01',
  position: { x, y: 0, z: 4608 },
  globalPosition: { x, y: 0, z: 4608 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'local_player',
});
const sites = [site('padA', 0), site('west', -10), site('padB', 32000), site('east', 32010)];
const cargo = { padId: 'padB', item: 'iron', quantity: 4 };
function setup() {
  const state = newProduction();
  state.trades = { padA: newTrade('shipment', 'west', 'east', true, cargo) };
  unitFor(state, 'west').stock.iron = 7;
  unitFor(state, 'east').stock.regolith = 239;
  const step = (blocked = '') =>
    advanceProduction(state, sites, (s) => (s.id === blocked ? 0 : 1), {}, undefined, 3);
  return { state, step };
}
it('debits only from a nearby source, waits for power and unloading, keeps cargo once through reload and repeat', () => {
  const { state, step } = setup();
  expect(localStorageSites(sites, sites[0].position, { x: 0, z: 0 }, {}).map((s) => s.id)).toEqual([
    'west',
  ]);
  step('padB');
  expect(state.units.west.stock.iron).toBe(7);
  step();
  expect(state.units.west.stock.iron).toBe(3);
  Object.assign(state, restoreProduction(JSON.parse(JSON.stringify(state))));
  step('padA');
  expect(state.trades?.padA.elapsed).toBe(0);
  for (let i = 0; i < 8; i++) step();
  expect(state.trades?.padA.escrow).toEqual({ kind: 'import', stock: { iron: 4 } });
  expect(state.units.east.stock.iron).toBeUndefined();
  Object.assign(state, restoreProduction(JSON.parse(JSON.stringify(state))));
  state.units.east.stock.regolith = 236;
  for (let i = 0; i < 12; i++) step();
  expect(state.units.east.stock.iron).toBe(4);
  expect(state.trades?.padA.completed).toBe(1);
  expect(state.trades?.padA.escrow).toBeUndefined();
});
it('rejects forged shipment amounts, goods and held cargo', () => {
  const { state, step } = setup();
  step();
  for (const change of [
    { quantity: 5 },
    { quantity: 0 },
    { quantity: 25 },
    { quantity: 2.2 },
    { item: 'unlisted' },
  ]) {
    const copy = JSON.parse(JSON.stringify(state));
    Object.assign(copy.trades.padA.shipment, change);
    expect(() => restoreProduction(copy)).toThrow(/manifest/);
  }
});
it('schedules from two separate depots, rejects shortcuts and returns an interrupted load to the source only once', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('interbase');
  const inv = useInventoryStore(),
    p = useProductionStore();
  await inv.initializeInventory('interbase');
  useBuildingStore().placedBuildings = sites;
  await p.load();
  await p.transact(({ production }) => {
    unitFor(production, 'west').stock.iron = 7;
    return '';
  });
  expect(
    await p.configureTrade('padA', 'shipment', 'west', 'east', false, { ...cargo, padId: 'padA' })
  ).toBe(false);
  expect(await p.configureTrade('padA', 'shipment', 'east', 'west', false, cargo)).toBe(false);
  expect(await p.configureTrade('padA', 'iron', 'west', 'east', false)).toBe(false);
  expect(await p.configureTrade('padA', 'shipment', 'west', 'east', false, cargo), p.message).toBe(
    true
  );
  await p.transact(({ production }) => {
    advanceProduction(production, sites, () => 1, {});
    return '';
  });
  expect(p.data.units.west.stock.iron).toBe(3);
  expect(p.canDismantle('padB')).toBe(false);
  expect(await p.configureTrade('padA', 'iron', 'west', 'west', false)).toBe(false);
  expect(await p.recoverTrade('padA'), p.message).toBe(true);
  expect(await p.recoverTrade('padA')).toBe(false);
  expect(p.data.units.west.stock.iron).toBe(7);
  expect(inv.items).toHaveLength(0);
});
