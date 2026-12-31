import { createServer } from 'node:http';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { openDB } from 'idb';
// @ts-expect-error Native Node service has no TypeScript declarations.
import { createColonies } from '@/server/colonies.mjs';
import {
  inventorySchema as inventory,
  terrainSchema as terrain,
  buildingSchema as buildings,
} from '@/services/GameSaves';
import {
  SaveClient,
  readRoomLegacy,
  type RoomIdentity,
  type RoomHydrate,
  type RoomOwner,
} from '@/services/saves';
import { gameValidators } from '@/services/saves/gameValidators';
import { STARSHIP_STORAGE_KEY as shipKey, newShip } from '@/models/starship/ShipState';
import { TestSavePort } from './testTransport';

const realFetch = globalThis.fetch;
let close: () => Promise<void>, time: number;
let intercept: (
  path: string,
  init: RequestInit,
  send: () => Promise<Response>
) => Promise<Response>;
const clients: SaveClient[] = [];
beforeEach(async () => {
  time = 10000;
  localStorage.clear();
  const service = createColonies({ filename: ':memory:', now: () => time });
  const server = createServer((req, res) => void service.handle(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw Error('Missing address.');
  const base = 'http://127.0.0.1:' + addr.port;
  intercept = (_path, _init, send) => send();
  vi.stubGlobal('fetch', (path: string, init: RequestInit) =>
    intercept(path, init, () => realFetch(base + path, init))
  );
  close = async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    service.close();
  };
});
afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await close();
});
function fresh() {
  const client = new SaveClient(new TestSavePort(gameValidators));
  clients.push(client);
  return client;
}
async function join(code?: string, token?: string, hydrate: RoomHydrate = async () => undefined) {
  const client = fresh();
  const id = await client.joinRoom({ code, token });
  await client.initializeRoom(readRoomLegacy(id, localStorage), hydrate);
  return { client, id, db: client.database(inventory) };
}
const marker = 'legacy-import-complete-v1',
  pos = 'playerGlobalPosition',
  colony = 'terraform-colony-v1';
const stack = (quantity: number) => [
  { id: 'iron', quantity, stackId: 'one', position: { type: 'inventory', index: 0 } },
];
it('isolates room players, shared records and the solo database across refresh and rejoin', async () => {
  const solo = fresh().database(inventory);
  await solo.saveJSON(pos, { x: 0.2, z: 0.3 });
  localStorage.setItem(shipKey, JSON.stringify(newShip()));
  const a = await join(),
    b = await join(a.id.code),
    c = await join();
  expect(a.id).not.toHaveProperty('patches');
  expect(await a.db.readJSON(shipKey)).toBeUndefined();
  await a.client.withRoomCommand(async (owner) => {
    const db = a.client.database(inventory, owner);
    await db.put('player-inventories', stack(2), a.id.playerId);
    await db.saveJSON(shipKey, newShip());
    await db.saveJSON(pos, { x: 0.9, z: 0.8 });
    await db.saveJSON('terraform-guidance-v1', { version: 1, questsVisible: true });
    await db.saveJSON(colony, { ...(await db.readJSON(colony)), xp: 2 });
    await a.client
      .database(terrain, owner)
      .put(
        'terrain-chunks',
        { chunkId: '0_0', resourceNodes: [], vertexData: [], baseGrid: new Float32Array([0.3]) },
        '0_0'
      );
  });
  await b.client.refreshRoom();
  expect((await b.db.readJSON(colony)).xp).toBe(2);
  expect(await b.db.readJSON('terraform-guidance-v1')).toEqual({ version: 1, questsVisible: true });
  expect((await b.client.database(terrain).get('terrain-chunks', '0_0')).baseGrid).toBeInstanceOf(
    Float32Array
  );
  expect(await b.db.get('player-inventories', a.id.playerId)).toBeUndefined();
  expect(await b.db.readJSON(shipKey)).toBeUndefined();
  expect(await b.db.readJSON(pos)).not.toEqual({ x: 0.9, z: 0.8 });
  expect((await c.db.readJSON(colony)).xp).toBe(0);
  expect(await solo.readJSON(pos)).toEqual({ x: 0.2, z: 0.3 });
  const rejoined = await join(a.id.code, a.id.token);
  expect(await rejoined.db.readJSON(shipKey)).toEqual(newShip());
  expect(await rejoined.db.get('player-inventories', a.id.playerId)).toEqual(stack(2));
  await expect(a.db.readJSON(pos)).rejects.toThrow();
});

