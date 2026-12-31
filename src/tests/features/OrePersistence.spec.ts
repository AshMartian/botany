import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { PickingInfo, Vector3, type AbstractMesh } from '@babylonjs/core';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useExcavationToolStore } from '@/stores/excavationToolStore';
import { useColonyStore } from '@/stores/colonyStore';
import { newExcavation } from '@/models/terrain/ExcavationState';
import {
  bankOre,
  candidatesNear,
  claimOre,
  discoverOre,
  newOreState,
} from '@/models/terrain/UndergroundOre';
import {
  advanceProduction,
  newProduction,
  productionItem,
  restoreProduction,
  type ProductionSite,
} from '@/models/machines/Production';

const fake = vi.hoisted(() => ({ cut: vi.fn(), prepareCut: vi.fn() }));
vi.mock('@/services/ExcavationService', () => ({ excavationService: () => fake }));
import { VolumetricExcavationHandler } from '@/services/interactionHandlers/VolumetricExcavationHandler';

let player: string,
  serial = 0;
const key = 'terraform-production-v1';
function iron() {
  return candidatesNear({ x: 12, y: 0, z: 12 }, 48, () => 0).find(
    (deposit) => deposit.itemId === 'iron_ore'
  )!;
}
function mixedResult() {
  const deposit = iron(),
    ore = discoverOre(newOreState(), [deposit]);
  bankOre(ore, deposit.id, 4);
  expect(claimOre(ore, deposit.id, 2)).toBe(2);
  return {
    state: { ...newExcavation(), removedVolume: 8 },
    removedVolume: 8,
    regolithVolume: 4,
    removedRegions: { [deposit.id]: 4 },
    regolith: 1,
    ore,
    oreItems: { iron_ore: 2 },
  };
}
function hit(): PickingInfo {
  const value = new PickingInfo();
  value.pickedPoint = Vector3.Zero();
  value.pickedMesh = { metadata: { volumetricTerrain: true } } as AbstractMesh;
  return value;
}
async function saved() {
  const db = await openDB('game-inventory');
  const value = await db.get('player-inventories', key);
  db.close();
  return value;
}
async function reload() {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  expect(await useProductionStore().load()).toBe(true);
}

beforeEach(async () => {
  vi.restoreAllMocks();
  fake.cut.mockReset();
  fake.prepareCut.mockReset().mockResolvedValue(undefined);
  localStorage.clear();
  setActivePinia(createPinia());
  player = `ore-persistence-${++serial}`;
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', key);
  db.close();
  expect(await useProductionStore().load()).toBe(true);
  useExcavationToolStore().ready = true;
  vi.spyOn(Date, 'now').mockReturnValue(10000000);
});
afterEach(() => vi.restoreAllMocks());
async function equipAuger() {
  const inv = useInventoryStore();
  await inv.addItem(player, inv.createItemFromId('auger')!);
  expect(await inv.equipItem(player, inv.getItemById('auger')!.stackId)).toBe(true);
}

