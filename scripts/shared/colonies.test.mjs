import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createColonies } from '../../src/server/colonies.mjs';

async function host(filename, now) {
  const colonies = createColonies({ filename, now });
  const server = createServer((req, res) => {
    void colonies.handle(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/colonies`;
  async function request(route, data, player) {
    const response = await fetch(base + route, {
      method: data === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(player
          ? { authorization: 'Bearer ' + player.token, 'x-colony-connection': player.connection }
          : {}),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    return { status: response.status, ...(await response.json()) };
  }
  return {
    colonies,
    request,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      colonies.close();
    },
  };
}
const connection = (n) => 'test-connection-' + n;
const patch = (key, value) => ({ db: 'game-buildings', store: 'placed-structures', key, value });
test('atomic edits survive restart; stale owners and duplicate commands cannot overwrite them', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'terraform-colonies-'));
  const file = path.join(dir, 'save.sqlite');
  let time = 10_000,
    h = await host(file, () => time);
  try {
    const first = await h.request('', { connection: connection(1) });
    const second = await h.request('/' + first.code + '/join', { connection: connection(2) });
    const route = '/' + first.code;
    const a = await h.request(route + '/begin', { region: 'home', after: first.revision }, first);
    assert.equal(a.status, 200);
    assert.equal(
      (await h.request(route + '/begin', { region: 'home', after: 0 }, second)).status,
      423
    );
    const edit = {
      fence: a.fence,
      base: a.revision,
      requestId: 'place-storage-once',
      patches: [
        patch('storage', { id: 'storage', paid: { iron: 2 } }),
        { db: 'game-inventory', store: 'player-inventories', key: 'stock', value: { iron: 0 } },
      ],
    };
    const committed = await h.request(route + '/commit', edit, first);
    assert.equal(committed.status, 200);
    assert.equal((await h.request(route + '/commit', edit, first)).replay, true);
    const stale = await h.request(
      route + '/begin',
      { region: 'home', after: committed.revision },
      first
    );
    time += 16_000;
    const resumed = await h.request(route + '/join', {
      token: second.token,
      connection: connection(3),
    });
    const fresh = await h.request(
      route + '/begin',
      { region: 'home', after: committed.revision },
      resumed
    );
    assert(fresh.fence > stale.fence);
    assert.equal(
      (
        await h.request(
          route + '/commit',
          { ...edit, fence: stale.fence, requestId: 'stale-write-rejected' },
          first
        )
      ).status,
      401
    );
    const invalid = await h.request(
      route + '/commit',
      {
        fence: fresh.fence,
        base: fresh.revision,
        requestId: 'invalid-atomic-write',
        patches: [
          patch('bad', {}),
          { db: 'personal-settings', store: 'private', key: 'a', value: {} },
        ],
      },
      resumed
    );
    assert.equal(invalid.status, 400);
    assert(
      !(await h.request(route + '/state?after=0', undefined, resumed)).patches.some(
        (p) => p.key === 'bad'
      )
    );
    await h.close();
    h = await host(file, () => time);
    const rejoined = await h.request(route + '/join', {
      token: first.token,
      connection: connection(4),
    });
    assert.equal(rejoined.playerId, first.playerId);
    assert.equal(rejoined.revision, committed.revision);
    assert(rejoined.patches.some((p) => p.key === 'storage' && p.value.paid.iron === 2));
    assert(rejoined.patches.some((p) => p.key === 'stock' && p.value.iron === 0));
  } finally {
    await h.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('32 connected clients share one simulation owner with no server entity tick', async () => {
  const h = await host(':memory:');
  try {
    const players = [await h.request('', { connection: connection(0) })];
    const route = '/' + players[0].code;
    for (let i = 1; i < 32; i++)
      players.push(await h.request(route + '/join', { connection: connection(i) }));
    assert.equal((await h.request(route + '/join', { connection: connection(33) })).status, 409);
    for (let i = 0; i < 32; i++) {
      const result = await h.request(
        route + '/pulse',
        { ready: true, visible: true, pose: { x: 3744 + i, y: 270, z: 3744, yaw: 0 } },
        players[i]
      );
      assert.equal(result.simulator, players[0].playerId);
    }
    assert.equal(
      (await h.request(route + '/begin', { region: 'home', kind: 'tick', after: 0 }, players[1]))
        .status,
      423
    );
    assert.equal(
      (await h.request(route + '/begin', { region: 'home', kind: 'tick', after: 0 }, players[0]))
        .status,
      200
    );
    const health = await h.request('/health');
    assert.equal(health.metrics.entityTicks, 0);
    assert.equal(health.metrics.poseMessages, 32);
    await h.request(route + '/leave', {}, players[0]);
    assert.equal(
      (await h.request(route + '/pulse', { ready: true, visible: true }, players[1])).simulator,
      players[1].playerId
    );
  } finally {
    await h.close();
  }
});

test('32 active writers conserve a shared counter through durable localized commits', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'terraform-colony-load-'));
  const h = await host(path.join(dir, 'load.sqlite'));
  try {
    const crew = [await h.request('', { connection: connection(0) })];
    const route = '/' + crew[0].code;
    for (let i = 1; i < 32; i++)
      crew.push(await h.request(route + '/join', { connection: connection(i) }));
    const start = performance.now(),
      cpu = process.cpuUsage(),
      latencies = [];
    await Promise.all(
      crew.map(async (player, index) => {
        for (let n = 0; n < 4; n++) {
          const entered = performance.now();
          let lease;
          for (;;) {
            lease = await h.request(
              route + '/begin',
              { region: 'home', wait: true, after: 0 },
              player
            );
            if (lease.status === 200) break;
            assert.equal(lease.status, 423);
            await new Promise((resolve) => setTimeout(resolve, 5 + Math.random() * 15));
          }
          const before = lease.patches.find((p) => p.key === 'counter')?.value ?? 0;
          const result = await h.request(
            route + '/commit',
            {
              fence: lease.fence,
              base: lease.revision,
              requestId: `load-player-${index}-command-${n}`,
              patches: [
                {
                  db: 'game-inventory',
                  store: 'player-inventories',
                  key: 'counter',
                  value: before + 1,
                },
                patch('active-site-' + index, {
                  id: 'active-site-' + index,
                  detail: 'x'.repeat(6000),
                  step: n,
                }),
              ],
            },
            player
          );
          assert.equal(result.status, 200);
          latencies.push(performance.now() - entered);
        }
      })
    );
    const snapshot = await h.request(route + '/state?after=0', undefined, crew[0]);
    assert.equal(snapshot.patches.find((p) => p.key === 'counter').value, 128);
    assert.equal(snapshot.patches.filter((p) => p.db === 'game-buildings').length, 32);
    const elapsed = performance.now() - start,
      used = process.cpuUsage(cpu);
    latencies.sort((a, b) => a - b);
    t.diagnostic(
      JSON.stringify({
        clients: 32,
        commits: 128,
        recordBytes: 6000,
        elapsedMs: Math.round(elapsed),
        p50Ms: Math.round(latencies[64]),
        p95Ms: Math.round(latencies[121]),
        processCpuMs: Math.round((used.user + used.system) / 1000),
        sqliteCommitMs: Math.round(h.colonies.metrics.commitMilliseconds),
        entityTicks: h.colonies.metrics.entityTicks,
      })
    );
  } finally {
    await h.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('nearby peers receive live poses and committed changes over the event stream', async () => {
  const colonies = createColonies({ filename: ':memory:' });
  const server = createServer((req, res) => {
    void colonies.handle(req, res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/colonies`;
  const call = async (route, body, player) =>
    (
      await fetch(base + route, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(player
            ? { Authorization: 'Bearer ' + player.token, 'X-Colony-Connection': player.connection }
            : {}),
        },
        body: JSON.stringify(body),
      })
    ).json();
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 5000);
  try {
    const a = await call('', { connection: connection(1) });
    const route = '/' + a.code;
    const b = await call(route + '/join', { connection: connection(2) });
    const response = await fetch(base + route + '/events', {
      headers: { Authorization: 'Bearer ' + b.token, 'X-Colony-Connection': b.connection },
      signal: controller.signal,
    });
    const reader = response.body.getReader(),
      decoder = new TextDecoder();
    assert.match(decoder.decode((await reader.read()).value), /changed/);
    let buffered = '';
    const readEvent = async (accept) => {
      for (;;) {
        const end = buffered.indexOf('\n\n');
        if (end < 0) {
          const chunk = await reader.read();
          if (chunk.done) throw Error('Stream closed');
          buffered += decoder.decode(chunk.value);
          continue;
        }
        const frame = buffered.slice(0, end);
        buffered = buffered.slice(end + 2);
        const line = frame.split('\n').find((s) => s.startsWith('data: '));
        if (!line) continue;
        const event = JSON.parse(line.slice(6));
        if (accept(event)) return JSON.stringify(event);
      }
    };
    await call(route + '/pulse', { pose: { x: 3744, y: 270, z: 3744, yaw: 0 } }, a);
    await call(route + '/pulse', { pose: { x: 3745, y: 270, z: 3744, yaw: 0 } }, b);
    await call(route + '/pulse', { pose: { x: 3746, y: 270, z: 3744, yaw: 0 } }, a);
    assert.match(await readEvent((e) => e.type === 'pose'), /"type":"pose"/);
    const messages = colonies.metrics.poseMessages;
    await call(route + '/pulse', { pose: { x: 3746, y: 270, z: 3744, yaw: 0 } }, a);
    assert.equal(colonies.metrics.poseMessages, messages);
    await call(route + '/profile', { name: 'QA stream callsign' }, a);
    const renamed = await readEvent(
      (e) => e.type === 'pose' && e.peer.name === 'QA stream callsign'
    );
    assert.match(renamed, /"type":"pose"/);
    assert.match(renamed, /"name":"QA stream callsign"/);
    await call(route + '/profile', { name: 'QA stream callsign' }, a);
    const lease = await call(route + '/begin', { region: 'home', after: 0 }, a);
    await call(
      route + '/commit',
      {
        fence: lease.fence,
        base: lease.revision,
        requestId: 'stream-commit-command',
        patches: [patch('stream-site', { id: 'stream-site' })],
      },
      a
    );
    const change = await readEvent((e) => e.type === 'changed');
    assert.match(change, /"type":"changed"/);
    assert.doesNotMatch(change, /"type":"pose"/);
  } finally {
    clearTimeout(deadline);
    controller.abort();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    colonies.close();
  }
});