function gate() {
  let signal!: () => void;
  const wait = new Promise<void>((resolve) => (signal = resolve));
  return { signal, wait };
}
function auth(id: RoomIdentity, action: string, data: object) {
  return fetch('/api/colonies/' + id.code + '/' + action, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + id.token, 'X-Colony-Connection': id.connection },
    body: JSON.stringify(data),
  });
}

it('requires explicit capabilities, waits for owned children, remote receipt and hydration before admitting callers or flush', async () => {
  const submit = gate(),
    receipt = gate(),
    render = gate(),
    publish = gate(),
    child = gate(),
    childDone = gate();
  const events: string[] = [];
  let initialized = false;
  const a = await join(undefined, undefined, async (change, reader) => {
    if (initialized && change.stores.includes('game-json')) {
      expect(reader.kind).toBe('read');
      expect(await a.client.database(inventory, reader).readJSON(shipKey)).toEqual(newShip());
      render.signal();
      await publish.wait;
      events.push('hydrated');
    }
  });
  initialized = true;
  const b = await join(a.id.code);
  let retained: ReturnType<SaveClient['database']> | undefined;
  intercept = async (path, _init, send) => {
    if (path.endsWith('/commit')) {
      submit.signal();
      await receipt.wait;
    }
    return send();
  };
  const command = a.client
    .withRoomCommand(async (owner) => {
      expect(owner?.kind).toBe('action');
      if (!owner) throw Error('Missing room owner.');
      owner.afterCommit(() => events.push('receipt'));
      const session = (retained = a.client.database(inventory, owner));
      await expect(b.client.database(inventory, owner).readJSON(shipKey)).rejects.toThrow('owner');
      await a.client.withCommand(
        'construction',
        async () => {
          await a.client.withCommand(
            'inventory',
            async () => session.saveJSON(shipKey, newShip()),
            owner
          );
          await a.client.withCommand(
            'inventory',
            async () => expect(await session.readJSON(shipKey)).toEqual(newShip()),
            owner
          );
        },
        owner
      );
      void owner.run(async () => {
        child.signal();
        await childDone.wait;
        await a.client.database(buildings, owner).put('placed-structures', { id: 'site' });
        events.push('staged');
      });
      return 42;
    })
    .then((n) => events.push('ack ' + n));
  await child.wait;
  const next = a.client.withRoomCommand(async (owner) => {
    events.push('next');
    expect(await a.client.database(buildings, owner).get('placed-structures', 'site')).toEqual({
      id: 'site',
    });
  });
  const draining = a.client.flush().then(() => events.push('flush'));
  expect(events).toEqual([]);
  childDone.signal();
  await submit.wait;
  expect(events).toEqual(['staged']);
  if (!retained) throw Error('Missing retained session.');
  await expect(retained.saveJSON(shipKey, newShip())).rejects.toThrow('owner');
  receipt.signal();
  await render.wait;
  expect(events).toEqual(['staged', 'receipt']);
  publish.signal();
  await Promise.all([command, next, draining]);
  expect(events).toEqual(['staged', 'receipt', 'hydrated', 'ack 42', 'next', 'flush']);
  await expect(a.db.saveJSON(shipKey, newShip())).rejects.toThrow('read-only');
  await expect(a.client.joinRoom()).rejects.toThrow('scope');
});

