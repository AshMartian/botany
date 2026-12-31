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
  it('isolates personal ship fuel and waypoints between solo and separate rooms without broadcasting them', () => {
    const keys = ['terraform-personal-starship-v1', 'terraform-navigation-v1'];
    const originalCode = scope.worldScope.code;
    try {
      for (const key of keys) {
        original.set.call(localStorage, key, 'solo-' + key);
        expect(localStorage.getItem(key)).toBeNull();
        expect(scope.sharedStorageKey(key)).toBe(false);
        localStorage.setItem(key, 'first-room-' + key);
      }
      scope.worldScope.code = 'JKLMNPQR';
      for (const key of keys) {
        expect(localStorage.getItem(key)).toBeNull();
        localStorage.setItem(key, 'second-room-' + key);
        localStorage.removeItem(key);
        expect(localStorage.getItem(key)).toBeNull();
        expect(original.get.call(localStorage, key)).toBe('solo-' + key);
      }
      scope.worldScope.code = originalCode;
      for (const key of keys) {
        expect(localStorage.getItem(key)).toBe('first-room-' + key);
        expect([...scope.worldScope.dirty.values()].some((record) => record.key === key)).toBe(
          false
        );
        localStorage.removeItem(key);
        expect(original.get.call(localStorage, key)).toBe('solo-' + key);
      }
    } finally {
      scope.worldScope.code = originalCode;
      for (const key of keys) {
        original.remove.call(localStorage, key);
        original.remove.call(localStorage, 'terraform-room-' + originalCode + ':' + key);
        original.remove.call(localStorage, 'terraform-room-JKLMNPQR:' + key);
      }
    }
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
  it('keeps conveyor quotes synchronous before and during a write but fences building and returns', async () => {
    const { sharedActionPlugin } = await import('@/services/shared/SharedActions');
    const survey = { issue: '', cost: { Iron: 2, Wire: 2 } };
    const quoteConveyor = () => survey;
    const store = {
      $id: 'sitePlan',
      quoteConveyor,
      commitConveyor: () => true,
      returnCargo: () => true,
    };
    sharedActionPlugin({ store } as any);
    // The editor and the commit-time survey comparison both need the immediate value.
    expect(store.quoteConveyor).toBe(quoteConveyor);
    for (const writing of [true, false]) {
      scope.worldScope.writing = writing;
      expect(store.quoteConveyor()).toBe(survey);
    }
    await expect(store.commitConveyor()).rejects.toThrow('Reconnect');
    await expect(store.returnCargo()).rejects.toThrow('Reconnect');
  });
  it('gates durable command stores while preserving synchronous queries and the simulation clock', async () => {
    const { sharedActionPlugin } = await import('@/services/shared/SharedActions');
    const fixtures = [
      { $id: 'production', installBay: () => true, site: () => 'site', tick: () => 'clock' },
      { $id: 'utilities', extract: () => true, tank: () => 'tank' },
      { $id: 'materials', withConstructionPayment: () => true, preview: () => 'quote' },
      { $id: 'sitePlan', insertJunction: () => true, open: () => 'draft' },
      { $id: 'survey-tool', scan: () => true, cycle: () => 'tool' },
    ] as const;
    scope.worldScope.writing = false;
    for (const store of fixtures) sharedActionPlugin({ store } as any);
    for (const [store, command, query, value] of [
      [fixtures[0], 'installBay', 'site', 'site'],
      [fixtures[1], 'extract', 'tank', 'tank'],
      [fixtures[2], 'withConstructionPayment', 'preview', 'quote'],
      [fixtures[3], 'insertJunction', 'open', 'draft'],
      [fixtures[4], 'scan', 'cycle', 'tool'],
    ] as const) {
      expect((store as any)[query]()).toBe(value);
      await expect((store as any)[command]()).rejects.toThrow('Reconnect');
    }
    expect(fixtures[0].tick()).toBe('clock');
  });
});
