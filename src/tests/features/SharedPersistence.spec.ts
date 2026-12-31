import 'fake-indexeddb/auto';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { openDB as nativeOpenDB, deleteDB } from 'idb';

describe('shared colony persistence boundary', () => {
  const original = {
    get: Storage.prototype.getItem,
    set: Storage.prototype.setItem,
    remove: Storage.prototype.removeItem,
  };
  let scope: typeof import('@/services/shared/WorldScope');
  let database: typeof import('@/services/shared/WorldDatabase');
  beforeAll(async () => {
    history.replaceState({}, '', '/?colony=ABCDEFGH');
    scope = await import('@/services/shared/WorldScope');
    database = await import('@/services/shared/WorldDatabase');
    scope.worldScope.booting = false;
  });
  afterAll(async () => {
    Storage.prototype.getItem = original.get;
    Storage.prototype.setItem = original.set;
    Storage.prototype.removeItem = original.remove;
    history.replaceState({}, '', '/');
    await deleteDB('terraform-room-ABCDEFGH-game-inventory');
  });
  it('keeps solo colony state and personal settings separate from room state', () => {
    original.set.call(localStorage, 'terraform-colony-v1', 'solo-save');
    scope.worldScope.writing = true;
    localStorage.setItem('terraform-colony-v1', 'room-save');
    localStorage.setItem('personal-setting', 'unchanged');
    expect(localStorage.getItem('terraform-colony-v1')).toBe('room-save');
    expect(original.get.call(localStorage, 'terraform-colony-v1')).toBe('solo-save');
    expect(original.get.call(localStorage, 'personal-setting')).toBe('unchanged');
    expect([...scope.worldScope.dirty.values()]).toContainEqual({
      db: 'local',
      store: 'state',
      key: 'terraform-colony-v1',
    });
  });
  it('tracks both direct and transactional writes, and rejects writes without ownership', async () => {
    const db = await database.openDB('game-inventory', 3, {
      upgrade(db) {
        db.createObjectStore('player-inventories');
        db.createObjectStore('polar-deposits');
      },
    });
    scope.worldScope.dirty.clear();
    scope.worldScope.writing = true;
    await db.put('player-inventories', { iron: 2 }, 'pack');
    const tx = db.transaction(['player-inventories', 'polar-deposits'], 'readwrite');
    await tx.objectStore('player-inventories').put({ iron: 0 }, 'pack');
    await tx.objectStore('polar-deposits').put({ spent: 1 }, 'finite');
    await tx.done;
    expect([...scope.worldScope.dirty.values()]).toHaveLength(2);
    const raw = await nativeOpenDB('terraform-room-ABCDEFGH-game-inventory', 3);
    expect(await raw.get('player-inventories', 'pack')).toEqual({ iron: 0 });
    scope.worldScope.writing = false;
    await expect(db.put('player-inventories', { iron: 999 }, 'pack')).rejects.toThrow(
      'shared save'
    );
    expect(await raw.get('player-inventories', 'pack')).toEqual({ iron: 0 });
    raw.close();
    db.close();
  });
  it('preserves typed terrain buffers without converting them into object properties', () => {
    const value = {
      baseGrid: new Float32Array([0.125, -318.5, 2000]),
      vertices: [{ x: 3, height: 4.25 }],
    };
    const roundTrip = database.decodeRecord(
      JSON.parse(JSON.stringify(database.encodeRecord(value)))
    );
    expect(roundTrip.baseGrid).toBeInstanceOf(Float32Array);
    expect([...roundTrip.baseGrid]).toEqual([...value.baseGrid]);
    expect(roundTrip.vertices).toEqual(value.vertices);
  });
});
