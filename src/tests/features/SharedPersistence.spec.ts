import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { gameSaves, deviceSaves, inventorySchema, setGameSaveClient } from '@/services/GameSaves';
import { hydrateRecords, savedRecord, updateRecord, saveRecord } from '@/services/GameRecords';
import { readRoomLegacy, type RoomIdentity } from '@/services/saves';
import { createTestGameClient } from '../persistence/testTransport';
import { freshStorage, failRecord } from '../persistence/gameStorage';

freshStorage();
const colony = 'terraform-colony-v1',
  mode = 'terraform-terr-c-mode-v1';
const prefs = 'device-import-complete-v1',
  full = 'legacy-import-complete-v1';
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(colony, '{"xp":82}');
  localStorage.setItem(mode, 'tracks');
  localStorage.setItem('terraform-performance-v1', 'low');
});
afterEach(() => vi.restoreAllMocks());
async function device() {
  setGameSaveClient(createTestGameClient(), createTestGameClient());
  await hydrateRecords('device');
}
async function solo() {
  setGameSaveClient(createTestGameClient());
  await hydrateRecords();
}

it.each([true, false])('never revives a deleted device choice, device first %s', async (first) => {
  const db = gameSaves().database(inventorySchema);
  await db.saveJSON('terraform-performance-v1', 'high');
  if (first) {
    await device();
    expect(savedRecord(colony)).toBeUndefined();
    expect(await deviceSaves().database(inventorySchema).readJSON(full)).toBeUndefined();
  } else await solo();
  expect(savedRecord(mode)).toBe('tracks');
  expect(savedRecord('terraform-performance-v1')).toBe('high');
  await updateRecord(mode, () => undefined);
  await device();
  expect(savedRecord(mode)).toBeUndefined();
  expect(savedRecord(colony)).toBeUndefined();
  await solo();
  expect(savedRecord(colony).xp).toBe(82);
  expect(savedRecord(mode)).toBeUndefined();
  expect(savedRecord('terraform-performance-v1')).toBe('high');
  expect(localStorage.getItem(mode)).toBe('tracks');
});

it('device boot ignores malformed solo gameplay and rejects invalid raw Terr-C mode', async () => {
  localStorage.setItem(colony, 'broken');
  localStorage.setItem(mode, 'invalid');
  await expect(device()).rejects.toThrow();
  localStorage.setItem(mode, 'tunnel');
  await device();
  expect(savedRecord(mode)).toBe('tunnel');
  await expect(solo()).rejects.toThrow();
});

it.each([prefs, full])(
  'rolls back both migration effects and marker on quota for %s',
  async (key) => {
    const fail = failRecord(key);
    await expect(key === prefs ? device() : solo()).rejects.toThrow();
    fail.mockRestore();
    const db = deviceSaves().database(inventorySchema);
    expect(await db.readJSON(key)).toBeUndefined();
    expect(await db.readJSON(mode)).toBeUndefined();
    expect(await db.readJSON(colony)).toBeUndefined();
    await solo();
    expect(savedRecord(colony).xp).toBe(82);
    expect(savedRecord(mode)).toBe('tracks');
  }
);

it('binds legacy ship and navigation to both player and resumed room, preserving solo', () => {
  const ship = 'terraform-personal-starship-v1',
    navigation = 'terraform-navigation-v1';
  localStorage.setItem(ship, 'solo');
  localStorage.setItem(navigation, 'solo');
  const ids = ['ABCDEFGH', 'JKLMNPQR'].map(
    (code) => ({ code, token: 'token-' + code, playerId: 'p-' + code }) as RoomIdentity
  );
  for (const id of ids) {
    localStorage.setItem('terraform-shared-session-' + id.code, id.token);
    const prefix = 'terraform-room-' + id.code + ':';
    localStorage.setItem(prefix + 'terraform_together_player_id', id.playerId);
    expect(readRoomLegacy(id, localStorage)?.ship).toBeNull();
    localStorage.setItem(prefix + ship, id.code + '-ship');
    localStorage.setItem(prefix + navigation, id.code + '-nav');
  }
  for (const id of ids) {
    expect(readRoomLegacy(id, localStorage)).toMatchObject({
      ship: id.code + '-ship',
      navigation: id.code + '-nav',
    });
    expect(readRoomLegacy({ ...id, token: 'wrong' }, localStorage)).toBeUndefined();
    expect(readRoomLegacy({ ...id, playerId: 'wrong' }, localStorage)).toBeUndefined();
  }
  expect(localStorage.getItem(ship)).toBe('solo');
  expect(localStorage.getItem(navigation)).toBe('solo');
});

it.each(['create', 'replace', 'remove'])(
  'checks the approved Favorite against the current row before %s',
  async (op) => {
    const { factoryBody } = await import('@/models/common/character/Workshop');
    const { workshopFavorites } = await import('@/services/WorkshopFavorites');
    const favorite = 'terraform-terr-a-favorites-v1';
    const old = { name: 'Mars', frame: factoryBody(), revision: 'one' };
    if (op !== 'create') await saveRecord(favorite, [old]);
    const { state, persist } = workshopFavorites();
    const other = createTestGameClient();
    const db = other.database(inventorySchema);
    const latest = [
      { ...old, revision: 'two' },
      { ...old, name: 'Separate' },
    ];
    try {
      await db.saveJSON(favorite, latest, 'favorites');
      const put = vi.spyOn(IDBObjectStore.prototype, 'put');
      await persist('mars', op === 'remove' ? undefined : factoryBody(), state.rows[0]);
      expect(put.mock.calls.filter(([, key]) => key === favorite)).toHaveLength(0);
      expect(state.feedback).toContain('Review');
      expect(state.rows).toEqual(latest);
      expect(await db.readJSON(favorite)).toEqual(latest);
      await gameSaves().flush();
      await persist('', factoryBody(), undefined, true);
      await persist('', factoryBody());
      const names = (await db.readJSON(favorite)).map((row: { name: string }) =>
        row.name.toLowerCase()
      );
      expect(new Set(names).size).toBe(4);
    } finally {
      other.close();
    }
  }
);

it('drains new cross-client work started by an already tracked preference intent', async () => {
  await device();
  const { flushSaves } = await import('@/services/GameSaves');
  const releaseIntent = deviceSaves().trackAction();
  const finished = vi.fn();
  const draining = flushSaves().then(finished);
  await new Promise((resolve) => setTimeout(resolve, 5));
  const releaseWorld = gameSaves().trackAction();
  releaseIntent();
  await new Promise((resolve) => setTimeout(resolve, 5));
  expect(finished).not.toHaveBeenCalled();
  releaseWorld();
  await draining;
  expect(finished).toHaveBeenCalledOnce();
});
