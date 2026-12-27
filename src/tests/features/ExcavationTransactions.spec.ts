import 'fake-indexeddb/auto';
import { beforeAll, beforeEach, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { initVolumeKernel } from '@/models/terrain/VolumeKernel';
import { applyExcavation } from '@/models/terrain/ExcavationOperations';
import { newExcavation, type SavedVolumePatch } from '@/models/terrain/ExcavationState';
import { productionItem } from '@/models/machines/Production';

let player: string;
const patch: SavedVolumePatch = {
  key: '0:0:0:0',
  chunkX: 0,
  chunkZ: 0,
  gridX: 0,
  gridZ: 0,
  resolution: 9,
  origin: { x: 0, y: -32, z: 0 },
  width: 8,
  depth: 8,
  nx: 9,
  nz: 9,
  heights: Array(81).fill(0),
  cuts: [],
};
const brush = { id: 'entrance', center: { x: 4, y: 0, z: 4 }, radius: 1.5 };
beforeAll(async () => {
  await initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')));
});
beforeEach(async () => {
  setActivePinia(createPinia());
  player = `excavation-${Math.random()}`;
  await useInventoryStore().initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
});
it('persists geometry, fractional volume and accepted output together; replay after reload yields zero', async () => {
  const inventory = useInventoryStore();
  const result = await inventory.productionTransaction(player, (draft) => {
    const cut = applyExcavation(
      draft.production.excavation ?? newExcavation(),
      [patch],
      brush,
      true
    );
    const plan = planInventoryAddition(
      draft.items,
      productionItem('regolith', cut.regolith),
      inventory.maxInventorySize
    );
    expect(plan.added).toBe(cut.regolith);
    draft.items = plan.items;
    draft.production.excavation = cut.state;
    return 'cut';
  });
  expect(result.success).toBe(true);
  expect(result.production?.excavation?.removedVolume).toBeGreaterThan(6);
  const expected = JSON.parse(JSON.stringify(result.production?.excavation));
  const stock = inventory.items.reduce((n, i) => n + i.quantity, 0);
  setActivePinia(createPinia());
  const restored = useInventoryStore();
  await restored.initializeInventory(player);
  const replay = await restored.productionTransaction(player, (draft) => {
    expect(draft.production.excavation).toEqual(expected);
    const cut = applyExcavation(draft.production.excavation!, [patch], brush, true);
    expect(cut.regolith).toBe(0);
    expect(cut.removedVolume).toBe(0);
    draft.production.excavation = cut.state;
    return 'reload';
  });
  expect(replay.success).toBe(true);
  expect(restored.items.reduce((n, i) => n + i.quantity, 0)).toBe(stock);
});
it('an abort after a valid geometry preview preserves both the old solid and item ledger', async () => {
  const inventory = useInventoryStore();
  const failure = await inventory.productionTransaction(player, (draft) => {
    const cut = applyExcavation(newExcavation(), [patch], brush, true);
    draft.production.excavation = cut.state;
    draft.items = planInventoryAddition(
      draft.items,
      productionItem('regolith', cut.regolith),
      inventory.maxInventorySize
    ).items;
    throw Error('Capacity changed before commit');
  });
  expect(failure.success).toBe(false);
  expect(inventory.items).toEqual([]);
  const reload = await inventory.productionTransaction(player, () => 'read');
  expect(reload.production?.excavation).toBeUndefined();
  expect(inventory.items).toEqual([]);
});