it('restores all candidate databases before subsequent reads on swallowed or explicit failures', async () => {
  const a = await join();
  await a.client.withRoomCommand(async (owner) => {
    await a.client.database(buildings, owner).put('placed-structures', { id: 'site' });
  });
  const publish = vi.fn();
  const first = a.client.withRoomCommand(async (owner) => {
    owner?.afterCommit(publish);
    await a.client.database(buildings, owner).clear('placed-structures');
    await a.client.database(inventory, owner).saveJSON(shipKey, newShip());
    await a.client.database(terrain, owner).put('terrain-metadata', 'proof', 'last-shovel');
    owner?.fail(Error('refused action'));
    return false;
  });
  const after = a.client.withRoomCommand(async (owner) => {
    expect(await a.client.database(inventory, owner).readJSON(shipKey)).toBeUndefined();
    expect(
      await a.client.database(terrain, owner).get('terrain-metadata', 'last-shovel')
    ).toBeUndefined();
    expect(await a.client.database(buildings, owner).getAllKeys('placed-structures')).toEqual([
      'site',
    ]);
    await a.client.database(buildings, owner).clear('placed-structures');
  });
  await expect(first).rejects.toThrow('refused action');
  expect(publish).not.toHaveBeenCalled();
  await after;
  await expect(a.client.flush()).rejects.toThrow('refused action');
  const b = await join(a.id.code);
  expect(await b.client.database(buildings).getAllKeys('placed-structures')).toEqual([]);
});

it('imports only matching prefixed private records once, preserves backups and fences v1 native connections', async () => {
  const id = await fresh().joinRoom();
  const prefix = 'terraform-room-' + id.code;
  const db = await openDB(prefix + '-game-inventory', 3, {
    upgrade(db) {
      db.createObjectStore('player-inventories');
      db.createObjectStore('polar-deposits');
    },
  });
  await db.put('player-inventories', stack(5), id.playerId);
  const blocked = gate();
  db.addEventListener('versionchange', blocked.signal);
  localStorage.setItem('terraform-shared-session-' + id.code, id.token);
  localStorage.setItem(prefix + ':terraform_together_player_id', 'crew_wrong');
  localStorage.setItem(prefix + ':' + shipKey, JSON.stringify({ ...newShip(), fuel: 0.6 }));
  expect(readRoomLegacy(id, localStorage)).toBeUndefined();
  localStorage.setItem(prefix + ':terraform_together_player_id', id.playerId);
  localStorage.setItem(prefix + ':terraform-navigation-v1', '{"waypoint":{"x":1,"z":2}}');
  localStorage.setItem(prefix + ':' + pos, '{"x":0.4,"z":0.7}');
  localStorage.setItem(pos, '{"x":0.1,"z":0.1}');
  localStorage.setItem('terraform-objectives-v1', '["solo"]');
  let ready = false;
  const resume = join(id.code, id.token).then((data) => {
    ready = true;
    return data;
  });
  await blocked.wait;
  expect(ready).toBe(false);
  db.close();
  const a = await resume;
  await expect(openDB(prefix + '-game-inventory', 3)).rejects.toMatchObject({
    name: 'VersionError',
  });
  const upgraded = await openDB(prefix + '-game-inventory', 4);
  expect(await upgraded.get('player-inventories', id.playerId)).toEqual(stack(5));
  upgraded.close();
  expect(await a.db.get('player-inventories', id.playerId)).toBeUndefined();
  expect(await a.db.readJSON(marker)).toBe(true);
  expect(await a.db.readJSON('terraform_together_player_id')).toBe(id.playerId);
  expect(await a.db.readJSON(pos)).toEqual({ x: 0.4, z: 0.7 });
  expect(await a.db.readJSON('terraform-navigation-v1')).toEqual({ waypoint: { x: 1, z: 2 } });
  expect((await a.db.readJSON(shipKey)).fuel).toBe(0.6);
  expect(await a.db.readJSON('terraform-objectives-v1')).toBeUndefined();
  await a.client.withRoomCommand(async (owner) => {
    await a.client.database(inventory, owner).deleteJSON(shipKey);
    await a.client.database(inventory, owner).deleteJSON(pos);
  });
  const next = await join(id.code, id.token);
  expect(await next.db.readJSON(shipKey)).toBeUndefined();
  expect(await next.db.readJSON(pos)).toBeUndefined();
  expect(localStorage.getItem(prefix + ':' + shipKey)).toBeTruthy();
});