describe('ore persistence and atomic mixed-material grants', () => {
  it('commits one regolith plus two iron ore together with a three-second cooldown and five XP', async () => {
    await equipAuger();
    fake.cut.mockImplementation(mixedResult);
    const xpBefore = useColonyStore().data.xp;
    await new VolumetricExcavationHandler().onInteract(hit());
    expect(useInventoryStore().items.map((item) => [item.id, item.quantity])).toEqual([
      ['auger', 1],
      ['regolith', 1],
      ['iron_ore', 2],
    ]);
    const production = useProductionStore();
    expect(production.data.excavation?.manualReadyAt).toBe(10003000);
    expect(production.data.ore!.deposits[iron().id].spent).toBe(2);
    expect(production.data.ore!.delivered.iron_ore).toBe(0);
    expect(useColonyStore().data.xp).toBe(xpBefore + 5);
    const committed = JSON.parse(JSON.stringify(production.data));
    await reload();
    expect(useProductionStore().data).toEqual(committed);
    expect(useInventoryStore().items.map((item) => [item.id, item.quantity])).toEqual([
      ['auger', 1],
      ['regolith', 1],
      ['iron_ore', 2],
    ]);
    expect(useColonyStore().data.xp).toBe(5);
    console.info(
      'ORE_PERSISTENCE',
      JSON.stringify({
        event: 'mixed-grant-reloaded',
        cooldown: committed.excavation.manualReadyAt,
        spent: 2,
        units: 3,
        xp: useColonyStore().data.xp,
      })
    );
  });

  it('aborts all grants and both material ledgers when only the first material fits', async () => {
    const production = useProductionStore();
    await production.transact((draft) => {
      draft.production.ore = discoverOre(newOreState(), [iron()]);
      draft.production.excavation = {
        ...newExcavation(),
        removedVolume: 1.5,
        manualRemainder: 1.5,
      };
      return 'seed';
    });
    const before = JSON.parse(JSON.stringify(production.data));
    useInventoryStore().maxInventorySize = 1;
    const xpBefore = useColonyStore().data.xp;
    await equipAuger();
    fake.cut.mockImplementation(mixedResult);
    await new VolumetricExcavationHandler().onInteract(hit());
    expect(production.message).toMatch(/Inventory full/);
    expect(production.data).toEqual(before);
    expect(useInventoryStore().items.map((i) => i.id)).toEqual(['auger']);
    expect(useColonyStore().data.xp).toBe(xpBefore);
    expect(await saved()).toEqual(before);
    await reload();
    expect(useProductionStore().data).toEqual(before);
    expect(useInventoryStore().items.map((i) => i.id)).toEqual(['auger']);
    console.info(
      'ORE_PERSISTENCE',
      JSON.stringify({
        event: 'full-inventory-retained-both-ledgers',
        spent: 0,
        removedVolume: before.excavation.removedVolume,
        items: 0,
        xp: 0,
      })
    );
  });

  it('retains the old solid, ore reserve and items when a transaction aborts after preparing both grants', async () => {
    const before = await saved(),
      inventory = useInventoryStore();
    const xpBefore = useColonyStore().data.xp;
    const result = await inventory.productionTransaction(player, (draft) => {
      const mixed = mixedResult();
      draft.production.ore = mixed.ore;
      draft.production.excavation = mixed.state;
      for (const [id, amount] of Object.entries({ regolith: 1, iron_ore: 2 }))
        draft.items = planInventoryAddition(
          draft.items,
          productionItem(id, amount),
          inventory.maxInventorySize
        ).items;
      throw new Error('Simulated commit abort');
    });
    expect(result.success).toBe(false);
    expect(result.message).toMatch(/commit abort/);
    expect(await saved()).toEqual(before);
    expect(inventory.items).toEqual([]);
    expect(useColonyStore().data.xp).toBe(xpBefore);
  });

  it('rejects damaged ore without overwriting stocked production and accepts older saves with no ore field', async () => {
    const old = newProduction();
    old.units.C = { stock: { iron_ore: 4 }, batches: 0, progress: 0 };
    expect(restoreProduction(JSON.parse(JSON.stringify(old))).units.C.stock.iron_ore).toBe(4);
    expect(restoreProduction(JSON.parse(JSON.stringify(old))).ore).toBeUndefined();
    const damaged = { ...old, ore: { ...newOreState(), version: 2 } };
    const before = JSON.stringify(damaged);
    expect(() => restoreProduction(damaged)).toThrow(/ore save.*retained/i);
    expect(JSON.stringify(damaged)).toBe(before);
    const items = planInventoryAddition([], productionItem('iron_ore', 4), 81).items;
    const db = await openDB('game-inventory');
    await db.put('player-inventories', damaged, key);
    await db.put('player-inventories', items, player);
    db.close();
    useInventoryStore().items = items;
    expect(await useProductionStore().load()).toBe(false);
    expect(await saved()).toEqual(damaged);
    expect(useInventoryStore().items).toEqual(items);
    console.info(
      'ORE_PERSISTENCE',
      JSON.stringify({
        event: 'damaged-save-retained',
        stocked: damaged.units.C.stock.iron_ore,
        inventory: 4,
      })
    );
  });

  it('retains an actual Terr-D to Storage ore receipt after production and inventory stores reload', async () => {
    const sites: ProductionSite[] = [
      {
        id: 'C',
        blueprintId: 'excavator_01',
        position: { x: 0, y: 0, z: 0 },
        globalPosition: { x: 0, y: 0, z: 0 },
      },
      {
        id: 'D',
        blueprintId: 'hauler_01',
        position: { x: 6, y: 0, z: 6 },
        globalPosition: { x: 6, y: 0, z: 6 },
      },
      {
        id: 'storage',
        blueprintId: 'storage_depot_01',
        position: { x: 20, y: 0, z: 0 },
        globalPosition: { x: 20, y: 0, z: 0 },
      },
    ];
    let sawLoadedBeforeDelivery = false;
    expect(
      await useProductionStore().transact((draft) => {
        const deposit = iron();
        draft.production.ore = discoverOre(newOreState(), [deposit]);
        bankOre(draft.production.ore, deposit.id, 8);
        expect(claimOre(draft.production.ore, deposit.id, 4)).toBe(4);
        draft.production.units.C = { stock: { iron_ore: 4 }, batches: 0, progress: 0 };
        draft.production.units.D = {
          stock: {},
          batches: 0,
          progress: 0,
          sourceId: 'C',
          destinationId: 'storage',
          itemId: 'iron_ore',
        };
        for (let t = 0; t < 250 && draft.production.ore.delivered.iron_ore < 4; t++) {
          advanceProduction(
            draft.production,
            sites,
            (site) => (site.id === 'D' ? 1 : 0),
            {},
            { engineOrigin: { x: 0, z: 0 }, ground: { sample: () => 0, obstacles: [] } }
          );
          if (draft.production.units.D.cargo) {
            sawLoadedBeforeDelivery = true;
            expect(draft.production.ore.delivered.iron_ore).toBe(0);
          }
        }
        expect(draft.production.units.storage.stock.iron_ore).toBe(4);
        return 'physical ore receipt';
      })
    ).toBe(true);
    expect(sawLoadedBeforeDelivery).toBe(true);
    expect(useProductionStore().data.ore!.delivered.iron_ore).toBe(4);
    const odometer = useProductionStore().data.units.D.motion!.odometer;
    await reload();
    expect(useProductionStore().data.ore!.delivered.iron_ore).toBe(4);
    expect(useProductionStore().data.units.storage.stock.iron_ore).toBe(4);
    expect(useProductionStore().data.units.D.motion!.odometer).toBe(odometer);
    expect(useProductionStore().data.hauled).toBe(4);
    console.info(
      'ORE_PERSISTENCE',
      JSON.stringify({ event: 'physical-receipt-reloaded', delivered: 4, stored: 4, odometer })
    );
  });
});
