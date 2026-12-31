import { DatabaseSync } from 'node:sqlite';
import { randomBytes, createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';

const REGION = 'home';
const allowed = new Map([
  ['game-inventory', new Set(['player-inventories', 'polar-deposits'])],
  ['game-buildings', new Set(['placed-structures'])],
  ['game-terrain', new Set(['terrain-chunks'])],
  ['local', new Set(['state'])],
]);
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
    CREATE TABLE IF NOT EXISTS receipts(room TEXT, request_id TEXT, player TEXT, revision INTEGER, PRIMARY KEY(room,request_id));`);
  const sql = (query) => db.prepare(query);
  const rooms = new Map();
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
    if (!rooms.has(code))
      rooms.set(code, {
        code,
        peers: new Map(),
        buckets: new Map(),
        writer: null,
        simulator: null,
        waiters: [],
      });
    return rooms.get(code);
  }
  const cell = (p) => `${Math.floor(p.x / 128)},${Math.floor(p.z / 128)}`;
  function removePeer(r, peer) {
    if (r.peers.get(peer.id) !== peer) return;
    r.peers.delete(peer.id);
    r.buckets.get(peer.cell)?.delete(peer.id);
    if (r.simulator?.id === peer.id) r.simulator = null;
    if (r.writer?.id === peer.id) releaseWriter(r);
    for (const other of r.peers.values()) emit(other, { type: 'depart', id: peer.id });
    peer.stream?.end();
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
    peer.stream.write('data: ' + JSON.stringify(message) + '\n\n');
  }
  function publicPeer(p) {
    return { id: p.id, name: p.name, pose: p.pose };
  }
  function nearby(r, peer) {
    if (!peer.pose) return [];
    const cx = Math.floor(peer.pose.x / 128),
      cz = Math.floor(peer.pose.z / 128),
      result = [];
    for (let x = cx - 2; x <= cx + 2; x++)
      for (let z = cz - 2; z <= cz + 2; z++)
        for (const id of r.buckets.get(`${x},${z}`) ?? []) {
          const p = r.peers.get(id);
          if (
            p &&
            p !== peer &&
            p.pose &&
            Math.hypot(p.pose.x - peer.pose.x, p.pose.z - peer.pose.z) <= 192
          )
            result.push(p);
        }
    return result;
  }
  function changes(r, after = 0) {
    const row = roomRow.get(r.code);
    if (!Number.isInteger(after) || after < 0 || after > row.revision)
      throw fail('Invalid colony revision.');
    const rows = journal.all(r.code, after);
    if (after === 0 || (row.revision > after && rows[0]?.revision !== after + 1)) {
      return {
        revision: row.revision,
        reset: true,
        patches: recordRows
          .all(r.code)
          .map((p) => ({ ...p, key: JSON.parse(p.key), value: JSON.parse(p.value) })),
      };
    }
    return {
      revision: row.revision,
      reset: false,
      patches: rows.flatMap((p) => JSON.parse(p.patches)),
    };
  }
  function join(code, { token, name = 'Explorer', connection } = {}) {
    const r = room(code);
    expire(r);
    if (!/^[\w-]{12,80}$/.test(connection ?? '')) throw fail('A client connection is required.');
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
    if (prior) removePeer(r, prior);
    const peer = {
      id: player.id,
      name: player.name,
      connection,
      token: digest(token),
      seen: now(),
      pose: null,
      cell: null,
      stream: null,
    };
    r.peers.set(peer.id, peer);
    const slot = parseInt(peer.id.slice(-4), 16) % 32;
    return {
      code,
      name: roomRow.get(code).name,
      playerId: peer.id,
      token,
      connection,
      region: REGION,
      home: { x: 3744, z: 3744 },
      spawn: { x: 3744 + ((slot % 6) - 2.5) * 2.2, z: 3744 + (Math.floor(slot / 6) - 2.5) * 2.2 },
      ...changes(r, 0),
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
  function pulse(r, p, input) {
    if (input.pose) {
      const { x, y, z, yaw = 0 } = input.pose;
      if (
        ![x, y, z, yaw].every(Number.isFinite) ||
        Math.abs(x) > 40_000 ||
        Math.abs(z) > 20_000 ||
        Math.abs(y) > 100_000
      )
        throw fail('Invalid player position.');
      const next = { x, y, z, yaw };
      r.buckets.get(p.cell)?.delete(p.id);
      const moved =
        !p.pose ||
        Math.hypot(x - p.pose.x, y - p.pose.y, z - p.pose.z) > 0.015 ||
        Math.abs(yaw - p.pose.yaw) > 0.015;
      p.pose = next;
      p.cell = cell(next);
      if (!r.buckets.has(p.cell)) r.buckets.set(p.cell, new Set());
      r.buckets.get(p.cell).add(p.id);
      if (moved) {
        metrics.poseMessages++;
        for (const other of nearby(r, p)) emit(other, { type: 'pose', peer: publicPeer(p) });
      }
    }
    if (input.ready && input.visible) {
      if (!r.simulator || r.simulator.id === p.id) r.simulator = { id: p.id, until: now() + 4000 };
    } else if (r.simulator?.id === p.id) r.simulator = null;
    if (r.writer?.id === p.id) r.writer.until = Math.min(now() + 15_000, r.writer.hardUntil);
    return {
      simulator: r.simulator?.id ?? null,
      peers: nearby(r, p).map(publicPeer),
      revision: roomRow.get(r.code).revision,
    };
  }
  function releaseWriter(r) {
    r.writer = null;
    while (!r.writer && r.waiters.length) r.waiters.shift().grant();
  }
  function claim(r, p, input) {
    if (r.peers.get(p.id) !== p) throw fail('Reconnect to this colony to continue.', 401);
    const update = changes(r, input.after ?? 0);
    const fence = transaction(() => {
      sql('UPDATE rooms SET fence=fence+1 WHERE code=?').run(r.code);
      return roomRow.get(r.code).fence;
    });
    r.writer = {
      id: p.id,
      connection: p.connection,
      fence,
      until: now() + 15_000,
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
  function commit(r, p, input) {
    if (!/^[\w-]{12,100}$/.test(input.requestId ?? ''))
      throw fail('A unique command receipt is required.');
    const prior = receipt.get(r.code, input.requestId);
    if (prior) {
      if (prior.player !== p.id) throw fail('Command receipt belongs to another player.', 409);
      return { revision: prior.revision, replay: true };
    }
    const writer = r.writer;
    if (
      !writer ||
      writer.id !== p.id ||
      writer.connection !== p.connection ||
      writer.fence !== input.fence ||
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
        !allowed.get(patch.db)?.has(patch.store) ||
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
    return { revision, replay: false };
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
        send(200, { ok: true, protocol: 1, maxPeers, metrics });
        return true;
      }
      const match =
        /^\/api\/colonies(?:\/([A-Z2-9]{8})\/(join|state|pulse|begin|commit|release|events|leave))?$/.exec(
          url.pathname
        );
      if (!match) throw fail('Colony endpoint not found.', 404);
      const code = match[1],
        action = match[2];
      let input = {};
      if (req.method === 'POST') {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 8 * 1024 * 1024) throw fail('Colony request is too large.', 413);
          chunks.push(chunk);
        }
        input = JSON.parse(Buffer.concat(chunks).toString() || '{}');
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
        send(200, changes(r, Number(url.searchParams.get('after') ?? 0)));
      else if (action === 'pulse' && req.method === 'POST') send(200, pulse(r, p, input));
      else if (action === 'begin' && req.method === 'POST')
        send(200, await begin(r, p, input, res));
      else if (action === 'commit' && req.method === 'POST') send(200, commit(r, p, input));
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
      if (!res.headersSent) send(error.status ?? 400, { error: error.message });
      else res.end();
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