it('does not submit any candidates after a native quota failure and restores the authoritative view', async () => {
  const a = await join();
  const original = IDBObjectStore.prototype.put;
  let commits = 0,
    fail = true;
  intercept = async (path, _init, send) => {
    if (path.endsWith('/commit')) commits++;
    return send();
  };
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: any,
    key?: IDBValidKey
  ) {
    if (fail && this.name === 'placed-structures') {
      fail = false;
      throw new DOMException('full', 'QuotaExceededError');
    }
    return original.call(this, value, key);
  });
  const error = await a.client
    .withRoomCommand(async (owner) => {
      await a.client.database(inventory, owner).saveJSON(shipKey, newShip());
      try {
        await a.client.database(buildings, owner).put('placed-structures', { id: 'site' });
      } catch {
        return false;
      }
      return true;
    })
    .catch((e) => e);
  expect(a.client.isConfirmedAbort(error)).toBe(true);
  expect(commits).toBe(0);
  expect(await a.db.readJSON(shipKey)).toBeUndefined();
  expect(a.client.unavailable).toBe(false);
});

it('skips ineligible ticks and rolls back expired action and lost simulation fences', async () => {
  const a = await join();
  const work = vi.fn(async () => undefined);
  await a.client.withRoomCommand(work, 'tick');
  expect(work).not.toHaveBeenCalled();
  await a.client.flush();
  const pulse = () => auth(a.id, 'pulse', { ready: true, visible: true });
  await pulse();
  for (const kind of ['tick', 'action'] as const) {
    const error = await a.client
      .withRoomCommand(async (owner) => {
        await a.client.database(inventory, owner).saveJSON(shipKey, newShip());
        if (kind === 'tick') {
          time += 5000;
          await pulse();
        } else {
          time += 14000;
          await pulse();
          time += 14000;
          await pulse();
          time += 3000;
        }
      }, kind)
      .catch((e) => e);
    expect(error.name).toBe('RoomRejected');
    expect(a.client.isConfirmedAbort(error)).toBe(false);
    expect(await a.db.readJSON(shipKey)).toBeUndefined();
    expect(a.client.unavailable).toBe(false);
  }
});

