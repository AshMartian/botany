import { useColonyStore } from '@/stores/colonyStore';
import { checkpoint } from '@/services/MissionCheckpoint';
import { hydrateRecords } from '@/services/GameRecords';
import { seedSites, freshStorage, failRecord } from '@/tests/persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { useRecoveryStore } from '@/stores/recoveryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';
import { salvageQuote } from '@/models/machines/Recovery';
freshStorage();
const source = {
  id: 'salvage',
  blueprintId: 'hauler_01',
  anchorVersion: 2 as const,
  position: { x: 0, y: 0, z: 0 },
  globalPosition: { x: 100, y: 0, z: 200 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'recovery',
  paidMaterials: { Iron: 4, Wire: 2, 'Power Core': 1 },
};
beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  WorldManager.setGlobalPlayerPosition(new Vector3(100, 0, 200));
  usePlayerStore().setPlayerId('recovery');
  const inv = useInventoryStore();
  await inv.initializeInventory('recovery');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], 'recovery');
  db.close();
  inv.items = [];
  useBuildingStore().placedBuildings = [source];
  await seedSites([source]);
  await useProductionStore().load();
});
it('reclaims a bounded fraction once without returning a charged Power Core', async () => {
  expect(salvageQuote(source.paidMaterials, (n) => n)).toEqual({ Iron: 2, Wire: 1 });
  const r = useRecoveryStore();
  expect(await r.dismantle(source.id)).toBe(true);
  expect(useBuildingStore().placedBuildings).toEqual([]);
  expect(await r.collect('building:salvage')).toBe(true);
  expect(await r.collect('building:salvage')).toBe(false);
  expect(useInventoryStore().items.map((i) => [i.id, i.quantity])).toEqual([
    ['iron', 2],
    ['wire', 1],
  ]);
});
it('keeps the structure and reservation after a failed delete, then resumes without a second cache', async () => {
  const b = useBuildingStore(),
    remove = vi.spyOn(b, 'removeBuilding').mockResolvedValue(false),
    r = useRecoveryStore();
  try {
    expect(await r.dismantle(source.id)).toBe(false);
    expect(b.placedBuildings).toHaveLength(1);
    expect(useProductionStore().data.recovery?.['building:salvage'].phase).toBe('reserved');
  } finally {
    remove.mockRestore();
  }
  expect(await r.dismantle(source.id)).toBe(true);
  expect(Object.keys(useProductionStore().data.recovery!)).toHaveLength(1);
});
it('recovers a committed delete after reload and holds a full-inventory cache intact', async () => {
  const r = useRecoveryStore(),
    finish = vi.spyOn(r, 'finish').mockResolvedValue(false);
  try {
    expect(await r.dismantle(source.id)).toBe(false);
  } finally {
    finish.mockRestore();
  }
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('recovery');
  await useInventoryStore().initializeInventory('recovery');
  await useBuildingStore().initializeBuildingStore();
  await useProductionStore().load();
  await useRecoveryStore().reconcile();
  expect(useBuildingStore().placedBuildings.some((s) => s.id === source.id)).toBe(false);
  useInventoryStore().maxInventorySize = 0;
  expect(await useRecoveryStore().collect('building:salvage')).toBe(false);
  expect(useProductionStore().data.recovery?.['building:salvage'].stock).toEqual({
    iron: 2,
    wire: 1,
  });
});

it('retains the entire reservation and live disabled state when dismantling cleanup aborts', async () => {
  const c = useColonyStore(),
    key = 'building:' + source.id;
  await c.edit((d) => {
    d.disabled[source.id] = true;
    d.names[source.id] = 'Original';
  });
  const quota = failRecord();
  expect(await useRecoveryStore().dismantle(source.id)).toBe(false);
  expect(c.data.disabled[source.id]).toBe(true);
  expect(useProductionStore().data.recovery?.[key].phase).toBe('reserved');
  quota.mockRestore();
  await hydrateRecords();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('recovery');
  await useInventoryStore().initializeInventory('recovery');
  await useBuildingStore().initializeBuildingStore();
  await useProductionStore().load();
  expect(useColonyStore().data.disabled[source.id]).toBe(true);
  expect(useColonyStore().data.names[source.id]).toBe('Original');
  await useRecoveryStore().reconcile();
  expect(useProductionStore().data.recovery?.[key].phase).toBe('ready');
  expect(useColonyStore().data.disabled[source.id]).toBeUndefined();
  expect(useColonyStore().data.names[source.id]).toBeUndefined();
});

it('declines a stale empty-buffer preview without poisoning solo checkpoints', async () => {
  const recovery = useRecoveryStore();
  const p = useProductionStore();
  const empty = p.data;
  expect(
    await p.transact(({ production }) => {
      production.units.salvage = { stock: { iron: 1 }, batches: 0, progress: 0 };
      return '';
    })
  ).toBe(true);
  p.data = empty;
  expect(recovery.blocked(source.id, 'salvage')).toBe('');
  expect(await recovery.dismantle(source.id)).toBe(false);
  expect(recovery.message).toContain('Empty the stock');
  expect(useBuildingStore().placedBuildings).toHaveLength(1);
  expect(await p.load()).toBe(true);
  expect(p.data.units.salvage.stock.iron).toBe(1);
  expect(p.data.recovery?.['building:salvage']).toBeUndefined();
  await checkpoint(() => undefined);
});
