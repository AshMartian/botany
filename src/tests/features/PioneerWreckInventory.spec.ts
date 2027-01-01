import 'fake-indexeddb/auto';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { createCraftedItem } from '@/models/building/CraftingRecipe';
import { newShip } from '@/models/starship/ShipState';
import { WRECKS_STORAGE_KEY, planWreckRecovery } from '@/models/starship/WreckInventory';
import { useInventoryStore } from '@/stores/inventoryStore';
import { gameSaves, setGameSaveClient, inventorySchema } from '@/services/GameSaves';
import { hydrateRecords } from '@/services/GameRecords';
import { failRecord, freshStorage } from '../persistence/gameStorage';
import { createTestGameClient } from '../persistence/testTransport';
import { fromPatch, toPatch } from '@/services/saves/roomRecords';
import { gameValidators } from '@/services/saves/gameValidators';

freshStorage();
const player = 'wreck-test-player';
const impact = { id: 'crash-1', anchor: { x: 3744, y: 12, z: 3744 }, speed: 14 };
async function setup() {
  setGameSaveClient(createTestGameClient());
  await hydrateRecords();
  setActivePinia(createPinia());
  const inventory = useInventoryStore();
  await inventory.initializeInventory(player);
  return inventory;
}
beforeEach(() => {
  localStorage.clear();
  setGameSaveClient(createTestGameClient());
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('Pioneer wreck inventory transaction', () => {
  it('saves the complete pack at the wreck, retries without duplication and recovers it after reload', async () => {
    let inventory = await setup();
    await inventory.addItem(player, createCraftedItem('methane', 2));
    const original = JSON.parse(JSON.stringify(inventory.$state.items));
    const crash = await inventory.crashToWreck(player, impact, newShip().revision, (ship) => {
      ship.fuel = 0.3;
    });
    expect(crash.success).toBe(true);
    expect(inventory.items).toEqual([]);
    expect(crash.wrecks?.wrecks[0].items).toEqual(original);
    const duplicate = await inventory.crashToWreck(player, impact, 'stale', () => {
      throw Error('must not rerun');
    });
    expect(duplicate.success).toBe(true);
    inventory = await setup();
    expect(inventory.items).toEqual([]);
    expect((await inventory.loadWrecks(player)).wrecks[0].items).toEqual(original);
    const recovered = await inventory.recoverWreck(player, impact.id);
    expect(recovered.recovered).toBe(1);
    expect(inventory.items).toEqual(original);
    expect((await inventory.recoverWreck(player, impact.id)).recovered).toBe(0);
    inventory = await setup();
    expect(inventory.items).toEqual(original);
    expect((await inventory.loadWrecks(player)).wrecks[0].items).toEqual([]);
  });

  it('keeps a walking player’s entire pack after a remote crash, retry and reload', async () => {
    let inventory = await setup();
    await inventory.addItem(player, createCraftedItem('methane', 2));
    const original = JSON.parse(JSON.stringify(inventory.items));
    const result = await inventory.crashToWreck(player, impact, newShip().revision, () => {}, false);
    expect(result.success).toBe(true);
    expect(result.wrecks?.wrecks[0].items).toEqual([]);
    expect(inventory.items).toEqual(original);
    const duplicate = await inventory.crashToWreck(player, impact, 'stale', () => {
      throw Error('must not rerun');
    });
    expect(duplicate.success).toBe(true);
    inventory = await setup();
    expect(inventory.items).toEqual(original);
    expect((await inventory.loadWrecks(player)).wrecks).toHaveLength(1);
    expect((await inventory.recoverWreck(player, impact.id)).recovered).toBe(0);
    expect(inventory.items).toEqual(original);
  });

  it('leaves the original pack and ship untouched when a wreck write fails', async () => {
    let inventory = await setup();
    await inventory.addItem(player, createCraftedItem('methane', 2));
    const original = JSON.parse(JSON.stringify(inventory.$state.items));
    const fail = failRecord(WRECKS_STORAGE_KEY);
    const result = await inventory.crashToWreck(player, impact, newShip().revision, (ship) => {
      ship.fuel = 0;
    });
    expect(result.success).toBe(false);
    fail.mockRestore();
    inventory = await setup();
    expect(inventory.items).toEqual(original);
    expect((await inventory.loadWrecks(player)).wrecks).toEqual([]);
    const ship = await gameSaves()
      .database(inventorySchema)
      .readJSON('terraform-personal-starship-v1', 'starship');
    expect(ship).toBeUndefined();
  });

  it('does not publish an old pack after the save client switches during a crash', async () => {
    const inventory = await setup();
    await inventory.addItem(player, createCraftedItem('methane', 2));
    const original = JSON.parse(JSON.stringify(inventory.items));
    const result = await inventory.crashToWreck(player, impact, newShip().revision, () => {
      queueMicrotask(() => setGameSaveClient(createTestGameClient()));
    });
    expect(result.success).toBe(false);
    expect(inventory.items).toEqual(original);
  });

  it('leaves exact whole stacks behind if the pack has no free slot', () => {
    const source = {
      ...createCraftedItem('methane', 2),
      stackId: 'original',
      position: { type: 'inventory' as const, index: 0 },
    };
    const occupied = { ...source, stackId: 'other', quantity: 1 };
    const result = planWreckRecovery([occupied], [source], 1);
    expect(result.items).toEqual([occupied]);
    expect(result.remaining).toEqual([source]);
  });

  it('hides another solo player’s wreck without changing its contents', async () => {
    const first = await setup();
    await first.addItem(player, createCraftedItem('methane', 2));
    expect((await first.crashToWreck(player, impact, newShip().revision, () => {})).success).toBe(true);
    setActivePinia(createPinia());
    const other = useInventoryStore();
    await other.initializeInventory('other-player');
    expect((await other.loadWrecks('other-player')).wrecks).toEqual([]);
    expect((await other.recoverWreck('other-player', impact.id)).success).toBe(false);
    setActivePinia(createPinia());
    const rejoined = useInventoryStore();
    await rejoined.initializeInventory(player);
    expect((await rejoined.loadWrecks(player)).wrecks[0].items[0].quantity).toBe(2);
    expect((await rejoined.recoverWreck(player, impact.id)).recovered).toBe(1);
  });

  it('refuses ownerless legacy records without assigning or deleting them', async () => {
    const inventory = await setup();
    await inventory.addItem(player, createCraftedItem('methane', 2));
    const before = JSON.parse(JSON.stringify(inventory.items));
    const legacy = { version: 1, wrecks: [{ ...impact, items: [] }] };
    await gameSaves().database(inventorySchema).saveJSON(WRECKS_STORAGE_KEY, legacy, 'pioneerWrecks');
    await expect(inventory.loadWrecks(player)).rejects.toThrow(/owner is unknown/i);
    expect((await inventory.crashToWreck(player, { ...impact, id: 'crash-new' }, newShip().revision, () => {})).success).toBe(false);
    expect(inventory.items).toEqual(before);
    expect(await gameSaves().database(inventorySchema).readJSON(WRECKS_STORAGE_KEY, 'pioneerWrecks')).toEqual(legacy);
  });

  it('keeps distinct wrecks and prevents a failed recovery from granting or deleting items', async () => {
    let inventory = await setup();
    await inventory.addItem(player, createCraftedItem('methane', 2));
    const first = await inventory.crashToWreck(player, impact, newShip().revision, () => {});
    expect(first.success).toBe(true);
    await inventory.addItem(player, createCraftedItem('oxygen', 4));
    const second = await inventory.crashToWreck(
      player,
      { ...impact, id: 'crash-2', speed: 20 },
      first.ship!.revision,
      () => {}
    );
    expect(second.success).toBe(true);
    const fail = failRecord(WRECKS_STORAGE_KEY);
    expect((await inventory.recoverWreck(player, impact.id)).success).toBe(false);
    fail.mockRestore();
    inventory = await setup();
    expect(inventory.items).toEqual([]);
    expect((await inventory.loadWrecks(player)).wrecks.map((wreck) => wreck.items.length)).toEqual([
      1, 1,
    ]);
    expect((await inventory.recoverWreck(player, impact.id)).recovered).toBe(1);
    expect((await inventory.loadWrecks(player)).wrecks.map((wreck) => wreck.items.length)).toEqual([
      0, 1,
    ]);
  });

  it('scopes wreck records and crash proofs to their authenticated room owner', () => {
    const data = JSON.stringify({ version: 1, wrecks: [{ ...impact, owner: player, items: [] }] });
    const row = { db: 'game-inventory', store: 'game-json', key: WRECKS_STORAGE_KEY, value: data };
    const patch = toPatch(row, player, gameValidators);
    expect(patch.key).toBe(`${player}/${WRECKS_STORAGE_KEY}`);
    expect(fromPatch(patch, player, gameValidators)?.value).toBe(data);
    expect(() => fromPatch(patch, 'other-player', gameValidators)).toThrow();
    const foreign = JSON.stringify({ version: 1, wrecks: [{ ...impact, owner: 'other-player', items: [] }] });
    expect(() => toPatch({ ...row, value: foreign }, player, gameValidators)).toThrow(/foreign/i);
    const proof = toPatch(
      {
        db: 'game-terrain',
        store: 'terrain-metadata',
        key: 'last-pioneer-crash',
        value: 'crash-1',
      },
      player,
      gameValidators
    );
    expect(proof.key).toBe(`${player}/last-pioneer-crash`);
    expect(() => fromPatch(proof, 'other-player', gameValidators)).toThrow();
  });
});