it.each(['lost', 'malformed', '500'])(
  'retries identical bytes after %s response without duplicating pack, XP or fuel changes',
  async (fault) => {
    const a = await join();
    const bodies: string[] = [];
    intercept = async (path, init, send) => {
      const response = await send();
      if (path.endsWith('/commit')) {
        bodies.push(String(init.body));
        if (bodies.length === 1) {
          if (fault === 'lost') throw Error('lost acknowledgement');
          if (fault === 'malformed') return new Response('bad');
          return new Response('{"error":"after SQL","rejected":true}', { status: 500 });
        }
      }
      return response;
    };
    let planned = 0;
    await a.client.withRoomCommand(async (owner) => {
      planned++;
      const db = a.client.database(inventory, owner);
      await db.put('player-inventories', stack(1), a.id.playerId);
      await db.saveJSON(shipKey, { ...newShip(), fuel: 0.4 });
      await db.saveJSON(colony, { ...(await db.readJSON(colony)), xp: 1 });
      await db.saveJSON('inventory-revision:' + a.id.playerId, 'rev');
      await db.saveJSON('polar-revision-v1', 'polar');
      await db.saveJSON('pending-shovel', {
        id: 'proof',
        player: a.id.playerId,
        revision: 'rev',
        previousProof: null,
        previousBeds: {},
        previousItems: [],
        experience: { source: 'terrain.regolith', amount: 1 },
      });
      await a.client.database(terrain, owner).put('terrain-metadata', 'proof', 'last-shovel');
    });
    expect(planned).toBe(1);
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toBe(bodies[0]);
    const b = await join(a.id.code);
    expect(await b.db.readJSON('polar-revision-v1')).toBe('polar');
    expect(await b.db.readJSON('pending-shovel')).toBeUndefined();
    expect(await b.client.database(terrain).get('terrain-metadata', 'last-shovel')).toBeUndefined();
    const next = await join(a.id.code, a.id.token);
    expect((await next.db.readJSON(shipKey)).fuel).toBe(0.4);
    expect((await next.db.readJSON(colony)).xp).toBe(1);
    expect(await next.db.get('player-inventories', a.id.playerId)).toEqual(stack(1));
    expect(await next.db.readJSON('inventory-revision:' + a.id.playerId)).toBe('rev');
    expect((await next.db.readJSON('pending-shovel')).id).toBe('proof');
    expect(await next.client.database(terrain).get('terrain-metadata', 'last-shovel')).toBe(
      'proof'
    );
  }
);

it.each(['before', 'after', 'lost then 401', '500 then 409', 'mismatched reply'])(
  'fences the client on worker loss or uncertain outcome (%s)',
  async (mode) => {
    const a = await join();
    let commits = 0;
    intercept = async (path, _init, send) => {
      if (!path.endsWith('/commit')) return send();
      commits++;
      if (mode === 'before') {
        a.client.close();
        throw Error('worker went away');
      }
      if (commits > 1)
        return new Response('{"rejected":true}', { status: mode === 'lost then 401' ? 401 : 409 });
      const response = await send();
      if (mode === 'after') {
        a.client.close();
        return response;
      }
      if (mode === 'lost then 401') throw new DOMException('lost', 'AbortError');
      if (mode === 'mismatched reply')
        return new Response('{"revision":2,"requestId":"wrong","replay":true}');
      return new Response('{"rejected":true}', { status: 500 });
    };
    const work = vi.fn(async () => undefined);
    const first = a.client.withRoomCommand(async (owner) =>
      a.client.database(inventory, owner).saveJSON(shipKey, newShip())
    );
    const second = a.client.withRoomCommand(work);
    const results = await Promise.allSettled([first, second, a.client.flush()]);
    for (const result of results) {
      expect(result.status).toBe('rejected');
      if (result.status === 'rejected')
        expect(a.client.isConfirmedAbort(result.reason)).toBe(false);
    }
    expect(work).not.toHaveBeenCalled();
    expect(a.client.unavailable).toBe(true);
    intercept = async (_path, _init, send) => send();
    const next = await join(a.id.code, a.id.token);
    expect(await next.db.readJSON(shipKey)).toEqual(mode === 'before' ? undefined : newShip());
  }
);