test('worker capability upgrades one room, scopes personal rows and binds receipts across restart', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'terraform-worker-'));
  const file = path.join(dir, 'save.sqlite');
  let h = await host(file);
  try {
    assert.equal((await h.request('/health')).workerSaves, 2);
    const legacy = await h.request('', { connection: connection(1) });
    const route = '/' + legacy.code;
    const before = await h.request(route + '/begin', { region: 'home' }, legacy);
    const old = await h.request(
      route + '/commit',
      {
        base: 0,
        fence: before.fence,
        requestId: 'legacy-placement',
        patches: [patch('old', { id: 'old' })],
      },
      legacy
    );
    assert.equal(old.status, 200);
    const join = { workerSaves: 2, token: legacy.token, connection: connection(2) };
    const a = await h.request(route + '/join', join);
    assert.equal(a.workerSaves, 2);
    assert.equal(a.playerId, legacy.playerId);
    assert.equal((await h.request(route + '/join', { connection: connection(3) })).status, 426);
    assert.equal((await h.request(route + '/begin', { region: 'home' }, legacy)).status, 401);
    assert.equal((await h.request('', { connection: connection(4) })).status, 201);
    const b = await h.request(route + '/join', { workerSaves: 2, connection: connection(5) });
    const lease = await h.request(route + '/begin', { region: 'home' }, a);
    assert(lease.patches.some((p) => p.key === 'old'));
    const personal = (id) => ({
      db: 'game-inventory',
      store: 'game-json',
      key: id + '/playerGlobalPosition',
      value: '{"x":0.4,"z":0.5}',
    });
    const pack = (id) => ({
      db: 'game-inventory',
      store: 'player-inventories',
      key: id,
      value: [],
    });
    const body = {
      region: 'home',
      base: lease.revision,
      fence: lease.fence,
      requestId: 'worker-receipt',
      patches: [pack(a.playerId), personal(a.playerId), patch('new', { id: 'new' })],
    };
    for (const bad of [personal(b.playerId), pack(b.playerId)]) {
      assert.equal(
        (await h.request(route + '/commit', { ...body, patches: [bad] }, a)).status,
        400
      );
    }
    const saved = await h.request(route + '/commit', body, a);
    assert.equal(saved.requestId, body.requestId);
    for (const after of [0, lease.revision]) {
      const state = await h.request(route + '/state?after=' + after, undefined, b);
      assert(!state.patches.some((p) => String(p.key).startsWith(a.playerId)));
      assert(state.patches.some((p) => p.key === 'new'));
    }
    await h.close();
    h = await host(file);
    assert.equal((await h.request(route + '/join', { connection: connection(6) })).status, 426);
    const resumed = await h.request(route + '/join', { ...join, connection: connection(7) });
    assert.equal((await h.request(route + '/commit', body, resumed)).replay, true);
    assert.equal(
      (await h.request(route + '/commit', { ...body, patches: [] }, resumed)).status,
      409
    );
    assert.equal((await h.request(route + '/commit', { ...body, base: 9 }, resumed)).status, 409);
  } finally {
    await h.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('a worker tick loses its fence on losing simulation, even after regaining it', async () => {
  let time = 1000;
  const h = await host(':memory:', () => time);
  try {
    const a = await h.request('', { connection: connection(1), workerSaves: 2 });
    const route = '/' + a.code;
    const pulse = () => h.request(route + '/pulse', { visible: true, ready: true }, a);
    await pulse();
    const lease = await h.request(route + '/begin', { region: 'home', kind: 'tick' }, a);
    time += 5000;
    await pulse();
    const result = await h.request(
      route + '/commit',
      {
        region: 'home',
        fence: lease.fence,
        base: 0,
        requestId: 'expired-tick-owner',
        patches: [patch('bad', {})],
      },
      a
    );
    assert.equal(result.status, 409);
    assert.equal(result.rejected, true);
  } finally {
    await h.close();
  }
});

test('keeps 4096 worker receipts per room and fences an evicted request after restart', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'terraform-receipts-'));
  const file = path.join(dir, 'save.sqlite');
  let h = await host(file);
  const commit = async (player, requestId, quantity) => {
    const path = '/' + player.code;
    const lease = await h.request(path + '/begin', { region: 'home' }, player);
    const body = {
      region: 'home',
      base: lease.revision,
      fence: lease.fence,
      requestId,
      patches: [
        {
          db: 'game-inventory',
          store: 'player-inventories',
          key: player.playerId,
          value: [{ id: 'iron', quantity }],
        },
      ],
    };
    const response = await h.request(path + '/commit', body, player);
    assert.equal(response.status, 200);
    assert.equal(response.replay, false);
    return body;
  };
  try {
    const legacy = await h.request('', { connection: connection(1) });
    await commit(legacy, 'v1-before-upgrade', 4);
    const a = await h.request('/' + legacy.code + '/join', {
      workerSaves: 2,
      connection: connection(2),
      token: legacy.token,
    });
    const b = await h.request('', { workerSaves: 2, connection: connection(3) });
    const other = await commit(b, 'same-request-id', 5);
    const old = await commit(a, 'same-request-id', 3);
    // Model 4095 subsequent no-op acknowledgements at the same revision.
    const db = new DatabaseSync(file);
    try {
      db.prepare(
        `WITH RECURSIVE sequence(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM sequence WHERE i<4095)
        INSERT INTO worker_receipts SELECT ?, 'noop-receipt-' || i, ?, ?, 'fixture' FROM sequence`
      ).run(a.code, a.playerId, old.base + 1);
      const route = '/' + a.code + '/commit';
      assert.equal((await h.request(route, old, a)).replay, true);
      assert.equal((await h.request(route, { ...old, patches: [] }, a)).status, 409);
      const next = await commit(a, 'newest-command', 2);
      const count = (code) =>
        db.prepare('SELECT count(*) AS n FROM worker_receipts WHERE room=?').get(code).n;
      assert.equal(count(a.code), 4096);
      assert.equal(count(b.code), 1);
      assert.equal(db.prepare('SELECT count(*) AS n FROM receipts WHERE room=?').get(a.code).n, 1);
      assert.equal(
        db
          .prepare('SELECT 1 FROM worker_receipts WHERE room=? AND request_id=?')
          .get(a.code, old.requestId),
        undefined
      );
      await h.close();
      h = await host(file);
      const resume = (who, n) =>
        h.request('/' + who.code + '/join', {
          workerSaves: 2,
          token: who.token,
          connection: connection(n),
        });
      const resumed = await resume(a, 4);
      const current = await h.request('/' + a.code + '/begin', { region: 'home' }, resumed);
      assert(current.fence > old.fence);
      assert.equal((await h.request(route, old, resumed)).status, 409);
      assert.equal((await h.request(route, next, resumed)).replay, true);
      assert.equal((await h.request(route, { ...next, patches: [] }, resumed)).status, 409);
      const state = await h.request('/' + a.code + '/state?after=0', undefined, resumed);
      assert.equal(state.revision, next.base + 1);
      assert.equal(state.patches.find((p) => p.key === a.playerId).value[0].quantity, 2);
      assert.equal(
        (await h.request('/' + b.code + '/commit', other, await resume(b, 5))).replay,
        true
      );
      assert.equal(count(a.code), 4096);
    } finally {
      db.close();
    }
  } finally {
    await h.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('callsign edits identify only the authenticated explorer and survive rejoin and restart', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'terraform-profile-'));
  const file = path.join(dir, 'save.sqlite');
  let h = await host(file);
  try {
    assert.equal((await h.request('/health')).playerNames, 1);
    const a = await h.request('', {
      connection: connection('profile-a'),
      name: 'QA entry fixture',
      workerSaves: 2,
    });
    const route = '/' + a.code;
    const b = await h.request(route + '/join', {
      connection: connection('profile-b'),
      name: 'QA observer',
      workerSaves: 2,
    });
    assert.equal(a.playerName, 'QA entry fixture');
    assert.equal(b.playerName, 'QA observer');
    await h.request(route + '/pulse', { pose: { x: 3744, y: 14, z: 3744 } }, a);
    await h.request(route + '/pulse', { pose: { x: 3750, y: 14, z: 3744 } }, b);
    const lease = await h.request(route + '/begin', { region: 'home' }, a);
    const save = await h.request(
      route + '/commit',
      {
        region: 'home',
        base: lease.revision,
        fence: lease.fence,
        requestId: 'profile-save-fixture',
        patches: [
          patch('profile-site', { id: 'profile-site', owner: a.playerId }),
          {
            db: 'game-inventory',
            store: 'player-inventories',
            key: a.playerId,
            value: [{ id: 'iron', quantity: 12 }],
          },
        ],
      },
      a
    );
    assert.equal(save.status, 200);
    const before = await h.request(route + '/state?after=0', undefined, a);
    const renamed = await h.request(
      route + '/profile',
      { name: 'QA harbor fixture', id: b.playerId },
      a
    );
    assert.deepEqual(renamed, { status: 200, id: a.playerId, name: 'QA harbor fixture' });
    const presence = await h.request(route + '/pulse', {}, b);
    assert.equal(presence.peers.find((p) => p.id === a.playerId).name, 'QA harbor fixture');
    assert.deepEqual(await h.request(route + '/state?after=0', undefined, a), before);
    for (const name of ['', 'x'.repeat(25), 'bad\nname', 'edge\t', 'bad\u0085name', 1])
      assert.equal((await h.request(route + '/profile', { name }, a)).status, 400);
    assert.deepEqual(
      await h.request(route + '/profile', { name: 'QA harbor fixture' }, a),
      renamed
    );
    const resumed = await h.request(route + '/join', {
      token: a.token,
      connection: connection('profile-resume'),
      name: 'Ignored join label',
      workerSaves: 2,
    });
    assert.equal(resumed.playerId, a.playerId);
    assert.equal(resumed.token, a.token);
    assert.equal(resumed.name, a.name);
    assert.equal(resumed.playerName, 'QA harbor fixture');
    assert.equal((await h.request(route + '/profile', { name: 'Stale overwrite' }, a)).status, 401);
    const other = await h.request(route + '/join', {
      token: b.token,
      connection: connection('observer-resume'),
      workerSaves: 2,
    });
    assert.equal(other.playerName, 'QA observer');
    await h.close();
    h = await host(file);
    const reopened = await h.request(route + '/join', {
      token: a.token,
      connection: connection('profile-restart'),
      workerSaves: 2,
    });
    assert.equal(reopened.playerName, 'QA harbor fixture');
    assert.equal(reopened.playerId, a.playerId);
    assert.deepEqual(await h.request(route + '/state?after=0', undefined, reopened), before);
  } finally {
    await h.close();
    await rm(dir, { recursive: true, force: true });
  }
});
