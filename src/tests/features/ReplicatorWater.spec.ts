import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { it, expect, vi } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { port, quoteLine, type SiteLine } from '@/models/building/SitePlan';
import { routeWater } from '@/models/machines/Irrigation';
import { automationFlow } from '@/models/machines/AutomationFlow';
import { waterSpans } from '@/models/machines/WaterSpans';
import {
  newProduction,
  requestBatchWater,
  receiveBatchWater,
  type ProductionUnit,
} from '@/models/machines/Production';
import { useColonyStore } from '@/stores/colonyStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';

const site = (id: string, blueprintId: string, x: number) => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'plumber',
});
const tank = site('tank', 'water_tank_01', 0),
  rep = site('rep', 'replicator_01', 10);
const pipe: SiteLine = {
  id: 'inlet',
  kind: 'pipe',
  from: 'tank',
  to: 'rep',
  item: 'water',
  paused: false,
  bends: [],
  reserve: 0,
  fast: false,
  sections: 2,
  progress: 0,
};
const processor = (): ProductionUnit => ({
  recipeId: 'mix_concrete',
  batches: 1,
  stock: { regolith: 3 },
  progress: 0,
});
it('separates dedicated water from gas, avoids auto hoses and honors closed valves', () => {
  expect(port('pipe', rep.blueprintId, false)).toBe(true);
  expect(port('pipe', rep.blueprintId, true)).toBe(false);
  expect(quoteLine(pipe, [tank, rep], []).issue).toBeFalsy();
  const other = site('other', 'water_tank_01', 17);
  expect(quoteLine({ ...pipe, from: 'other' }, [tank, rep, other], [pipe]).issue).toMatch(
    /existing inlet/
  );
  const feed = (lines: SiteLine[]) =>
    routeWater(
      [tank, rep],
      {},
      0,
      {},
      { tank: 1 },
      1,
      true,
      {},
      undefined,
      {},
      2,
      lines,
      undefined,
      new Map([['rep', 1]])
    );
  for (const lines of [
    [],
    [{ ...pipe, paused: true }],
    [{ ...pipe, split: { weight: 0, priority: 1 } }],
  ]) {
    expect(feed(lines).get('tank')?.storedDelta).toBe(0);
  }
  const routes = feed([pipe, { ...pipe, id: 'gas', item: 'oxygen', from: 'gas' }]);
  expect(waterSpans(routes)('tank', 'rep')).toBeCloseTo(6);
  expect(routes.get('tank')?.status).toBe('Discharging');
  expect(routes.get('tank')?.storedDelta).toBeCloseTo(-0.1);
  const data = newProduction();
  data.units.rep = processor();
  data.lines = [pipe];
  const flow = automationFlow({
    sites: [tank, rep],
    data,
    circuits: routes,
    stored: { tank: 1 },
    disabled: {},
    efficiency: 0,
    level: 1,
  });
  expect(flow.machines.get('tank')).toMatchObject({ label: '6 L/min', state: 'running' });
  expect(flow.machines.get('rep')).toMatchObject({ label: 'Incoming Water', follow: 'inlet' });
  expect(flow.lines.get('inlet')).toMatchObject({ label: '6 L/min', state: 'running' });
});
it('never tops up a full, paused or already supplied order, even if the recipe changes mid-fill', () => {
  const states: Partial<ProductionUnit>[] = [
    { queueSlot: -1 },
    { batches: 0 },
    { stock: { iron: 64 } },
    { stock: { water: 1 } },
    { recipeId: 'refine_iron_ore' },
  ];
  for (const patch of states) expect(requestBatchWater({ ...processor(), ...patch }, 1)).toBe(0);
  const unit = processor();
  expect(requestBatchWater(unit, 1, 0.99)).toBeCloseTo(0.01);
  receiveBatchWater(unit, 1, 0.99);
  expect(unit.stock.water).toBeUndefined();
  receiveBatchWater(unit, 1, 1);
  unit.stock.water--;
  receiveBatchWater(unit, 1, 1);
  expect(unit.stock.water).toBe(0);
});
async function reload() {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('plumber');
  await useInventoryStore().initializeInventory('plumber');
  useBuildingStore().placedBuildings = [tank, rep];
  const p = useProductionStore();
  await p.load();
  const c = useColonyStore();
  return {
    c,
    p,
    step() {
      c.tick([tank, rep], useMachineStore().irrigation, 1, 1);
    },
  };
}
it('retains fractional delivery on reload and cannot credit a failed save or replay a whole litre', async () => {
  localStorage.clear();
  const start = await reload();
  start.c.data.stored.tank = 2;
  expect(
    await start.p.transact(({ production }) => {
      production.units.rep = processor();
      production.lines = [pipe];
      return '';
    })
  ).toBe(true);
  for (let i = 0; i < 5; i++) start.step();
  const resumed = await reload();
  expect(resumed.c.data.pipedWater.rep).toBeCloseTo(0.5);
  for (let i = 0; i < 4; i++) resumed.step();
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('full');
  });
  try {
    resumed.step();
  } finally {
    write.mockRestore();
  }
  await resumed.p.tick();
  expect(resumed.p.data.units.rep.stock.water).toBeUndefined();
  resumed.step();
  await resumed.p.tick();
  expect(resumed.p.data.units.rep.stock.water).toBe(1);
  const last = await reload();
  last.step();
  await last.p.tick();
  expect(last.c.data.stored.tank).toBeCloseTo(1);
  expect(last.p.data.units.rep.stock.water).toBe(1);
  expect(useInventoryStore().items.some((i) => i.id === 'water')).toBe(false);
});