it.each(['native apply', 'reset', 'hydrate', 'bad response'])(
  'never exposes a partial or failed %s',
  async (mode) => {
    const a = await join(),
      b = await join(a.id.code);
    await a.client.withRoomCommand(async (owner) => {
      const db = a.client.database(inventory, owner);
      await db.saveJSON(colony, { ...(await db.readJSON(colony)), xp: 3 });
      await a.client.database(buildings, owner).put('placed-structures', { id: 'site' });
    });
    const original = IDBObjectStore.prototype.put;
    let fail = mode === 'native apply' || mode === 'reset';
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value: any,
      key?: IDBValidKey
    ) {
      if (fail && this.name === 'placed-structures') {
        fail = false;
        throw new DOMException('full', 'QuotaExceededError');
      }
      return original.call(this, value, key);
    });
    if (mode === 'bad response') {
      intercept = async (path, _init, send) => {
        const response = await send();
        if (!path.includes('/state')) return response;
        const data = await response.json();
        data.patches.push({
          db: 'game-terrain',
          store: 'terrain-chunks',
          key: 'bad',
          value: { $colonyArray: 'bogus', bytes: '--' },
        });
        return new Response(JSON.stringify(data));
      };
    }
    const target = mode === 'native apply' || mode === 'bad response' ? b.client : fresh();
    const apply =
      target === b.client
        ? target.refreshRoom()
        : target.joinRoom({ code: b.id.code, token: b.id.token }).then(() =>
            target.initializeRoom(undefined, async () => {
              if (mode === 'hydrate') throw Error('render failed');
            })
          );
    await expect(apply).rejects.toThrow();
    expect(target.unavailable).toBe(true);
    await expect(target.database(inventory).readJSON(colony)).rejects.toThrow();
    if (mode === 'reset') await expect(b.db.readJSON(colony)).rejects.toThrow();
    const next = await join(b.id.code, b.id.token);
    expect((await next.db.readJSON(colony)).xp).toBe(3);
    expect(await next.client.database(buildings).getAllKeys('placed-structures')).toEqual(['site']);
  }
);

it('refuses hosts without the worker protocol before join or create', async () => {
  const calls: string[] = [];
  intercept = async (path) => {
    calls.push(path);
    return new Response(JSON.stringify({ protocol: 1 }));
  };
  const client = fresh();
  await expect(client.joinRoom()).rejects.toThrow('Update');
  expect(calls).toEqual(['/api/colonies/health']);
  expect(client.unavailable).toBe(true);
});

it('restores existing v1 records and streams bounded drafts without forwarding the wire snapshot', async () => {
  const original = await (
    await fetch('/api/colonies', {
      method: 'POST',
      body: JSON.stringify({ connection: 'legacy-connection' }),
    })
  ).json();
  const lease = await (await auth(original, 'begin', { region: 'home' })).json();
  const grid = new Float32Array(10000).fill(4.5);
  const bytes = btoa(String.fromCharCode(...new Uint8Array(grid.buffer)));
  const result = await auth(original, 'commit', {
    fence: lease.fence,
    base: lease.revision,
    requestId: 'legacy-room-commit',
    patches: [
      { db: 'local', store: 'state', key: colony, value: '{"xp":7}' },
      {
        db: 'game-inventory',
        store: 'player-inventories',
        key: original.playerId,
        value: [{ id: 'iron', quantity: 3 }],
      },
      {
        db: 'game-terrain',
        store: 'terrain-chunks',
        key: 'old',
        value: {
          chunkId: 'old',
          resourceNodes: [],
          vertexData: [],
          baseGrid: { $colonyArray: 'Float32Array', bytes },
        },
      },
    ],
  });
  expect(result.ok).toBe(true);
  const port = new TestSavePort(gameValidators);
  const client = new SaveClient(port);
  clients.push(client);
  const frames = vi.spyOn(port, 'respond');
  const id = await client.joinRoom({ code: original.code, token: original.token });
  const notices: unknown[] = [];
  await client.initializeRoom(undefined, async (change) => {
    notices.push(change);
  });
  expect(notices).toHaveLength(1);
  expect(JSON.stringify(notices).length).toBeLessThan(300);
  expect(JSON.stringify(frames.mock.calls).length).toBeLessThan(3000);
  const db = client.database(inventory);
  expect((await db.readJSON(colony)).xp).toBe(7);
  expect((await db.get('player-inventories', id.playerId, 'inventoryLoad')).legacy).toBe(true);
  frames.mockClear();
  const row = await client.database(terrain).get('terrain-chunks', 'old');
  expect(row.baseGrid[9999]).toBe(4.5);
  const binary = frames.mock.calls.flatMap(([reply]) =>
    reply.kind === 'output' ? reply.chunk.tokens.filter((token) => token[0] === 'bytes') : []
  );
  expect(binary.length).toBeGreaterThan(1);
  for (const token of binary)
    if (token[0] === 'bytes') expect(token[1].byteLength).toBeLessThanOrEqual(8192);
});

