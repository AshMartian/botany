import { presenceDistance } from '../services/shared/SpatialPresence.mjs';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { colonySocial } from './colony-social.mjs';

const REGION = 'home';
const allowed = new Map([
  ['game-inventory', new Set(['player-inventories', 'polar-deposits'])],
  ['game-buildings', new Set(['placed-structures'])],
  ['game-terrain', new Set(['terrain-chunks'])],
  ['local', new Set(['state'])],
]);
const colonyKeys = ['terraform-production-v1', 'terraform-construction-payments-v1'];
// The worker only materializes this player's own pack and private records.
// Wire keys remain stable across reconnects. A host never accepts a foreign prefix.
function visibleTo(patch, player) {
  if (patch.store === 'player-inventories')
    return colonyKeys.includes(patch.key) || patch.key === player.id;
  if (patch.store === 'game-json' || patch.store === 'terrain-metadata')
    return (
      (patch.store === 'game-json' && patch.key === 'polar-revision-v1') ||
      (typeof patch.key === 'string' && patch.key.startsWith(player.id + '/'))
    );
  return true;
}
function workerRecord(patch, player) {
  if (!visibleTo(patch, player)) return false;
  if (patch.db === 'game-terrain' && patch.store === 'terrain-metadata') {
    if (patch.key === player.id + '/last-shovel') return true;
    return (
      patch.key === player.id + '/last-pioneer-crash' &&
      (patch.delete === true ||
        (typeof patch.value === 'string' && /^[\w-]{1,120}$/.test(patch.value)))
    );
  }
  if (patch.db === 'game-inventory' && patch.store === 'game-json') {
    const key = patch.key.slice(player.id.length + 1);
    if (key === 'legacy-import-complete-v1') return !patch.delete && patch.value === 'true';
    return (
      patch.key === 'polar-revision-v1' ||
      [
        'terraform-personal-starship-v1',
        'terraform-pioneer-wrecks-v1',
        'terraform-navigation-v1',
        'terraform-objectives-v1',
        'terraform-objectives-v1-active',
        'playerGlobalPosition',
        'completedLevelsIds',
        'lastCompletedLevelsId',
        'inventory-revision:' + player.id,
        'pending-shovel',
      ].includes(key) ||
      key.startsWith('replicator:recipe:') ||
      key.startsWith('terraform.storage.slots.v1.')
    );
  }
  return allowed.get(patch.db)?.has(patch.store);
}
const digest = (token) => createHash('sha256').update(token).digest('hex');
const secret = () => randomBytes(24).toString('base64url');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

