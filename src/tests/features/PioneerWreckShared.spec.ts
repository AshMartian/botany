import 'fake-indexeddb/auto';
import { createServer } from 'node:http';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
// @ts-expect-error The local Node room server has no TypeScript declarations.
import { createColonies } from '@/server/colonies.mjs';
import { SaveClient } from '@/services/saves';
import { gameValidators } from '@/services/saves/gameValidators';
import { TestSavePort } from '../persistence/testTransport';
import { gameSaves, setGameSaveClient } from '@/services/GameSaves';
import { hydrateRecords, savedRecord } from '@/services/GameRecords';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { sharedStatus } from '@/services/shared/SharedActions';
import { createCraftedItem } from '@/models/building/CraftingRecipe';
import { newShip, STARSHIP_STORAGE_KEY, type DurableShip } from '@/models/starship/ShipState';

vi.mock('@/services/shared/WorldScope', () => ({ worldScope: { code: '' }, sharedActive: () => true }));
const fresh = () => new SaveClient(new TestSavePort(gameValidators));
const realFetch = globalThis.fetch;
let close: () => Promise<void>;
let code = '', token = '', player = '', dropReplies = false;

async function enter() {
  const client = fresh();
  const id = await client.joinRoom(code ? { code, token } : {});
  ({ code, token, playerId: player } = id);
  sharedStatus.connection = 'connected';
  setGameSaveClient(client, fresh());
  setActivePinia(createPinia());
  await hydrateRecords('device');
  await client.initializeRoom(undefined, async (change, owner) => {
    if (change.reset || change.stores.includes('game-json')) await hydrateRecords('room', owner);
  });
  usePlayerStore().setPlayerId(player);
  const inventory = useInventoryStore();
  await inventory.initializeInventory(player);
  return inventory;
}
beforeEach(async () => {
  code = token = player = '';
  dropReplies = false;
  const service = createColonies({ filename: ':memory:' });
  const server = createServer((req, res) => void service.handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing room address.');
  const base = `http://127.0.0.1:${address.port}`;
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const response = await realFetch(base + path, init);
    if (dropReplies && path.endsWith('/commit')) throw Error('Response lost after SQL commit');
    return response;
  });
  close = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    service.close();
  };
});
afterEach(async () => {
  setGameSaveClient(fresh());
  sharedStatus.connection = 'connected';
  vi.unstubAllGlobals();
  await close();
});

it('recovers the committed crash exactly once after both shared-server replies are lost', async () => {
  let inventory = await enter();
  await inventory.addItem(player, createCraftedItem('methane', 2));
  const impact = { id: 'pioneer-crash-shared-1', anchor: { x: 3744, y: 20, z: 3744 }, speed: 14 };
  dropReplies = true;
  const result = await inventory.crashToWreck(player, impact, newShip().revision, (ship) => {
    ship.fuel = 0.2;
    ship.anchor = { ...impact.anchor };
    ship.arrivalSeen = false;
    ship.replacementPending = true;
    ship.pendingCrash = impact.id;
  });
  expect(result.success).toBe(false);
  // No provisional effects reach the live pack when receipt is unknown.
  expect(inventory.items.length).toBe(1);
  dropReplies = false;
  inventory = await enter();
  expect(inventory.items).toEqual([]);
  expect(savedRecord<DurableShip>(STARSHIP_STORAGE_KEY)).toMatchObject({
    fuel: 0.2,
    replacementPending: true,
    pendingCrash: impact.id,
  });
  const wrecks = await inventory.loadWrecks(player);
  expect(wrecks.wrecks).toHaveLength(1);
  expect(wrecks.wrecks[0].items[0].quantity).toBe(2);
  const retry = await inventory.crashToWreck(player, impact, 'stale', () => { throw Error('must not rerun'); });
  expect(retry.success).toBe(true);
  expect((await inventory.recoverWreck(player, impact.id)).recovered).toBe(1);
  expect(inventory.items[0].quantity).toBe(2);
  expect((await inventory.recoverWreck(player, impact.id)).recovered).toBe(0);
  expect(gameSaves().unavailable).toBe(false);
}, 30000);