it('rejects a device preference, foreign pack and malformed current ship before any shared submission', async () => {
  const a = await join(),
    b = await join(a.id.code);
  let commits = 0;
  intercept = async (path, _init, send) => {
    if (path.endsWith('/commit')) commits++;
    return send();
  };
  for (const invalid of [
    (db: typeof a.db) => db.saveJSON('terraform-performance-v1', 'low'),
    (db: typeof a.db) => db.put('player-inventories', stack(3), b.id.playerId),
    (db: typeof a.db) => db.saveJSON(shipKey, { ...newShip(), fuel: 111 }),
  ]) {
    await expect(
      a.client.withRoomCommand(async (owner) => invalid(a.client.database(inventory, owner)))
    ).rejects.toThrow();
    expect(a.client.unavailable).toBe(false);
  }
  expect(commits).toBe(0);
  expect(await a.db.readJSON(shipKey)).toBeUndefined();
});

it('fails closed on a rejected rollback and requires a fresh reset before admitting work', async () => {
  const a = await join();
  intercept = async (path, _init, send) =>
    path.includes('/state?after=0') ? new Response('{}', { status: 500 }) : send();
  const first = a.client.withRoomCommand(async (owner) => {
    await a.client.database(inventory, owner).saveJSON(shipKey, newShip());
    throw Error('abort');
  });
  const second = vi.fn(async () => undefined);
  const outcomes = await Promise.allSettled([
    first,
    a.client.withRoomCommand(second),
    a.client.flush(),
  ]);
  expect(outcomes.map((x) => x.status)).toEqual(['rejected', 'rejected', 'rejected']);
  expect(second).not.toHaveBeenCalled();
  expect(a.client.unavailable).toBe(true);
  const b = await join(a.id.code, a.id.token);
  expect(await b.db.readJSON(shipKey)).toBeUndefined();
});

it('never invokes planning on a malformed lease or exposes a mutating hydration owner', async () => {
  const a = await join();
  intercept = async (path, _init, send) =>
    path.endsWith('/begin') ? new Response('null') : send();
  const plan = vi.fn(async () => undefined);
  await expect(a.client.withRoomCommand(plan)).rejects.toThrow();
  expect(plan).not.toHaveBeenCalled();
  expect(a.client.unavailable).toBe(true);
  intercept = async (_path, _init, send) => send();
  const client = fresh();
  await client.joinRoom({ code: a.id.code, token: a.id.token });
  await expect(
    client.initializeRoom(undefined, async (_change, owner) => {
      await client.database(inventory, owner).saveJSON(shipKey, newShip());
    })
  ).rejects.toThrow();
  expect(client.unavailable).toBe(true);
  const next = await join(a.id.code, a.id.token);
  expect(await next.db.readJSON(shipKey)).toBeUndefined();
});