/** No entity loop: SQLite transactions and active connection events are the only work. */
export function createColonies({ filename, now = Date.now, maxPeers = 32 } = {}) {
  filename ??=
    process.env.TERRAFORM_COLONY_DB ||
    path.join(homedir(), '.local/share/terraform-colonies/colonies.sqlite');
  if (filename !== ':memory:') mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS rooms(code TEXT PRIMARY KEY, name TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0, fence INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS players(room TEXT, token TEXT, id TEXT, name TEXT, PRIMARY KEY(room,token));
    CREATE TABLE IF NOT EXISTS records(room TEXT, database_name TEXT, store_name TEXT, record_key TEXT, value TEXT, PRIMARY KEY(room,database_name,store_name,record_key));
    CREATE TABLE IF NOT EXISTS changes(room TEXT, revision INTEGER, patches TEXT, PRIMARY KEY(room,revision));
    CREATE TABLE IF NOT EXISTS worker_rooms(room TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS activity_rooms(room TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS worker_receipts(room TEXT, request_id TEXT, player TEXT, revision INTEGER, payload TEXT, PRIMARY KEY(room,request_id));
    CREATE INDEX IF NOT EXISTS worker_receipts_by_room ON worker_receipts(room);
    CREATE TABLE IF NOT EXISTS receipts(room TEXT, request_id TEXT, player TEXT, revision INTEGER, PRIMARY KEY(room,request_id));`);
  const sql = (query) => db.prepare(query);
  const rooms = new Map();
  const social = colonySocial(db, now, emit);
  const metrics = {
    commits: 0,
    changedRecords: 0,
    poseMessages: 0,
    leaseClaims: 0,
    conflicts: 0,
    entityTicks: 0,
    commitMilliseconds: 0,
  };
  const roomRow = sql('SELECT * FROM rooms WHERE code=?');
  const recordRows = sql(
    'SELECT database_name AS db,store_name AS store,record_key AS key,value FROM records WHERE room=?'
  );
  const recordGet = sql(
    'SELECT value FROM records WHERE room=? AND database_name=? AND store_name=? AND record_key=?'
  );
  const put = sql('INSERT OR REPLACE INTO records VALUES(?,?,?,?,?)');
  const del = sql(
    'DELETE FROM records WHERE room=? AND database_name=? AND store_name=? AND record_key=?'
  );
  const receipt = sql('SELECT player,revision FROM receipts WHERE room=? AND request_id=?');
  // Index entries for a room are ordered by rowid. Several no-op commands
  // can share one revision, so prune in insertion order, inside the commit.
  const pruneWorkerReceipts = sql(`DELETE FROM worker_receipts WHERE room=? AND rowid < (
    SELECT rowid FROM worker_receipts WHERE room=? ORDER BY rowid DESC LIMIT 1 OFFSET 4095
  )`);
  const journal = sql(
    'SELECT revision,patches FROM changes WHERE room=? AND revision>? ORDER BY revision'
  );
  const transaction = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* SQLite can roll back automatically on an I/O failure. */
      }
      throw error;
    }
  };
  function room(code) {
    if (!/^[A-Z2-9]{8}$/.test(code ?? '')) throw fail('Colony not found.', 404);
    const row = roomRow.get(code);
    if (!row) throw fail('Colony not found.', 404);
    if (!rooms.has(code)) {
      // Durable rows stay in SQLite. Bound empty process-local room caches;
      // cleanup is event-driven and never evicts connected clients or writers.
      if (rooms.size >= 128)
        for (const [key, cached] of rooms) {
          expire(cached);
          if (!cached.peers.size && !cached.writer && !cached.waiters.length) rooms.delete(key);
          if (rooms.size < 128) break;
        }
      rooms.set(code, {
        code,
        upgraded: !!sql('SELECT 1 FROM worker_rooms WHERE room=?').get(code),
        activityScoped: !!sql('SELECT 1 FROM activity_rooms WHERE room=?').get(code),
        peers: new Map(),
        writer: null,
        simulator: null,
        waiters: [],
      });
    }
    return rooms.get(code);
  }
  function removePeer(r, peer) {
    if (r.peers.get(peer.id) !== peer) return;
    r.peers.delete(peer.id);
    if (r.simulator?.id === peer.id) r.simulator = null;
    if (r.writer?.id === peer.id) releaseWriter(r);
    for (const other of r.peers.values()) emit(other, { type: 'depart', id: peer.id });
    peer.stream?.end();
    social.broadcastRoster(r);
  }
  function expire(r) {
    for (const peer of r.peers.values()) if (now() - peer.seen > 15_000) removePeer(r, peer);
    if (r.writer?.until <= now()) releaseWriter(r);
    if (r.simulator?.until <= now()) r.simulator = null;
  }
  function emit(peer, message) {
    if (!peer.stream || peer.stream.destroyed) return;
    // Disconnect a stalled subscriber. It can recover from the durable change log.
    if (peer.stream.writableLength > 2 * 1024 * 1024) return peer.stream.destroy();
    peer.stream.write('data: ' + JSON.stringify({ ...message, serverTime: now() }) + '\n\n');
  }
  function publicPeer(p) {
    if (p.emote && p.emote.at + p.emote.duration < now()) p.emote = null;
    return { id: p.id, name: p.name, pose: p.pose, emote: p.emote };
  }
  function nearby(r, peer) {
    if (!peer.pose) return [];
    return [...r.peers.values()].filter(
      (p) => p !== peer && p.pose && presenceDistance(p.pose, peer.pose) <= 192
    );
  }

  function changes(r, after = 0, player) {
    const row = roomRow.get(r.code);
    if (!Number.isInteger(after) || after < 0 || after > row.revision)
      throw fail('Invalid colony revision.');
    const filter = (patch) => !r.upgraded || visibleTo(patch, player);
    const rows = after === 0 ? [] : journal.all(r.code, after);
    if (after === 0 || (row.revision > after && rows[0]?.revision !== after + 1)) {
      return {
        revision: row.revision,
        reset: true,
        patches: recordRows
          .all(r.code)
          .map((p) => ({ ...p, key: JSON.parse(p.key), value: JSON.parse(p.value) }))
          .filter(filter),
      };
    }
    return {
      revision: row.revision,
      reset: false,
      patches: rows.flatMap((p) => JSON.parse(p.patches)).filter(filter),
    };
  }
  function join(code, { token, name = 'Explorer', connection, workerSaves, localActivity } = {}) {
    const r = room(code);
    expire(r);
    if (!/^[\w-]{12,80}$/.test(connection ?? '')) throw fail('A client connection is required.');
    if (r.upgraded && workerSaves !== 2) throw fail('Update the game to join this colony.', 426);
    name = String(name).trim().slice(0, 24) || 'Explorer';
    let player =
      token && sql('SELECT * FROM players WHERE room=? AND token=?').get(code, digest(token));
    if (!player) {
      if (token) throw fail('This player could not be resumed.', 401);
      if (r.peers.size >= maxPeers) throw fail('This colony is full. Try again later.', 409);
      token = secret();
      player = { id: 'crew_' + randomBytes(12).toString('hex'), name };
      sql('INSERT INTO players VALUES(?,?,?,?)').run(code, digest(token), player.id, name);
    }
    const prior = r.peers.get(player.id);
    if (!prior && r.peers.size >= maxPeers)
      throw fail('This colony is full. Try again later.', 409);
    if (workerSaves === 2 && !r.upgraded) {
      // A single host owns leases. Drain queued v1 claims before releasing a v1 writer.
      sql('INSERT INTO worker_rooms VALUES(?)').run(code);
      r.upgraded = true;
      for (const waiter of [...r.waiters]) waiter.cancel();
      for (const old of r.peers.values()) removePeer(r, old);
    }
    if (localActivity === 1 && !r.activityScoped) {
      sql('INSERT OR IGNORE INTO activity_rooms VALUES(?)').run(code);
      r.activityScoped = true;
      r.simulator = null;
      if (r.writer?.simulation) releaseWriter(r);
    }
    if (prior) removePeer(r, prior);
    const peer = {
      id: player.id,
      name: player.name,
      connection,
      localActivity,
      token: digest(token),
      seen: now(),
      pose: null,
      stream: null,
    };
    peer.appearance = social.load(r, peer);
    r.peers.set(peer.id, peer);
    social.broadcastRoster(r);
    const slot = parseInt(peer.id.slice(-4), 16) % 32;
    return {
      code,
      name: roomRow.get(code).name,
      playerName: peer.name,
      playerId: peer.id,
      token,
      connection,
      region: REGION,
      localActivity: 1,
      social: 1,
      home: { x: 3744, z: 3744 },
      spawn: { x: 3744 + ((slot % 6) - 2.5) * 2.2, z: 3744 + (Math.floor(slot / 6) - 2.5) * 2.2 },
      ...(r.upgraded ? { workerSaves: 2 } : changes(r, 0)),
    };
  }
  function auth(code, token, connection) {
    const r = room(code);
    expire(r);
    const p = [...r.peers.values()].find(
      (p) => p.token === digest(token ?? '') && p.connection === connection
    );
    if (!p) throw fail('Reconnect to this colony to continue.', 401);
    p.seen = now();
    return [r, p];
  }
  function create(input = {}) {
    let code;
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    do {
      code = [...randomBytes(8)].map((n) => alphabet[n % alphabet.length]).join('');
    } while (roomRow.get(code));
    transaction(() => {
      sql('INSERT INTO rooms(code,name) VALUES(?,?)').run(
        code,
        String(input.name || 'Shared colony')
          .trim()
          .slice(0, 40)
      );
      put.run(
        code,
        'local',
        'state',
        JSON.stringify('terraform-colony-v1'),
        JSON.stringify({ waterFrame: { version: 1, origin: { x: 3744, z: 3744 } } })
      );
    });
    return join(code, input);
  }
  function rename(r, p, input) {
    const raw = input?.name;
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (!name || name.length > 24 || /\p{Cc}/u.test(raw))
      throw fail('Enter 1–24 characters without line breaks or tabs.');
    if (name !== p.name) {
      sql('UPDATE players SET name=? WHERE room=? AND token=?').run(name, r.code, p.token);
      p.name = name;
      social.broadcastRoster(r);
      for (const other of nearby(r, p)) emit(other, { type: 'pose', peer: publicPeer(p) });
    }
    return { id: p.id, name: p.name };
  }
  function pulse(r, p, input) {
    if (input.pose) {
      const { x, y, z, yaw = 0, chart = 'raster' } = input.pose;
      if (
        ![x, y, z, yaw].every(Number.isFinite) ||
        !['raster', 'north', 'south'].includes(chart) ||
        Math.abs(x) > 40_000 ||
        Math.abs(z) > 20_000 ||
        Math.abs(y) > 100_000
      )
        throw fail('Invalid player position.');
      const next = { x, y, z, yaw, chart };
      if (p.emote && p.pose && Math.hypot(x - p.pose.x, y - p.pose.y, z - p.pose.z) > 0.08) {
        p.emote = null;
        for (const other of [p, ...nearby(r, p)])
          emit(other, { type: 'emote', player: p.id, emote: null });
      }
      const previous = nearby(r, p);
      const moved =
        !p.pose ||
        Math.hypot(x - p.pose.x, y - p.pose.y, z - p.pose.z) > 0.015 ||
        Math.abs(yaw - p.pose.yaw) > 0.015;
      p.pose = next;
      if (moved) {
        const current = nearby(r, p);
        for (const other of previous)
          if (!current.includes(other)) {
            emit(other, { type: 'depart', id: p.id });
            emit(p, { type: 'depart', id: other.id });
          }
        for (const other of current)
          if (!previous.includes(other)) emit(p, { type: 'pose', peer: publicPeer(other) });
        metrics.poseMessages++;
        for (const other of nearby(r, p)) emit(other, { type: 'pose', peer: publicPeer(p) });
      }
    }
    p.active = !!(input.ready && input.visible);
    if (input.ready && input.visible && (!r.activityScoped || p.localActivity === 1)) {
      if (!r.simulator) r.simulator = { id: p.id, until: now() + 4000 };
      else if (r.simulator.id === p.id) r.simulator.until = now() + 4000;
    } else if (r.simulator?.id === p.id) r.simulator = null;
    if (r.writer?.id === p.id) r.writer.until = Math.min(now() + 15_000, r.writer.hardUntil);
    return {
      serverTime: now(),
      simulator: r.simulator?.id ?? null,
      peers: nearby(r, p).map(publicPeer),
      revision: roomRow.get(r.code).revision,
      activity: [...r.peers.values()]
        .filter((q) => q.active && q.pose)
        .map((q) => ({ id: q.id, ...q.pose })),
    };
  }
  function releaseWriter(r) {
    r.writer = null;
    while (!r.writer && r.waiters.length) r.waiters.shift().grant();
  }
  function claim(r, p, input) {
    if (r.peers.get(p.id) !== p) throw fail('Reconnect to this colony to continue.', 401);
    const update = changes(r, input.after ?? 0, p);
    const fence = transaction(() => {
      sql('UPDATE rooms SET fence=fence+1 WHERE code=?').run(r.code);
      return roomRow.get(r.code).fence;
    });
    r.writer = {
      id: p.id,
      connection: p.connection,
      fence,
      until: now() + 15_000,
      simulation: input.kind === 'tick' ? r.simulator : null,
      hardUntil: now() + 30_000,
    };
    metrics.leaseClaims++;
    return { fence, ...update };
  }
  function begin(r, p, input, res) {
    if (input.region !== REGION) throw fail('This colony region is not available.');
    if (input.kind === 'tick' && r.simulator?.id !== p.id)
      throw fail('Another player is advancing this colony.', 423);
    if (!r.writer) return claim(r, p, input);
    metrics.conflicts++;
    if (!input.wait || input.kind === 'tick') throw fail('Another colony action is saving.', 423);
    if (r.waiters.length >= maxPeers || r.waiters.some((w) => w.player === p.id))
      throw fail('Another colony action is saving.', 423);
    // Wait on commit/release events, not repeated polling or an entity loop.
    return new Promise((resolve, reject) => {
      const finish = () => {
        clearTimeout(timer);
        res.off('close', cancel);
      };
      const cancel = () => {
        const index = r.waiters.indexOf(waiter);
        if (index < 0) return;
        r.waiters.splice(index, 1);
        finish();
        reject(fail('The colony is busy. Retry your action.', 423));
      };
      const waiter = {
        player: p.id,
        grant() {
          finish();
          try {
            resolve(claim(r, p, input));
          } catch (error) {
            reject(error);
          }
        },
        cancel,
      };
      const timer = setTimeout(cancel, 5000);
      res.once('close', cancel);
      r.waiters.push(waiter);
    });
  }
  function commit(r, p, input, payload) {
    if (!/^[\w-]{12,100}$/.test(input.requestId ?? ''))
      throw fail('A unique command receipt is required.');
    if (r.upgraded) {
      const saved = sql('SELECT * FROM worker_receipts WHERE room=? AND request_id=?').get(
        r.code,
        input.requestId
      );
      if (saved) {
        if (saved.player !== p.id || saved.payload !== payload)
          throw fail('Command receipt mismatch.', 409);
        return { revision: saved.revision, requestId: input.requestId, replay: true };
      }
      if (input.region !== REGION) throw fail('Invalid colony region.');
    }
    const prior = receipt.get(r.code, input.requestId);
    if (prior) {
      if (r.upgraded || prior.player !== p.id)
        throw fail('Command receipt belongs to another player.', 409);
      return { revision: prior.revision, replay: true };
    }
    const writer = r.writer;
    if (
      !writer ||
      writer.id !== p.id ||
      writer.connection !== p.connection ||
      writer.fence !== input.fence ||
      (r.upgraded &&
        writer.simulation &&
        (writer.simulation !== r.simulator || writer.simulation.until <= now())) ||
      writer.until <= now()
    )
      throw fail('Colony write ownership expired. Reconnect and retry.', 409);
    if (input.base !== roomRow.get(r.code).revision)
      throw fail('Colony state changed. Refresh and retry.', 409);
    if (!Array.isArray(input.patches) || input.patches.length > 512)
      throw fail('Invalid colony changes.');
    const patches = [],
      seenKeys = new Set();
    for (const patch of input.patches) {
      if (
        !patch ||
        !(r.upgraded ? workerRecord(patch, p) : allowed.get(patch.db)?.has(patch.store)) ||
        !['string', 'number'].includes(typeof patch.key) ||
        String(patch.key).length > 180
      )
        throw fail('Invalid colony record.');
      if (
        patch.db === 'local' &&
        !/^terraform-(colony|quests?|experience|playtest|guidance)/.test(String(patch.key))
      )
        throw fail('This browser setting is not shared.');
      const identity = JSON.stringify([patch.db, patch.store, patch.key]);
      if (seenKeys.has(identity)) throw fail('Duplicate colony record.');
      seenKeys.add(identity);
      const key = JSON.stringify(patch.key),
        value = patch.delete ? null : JSON.stringify(patch.value);
      if (!patch.delete && (value === undefined || value.length > 4 * 1024 * 1024))
        throw fail('Colony record is too large.');
      const before = recordGet.get(r.code, patch.db, patch.store, key);
      if ((patch.delete && before) || (!patch.delete && before?.value !== value))
        patches.push({ ...patch, encodedKey: key, encodedValue: value });
    }
    const started = performance.now();
    const revision = transaction(() => {
      let revision = input.base;
      if (patches.length) {
        revision++;
        for (const patch of patches) {
          if (patch.delete) del.run(r.code, patch.db, patch.store, patch.encodedKey);
          else put.run(r.code, patch.db, patch.store, patch.encodedKey, patch.encodedValue);
        }
        sql('UPDATE rooms SET revision=? WHERE code=?').run(revision, r.code);
        const clean = patches.map(({ encodedKey, encodedValue, ...p }) => p);
        sql('INSERT INTO changes VALUES(?,?,?)').run(r.code, revision, JSON.stringify(clean));
        sql('DELETE FROM changes WHERE room=? AND revision<?').run(r.code, revision - 256);
      }
      if (r.upgraded) {
        sql('INSERT INTO worker_receipts VALUES(?,?,?,?,?)').run(
          r.code,
          input.requestId,
          p.id,
          revision,
          payload
        );
        pruneWorkerReceipts.run(r.code, r.code);
        return revision;
      }
      sql('INSERT INTO receipts VALUES(?,?,?,?)').run(r.code, input.requestId, p.id, revision);
      sql(
        'DELETE FROM receipts WHERE room=? AND rowid NOT IN (SELECT rowid FROM receipts WHERE room=? ORDER BY rowid DESC LIMIT 1024)'
      ).run(r.code, r.code);
      return revision;
    });
    releaseWriter(r);
    metrics.commits++;
    metrics.changedRecords += patches.length;
    metrics.commitMilliseconds += performance.now() - started;
    if (patches.length)
      for (const peer of r.peers.values()) emit(peer, { type: 'changed', revision });
    return { revision, replay: false, ...(r.upgraded ? { requestId: input.requestId } : {}) };
  }
  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith('/api/colonies')) return false;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    try {
      if (req.method === 'GET' && url.pathname === '/api/colonies/health') {
        for (const r of rooms.values()) expire(r);
        send(200, {
          ok: true,
          protocol: 1,
          workerSaves: 2,
          playerNames: 1,
          social: 1,
          localActivity: 1,
          maxPeers,
          activity: {
            rooms: rooms.size,
            peers: [...rooms.values()].reduce((n, r) => n + r.peers.size, 0),
            simulators: [...rooms.values()].filter((r) => r.simulator).length,
          },
          metrics,
        });
        return true;
      }
      const match =
        /^\/api\/colonies(?:\/([A-Z2-9]{8})\/(join|state|pulse|profile|social|appearance|chat|emote|begin|commit|release|events|leave))?$/.exec(
          url.pathname
        );
      if (!match) throw fail('Colony endpoint not found.', 404);
      const code = match[1],
        action = match[2];
      let input = {},
        payload;
      if (req.method === 'POST') {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 8 * 1024 * 1024) throw fail('Colony request is too large.', 413);
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks);
        if (action === 'commit') payload = digest(body);
        input = JSON.parse(body.toString() || '{}');
      }
      if (!code && req.method === 'POST') {
        send(201, create(input));
        return true;
      }
      if (action === 'join' && req.method === 'POST') {
        send(200, join(code, input));
        return true;
      }
      const [r, p] = auth(
        code,
        req.headers.authorization?.replace(/^Bearer /, ''),
        req.headers['x-colony-connection']
      );
      if (action === 'state' && req.method === 'GET')
        send(200, changes(r, Number(url.searchParams.get('after') ?? 0), p));
      else if (action === 'pulse' && req.method === 'POST') send(200, pulse(r, p, input));
      else if (action === 'social' && req.method === 'GET')
        send(200, { players: social.roster(r), messages: social.history(r, p) });
      else if (action === 'appearance' && req.method === 'POST')
        send(200, social.appearance(r, p, input));
      else if (action === 'chat' && req.method === 'POST')
        send(200, social.chat(r, p, input, nearby));
      else if (action === 'emote' && req.method === 'POST')
        send(200, social.emote(r, p, input, nearby));
      else if (action === 'profile' && req.method === 'POST') send(200, rename(r, p, input));
      else if (action === 'begin' && req.method === 'POST')
        send(200, await begin(r, p, input, res));
      else if (action === 'commit' && req.method === 'POST')
        send(200, commit(r, p, input, payload));
      else if (action === 'release' && req.method === 'POST') {
        if (r.writer?.id === p.id && r.writer?.fence === input.fence) releaseWriter(r);
        send(200, { ok: true });
      } else if (action === 'leave' && req.method === 'POST') {
        removePeer(r, p);
        send(200, { ok: true });
      } else if (action === 'events' && req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        p.stream?.end();
        p.stream = res;
        emit(p, { type: 'changed', revision: roomRow.get(code).revision });
        req.on('close', () => {
          if (p.stream === res) p.stream = null;
        });
      } else throw fail('Unsupported colony request.', 405);
    } catch (error) {
      // Only explicit protocol failures before SQL commit prove rejection.
      // I/O, COMMIT and post-commit notification failures are uncertain.
      if (!res.headersSent) {
        const status = error.status ?? (error instanceof SyntaxError ? 400 : 500);
        send(status, {
          error: status === 500 ? 'Colony service unavailable.' : error.message,
          ...(error.status ? { rejected: true } : {}),
        });
      } else res.end();
    }
    return true;
  }
  return {
    handle,
    metrics,
    close() {
      for (const r of rooms.values()) {
        for (const waiter of [...r.waiters]) waiter.cancel();
        for (const p of r.peers.values()) p.stream?.end();
      }
      db.close();
    },
  };
}
