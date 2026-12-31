import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Vector3 } from '@babylonjs/core';
import { newProduction, unitFor } from '@/models/machines/Production';
import { registerPoint } from '@/models/terrain/GeologyRegistration';
import { mineLiftCost } from '@/models/terrain/MinePath';
import { mineLiftSurvey } from '@/services/MineNavigation';
import WorldManager from '@/models/terrain/WorldManager';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useMineStore } from '@/stores/mineStore';
const base = { x: 606, y: 0, z: 606 };
beforeEach(async () => {
  vi.restoreAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  WorldManager.setGlobalPlayerPosition(new Vector3(606, 0, 606), 'raster');
  usePlayerStore().setPlayerId('mine-equipment');
  const pack = useInventoryStore();
  await pack.initializeInventory('mine-equipment');
  const buildings = useBuildingStore();
  await buildings.initializeBuildingStore();
  buildings.placedBuildings = ['mine', 'storage'].map((id, i) => {
    const p = { ...base, x: base.x - i * 10 },
      e = WorldManager.toEngine(new Vector3(p.x, p.y, p.z));
    return {
      id,
      blueprintId: i ? 'storage_depot_01' : 'excavator_01',
      placedByPlayerId: 'mine-equipment',
      position: { x: e.x, y: e.y, z: e.z },
      globalPosition: p,
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    };
  });
  const p = useProductionStore();
  expect(await p.load()).toBe(true);
  expect(
    await p.transact((draft) => {
      Object.assign(draft.production, newProduction());
      draft.items = [];
      unitFor(draft.production, 'storage').stock = { iron: 100, wire: 100 };
      const u = unitFor(draft.production, 'mine');
      u.mine = { enabled: false, frontier: 0 };
      u.quarryPlan = {
        version: 1,
        id: 'funded-mine',
        frame: 'raster',
        base: { ...base },
        surfaceY: 0,
        yaw: 0,
        stageDepth: 6,
        registration: registerPoint('mine', base, 'raster', 0),
        opening: [
          { x: 599, z: 609 },
          { x: 613, z: 609 },
          { x: 613, z: 642 },
          { x: 599, z: 642 },
        ],
        mine: { version: 1, pattern: 'spiral', depth: 60 },
      };
      return '';
    })
  ).toBe(true);
  vi.spyOn(useMaterialStore(), 'center').mockReturnValue(base);
  window.terrainManager = {
    sampleHeightAtEngine: () => ({ y: 0 }),
  } as unknown as typeof window.terrainManager;
});
it('pays the full reserved budget once from real storage, survives reload, and refunds only unused sections once', async () => {
  const prod = useProductionStore(),
    mines = useMineStore(),
    quote = mineLiftCost(60);
  expect(await mines.installLift('mine'), mines.message).toBe(true);
  expect(prod.data.units.storage.stock).toEqual({
    iron: 100 - quote.cost.Iron,
    wire: 100 - quote.cost.Wire,
  });
  expect(await mines.installLift('mine')).toBe(false);
  expect(prod.data.units.mine.mine!.lift!.sections).toBe(15);
  await prod.load();
  expect(prod.data.units.mine.mine!.lift!.sections).toBe(15);
  await prod.transact(({ production }) => {
    const l = production.units.mine.mine!.lift!;
    l.sections--;
    l.built++;
    return '';
  });
  expect(await mines.removeLift('mine'), mines.message).toBe(true);
  const pack = useInventoryStore();
  expect(pack.items.filter((i) => i.id === 'iron').reduce((n, i) => n + i.quantity, 0)).toBe(28);
  expect(pack.items.filter((i) => i.id === 'wire').reduce((n, i) => n + i.quantity, 0)).toBe(14);
  expect(await mines.removeLift('mine')).toBe(false);
  expect(pack.items.filter((i) => i.id === 'iron').reduce((n, i) => n + i.quantity, 0)).toBe(28);
});
it('rolls back both the source payment and lift reservation when the durable command fails after planning', async () => {
  const prod = useProductionStore(),
    pack = useInventoryStore(),
    mines = useMineStore();
  const original = pack.productionTransaction.bind(pack);
  const fault = vi
    .spyOn(pack, 'productionTransaction')
    .mockImplementation((player, operation, room) =>
      original(
        player,
        (draft) => {
          operation(draft);
          throw Error('Injected save failure');
        },
        room
      )
    );
  expect(await mines.installLift('mine')).toBe(false);
  expect(mines.message).toContain('save failure');
  expect(prod.data.units.storage.stock).toEqual({ iron: 100, wire: 100 });
  expect(prod.data.units.mine.mine!.lift).toBeUndefined();
  fault.mockRestore();
  await prod.load();
  expect(prod.data.units.storage.stock).toEqual({ iron: 100, wire: 100 });
  expect(await mines.installLift('mine'), mines.message).toBe(true);
});
it('refuses an unsurveyed or sloping feeder before payment, then succeeds after correction', async () => {
  const prod = useProductionStore(),
    mines = useMineStore();
  window.terrainManager!.sampleHeightAtEngine = () => null;
  expect(await mines.installLift('mine')).toBe(false);
  expect(mines.message).toContain('Load');
  window.terrainManager!.sampleHeightAtEngine = () => ({ y: 2, chunkId: '0:0' });
  expect(await mines.installLift('mine')).toBe(false);
  expect(mines.message).toContain('Level');
  expect(prod.data.units.storage.stock.iron).toBe(100);
  window.terrainManager!.sampleHeightAtEngine = () => ({ y: 0, chunkId: '0:0' });
  expect(await mines.installLift('mine'), mines.message).toBe(true);
});
it('same-choice resume performs no durable write and an active delivery blocks lift removal', async () => {
  const prod = useProductionStore(),
    mines = useMineStore();
  const write = vi.spyOn(prod, 'transact');
  expect(await mines.setRunning('mine', false)).toBe(true);
  expect(write).not.toHaveBeenCalled();
  write.mockRestore();
  await mines.installLift('mine');
  await prod.transact(({ production }) => {
    production.units.mine.mine!.lift!.parcels = [{ item: 'regolith', amount: 1, remaining: 1 }];
    return '';
  });
  expect(await mines.removeLift('mine')).toBe(false);
  expect(mines.message).toContain('empty the lift');
  expect(prod.data.units.mine.mine!.lift!.parcels).toHaveLength(1);
});
it('extends the same mine and lift by paying only additional sections, then retires without rewinding stock or terrain', async () => {
  const prod = useProductionStore(),
    mines = useMineStore();
  await mines.installLift('mine');
  const id = prod.data.units.mine.quarryPlan!.id;
  expect(await mines.extend('mine', 80), mines.message).toBe(true);
  expect(prod.data.units.mine.quarryPlan!.id).toBe(id);
  expect(prod.data.units.mine.mine!.lift!.sections).toBe(20);
  expect(prod.data.units.storage.stock).toEqual({ iron: 52, wire: 76 });
  expect(await mines.extend('mine', 80)).toBe(false);
  expect(prod.data.units.storage.stock).toEqual({ iron: 52, wire: 76 });
  expect(await mines.retire('mine')).toBe(false);
  expect(await mines.removeLift('mine')).toBe(true);
  mines.previewId='mine';
  expect(await mines.retire('mine')).toBe(true);
  expect(mines.previewId).toBe('');
  expect(mineLiftSurvey(prod.data.units.mine.quarryPlan!).issue).toContain('spiral mine');
  expect(prod.data.units.mine.mine).toBeUndefined();
  expect(prod.data.units.mine.quarryPlan!.mine).toBeUndefined();
  expect(prod.data.units.storage.stock).toEqual({ iron: 52, wire: 76 });
});