it('recovers a confirmed room rejection only on explicit checkpoint retry without clearing a newer failure', async () => {
  let resets = 0;
  const a = await join(undefined, undefined, async (change) => {
    if (change.reset) resets++;
  });
  const savePosition = async (expire = false) =>
    a.client.withRoomCommand(async (owner) => {
      await a.client.database(inventory, owner).saveJSON(pos, { x: 0.1, z: 0.2 });
      if (expire) time += 15000; // Lease ends at 15s. The peer expires only after 15s.
    });
  const rejected = await savePosition(true).catch((e) => e);
  expect(rejected.name).toBe('RoomRejected');
  expect(a.client.isConfirmedAbort(rejected)).toBe(false);
  expect(resets).toBe(2);
  await expect(a.client.flush()).rejects.toBe(rejected);
  const stale = a.client.checkpointRetry();
  const newer = await savePosition(true).catch((e) => e);
  expect(newer.name).toBe('RoomRejected');
  expect(resets).toBe(3);
  await savePosition();
  stale();
  await expect(a.client.flush()).rejects.toBe(newer);
  const retry = a.client.checkpointRetry();
  retry();
  await expect(a.client.flush()).rejects.toBe(newer);
  await savePosition();
  retry();
  await a.client.flush();
  expect(await a.db.readJSON(pos)).toEqual({ x: 0.1, z: 0.2 });

  await expect(savePosition(true)).rejects.toMatchObject({ name: 'RoomRejected' });
  const retryAfterLoss = a.client.checkpointRetry();
  const bodies: string[] = [];
  intercept = async (path, init, send) => {
    if (!path.endsWith('/commit')) return send();
    bodies.push(String(init.body));
    if (bodies.length === 1) {
      await send();
      throw Error('acknowledgement lost');
    }
    return new Response('{"rejected":true}', { status: 409 });
  };
  await expect(savePosition()).rejects.toThrow();
  retryAfterLoss();
  expect(bodies).toHaveLength(2);
  expect(bodies[1]).toBe(bodies[0]);
  expect(a.client.unavailable).toBe(true);
  await expect(a.client.flush()).rejects.toThrow('Reload');
});

it.each(['retry', 'newer refusal', 'uncertain retry'])(
  'recovers a begin 423 only after an acknowledged checkpoint (%s)',
  async (mode) => {
    const a = await join(),
      b = await join(a.id.code);
    // Hold the remote writer and occupy this player's single waiter. This
    // exercises the real begin refusal without sleeping for a 5s timeout.
    const held = await (await auth(b.id, 'begin', { region: 'home' })).json();
    const queued = auth(a.id, 'begin', { region: 'home', wait: true });
    await vi.waitFor(async () => {
      const health = await (await fetch('/api/colonies/health')).json();
      expect(health.metrics.conflicts).toBe(1);
    });
    const statuses: number[] = [];
    intercept = async (path, _init, send) => {
      const response = await send();
      if (path.endsWith('/begin')) statuses.push(response.status);
      return response;
    };
    const plan = vi.fn(async (owner: RoomOwner | undefined) => {
      await a.client.database(inventory, owner).saveJSON(pos, { x: 0.4, z: 0.6 });
    });
    const save = () => a.client.withRoomCommand(plan);
    const first = await save().catch((error) => error);
    expect(first.message).toMatch(/busy/);
    expect(statuses).toEqual([423]);
    expect(plan).not.toHaveBeenCalled();
    expect(a.client.isConfirmedAbort(first)).toBe(false);
    await expect(a.client.flush()).rejects.toBe(first);
    const retry = a.client.checkpointRetry();
    let newer: Error | undefined;
    if (mode === 'newer refusal') {
      newer = await save().catch((error) => error);
      expect(statuses).toEqual([423, 423]);
      expect(plan).not.toHaveBeenCalled();
    }
    await auth(b.id, 'release', { fence: held.fence });
    await auth(a.id, 'release', { fence: (await (await queued).json()).fence });
    if (mode === 'uncertain retry') {
      let submitted = false;
      intercept = async (path, _init, send) => {
        if (!path.endsWith('/commit')) return send();
        if (submitted) return new Response('{"rejected":true}', { status: 409 });
        submitted = true;
        await send();
        throw Error('lost reply');
      };
      await expect(save()).rejects.toThrow();
      retry();
      expect(a.client.unavailable).toBe(true);
      await expect(a.client.flush()).rejects.toThrow('Reload');
    } else {
      await save();
      retry();
      if (mode === 'newer refusal') await expect(a.client.flush()).rejects.toBe(newer);
      else await a.client.flush();
    }
    expect(plan).toHaveBeenCalledTimes(1);
  }
);
