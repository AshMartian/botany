import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { createColonies } from '../../src/server/colonies.mjs';
async function host(file, now) {
  const colonies = createColonies({ filename: file, now });
  const server = createServer((req, res) => void colonies.handle(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/colonies`;
  const send = async (action, input, p) => {
    const response = await fetch(
      base + (p ? `/${p.code}/` : action ? '/' : '') + action.replace(/^\//, ''),
      {
        method: input === undefined ? 'GET' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(p ? { Authorization: 'Bearer ' + p.token, 'X-Colony-Connection': p.connection } : {}),
        },
        body: input === undefined ? undefined : JSON.stringify(input),
      }
    );
    return { status: response.status, ...(await response.json()) };
  };
  return {
    send,
    base,
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      colonies.close();
    },
  };
}
const connection = () => crypto.randomUUID();
const msg = (text, channel = 'global', target) => ({
  requestId: crypto.randomUUID(),
  channel,
  text,
  target,
});
const pose = (x) => ({ ready: true, visible: true, pose: { x, y: 20, z: 100, yaw: 0 } });
test('room chat is durable, private, deduplicated and bounded; appearance resumes', async () => {
  const dir = await mkdtemp('/mnt/TeeBee/agent-sandboxes/social-test-');
  let time = 100000,
    h = await host(path.join(dir, 'room.sqlite'), () => time);
  try {
    const a = await h.send('', { connection: connection(), name: 'A' });
    const join = async (name) => h.send(`${a.code}/join`, { connection: connection(), name });
    const b = await join('B'),
      c = await join('C');
    await h.send('pulse', pose(100), a);
    await h.send('pulse', pose(110), b);
    await h.send('pulse', pose(600), c);
    const dm = msg('private', 'dm', b.playerId),
      reply = await h.send('chat', dm, a);
    assert.equal(reply.status, 200);
    assert.equal((await h.send('chat', dm, a)).id, reply.id);
    assert.equal((await h.send('chat', { ...dm, text: 'changed' }, a)).status, 409);
    assert.equal((await h.send('social', undefined, b)).messages.length, 1);
    assert.equal((await h.send('social', undefined, c)).messages.length, 0);
    time += 1000;
    assert.equal((await h.send('chat', msg('nearby', 'local'), a)).status, 200);
    await h.send('pulse', pose(120), c);
    assert.equal(
      (await h.send('social', undefined, c)).messages.length,
      0,
      'later arrival must not gain local history'
    );
    time += 1000;
    await h.send('chat', msg('<script>plain text</script>'), a);
    const look = { paint: '#ec6245', width: 110, helmet: 'Dome' };
    await h.send('appearance', { appearance: look }, a);
    assert.equal(
      (await h.send('appearance', { appearance: { url: 'https://bad.example/asset' } }, a)).status,
      400
    );
    await h.close();
    h = await host(path.join(dir, 'room.sqlite'), () => time);
    const resumed = await h.send(`${a.code}/join`, { connection: connection(), token: a.token });
    const social = await h.send('social', undefined, resumed);
    assert.equal(social.messages.length, 3);
    assert.deepEqual(social.players[0].appearance, look);
    const bystander = await h.send(`${a.code}/join`, { connection: connection(), token: c.token });
    assert.deepEqual(
      (await h.send('social', undefined, bystander)).messages.map((m) => m.text),
      ['<script>plain text</script>']
    );
    for (let i = 0; i < 205; i++) {
      time += 1000;
      await h.send('pulse', pose(100), resumed);
      assert.equal((await h.send('chat', msg('bounded ' + i), resumed)).status, 200);
    }
    assert.equal((await h.send('social', undefined, resumed)).messages.length, 200);
    const last = await h.send('chat', msg('rate'), resumed);
    assert.equal(last.status, 429);
    assert.equal((await h.send('chat', msg('x\ncontrol'), resumed)).status, 400);
  } finally {
    await h.close();
    await rm(dir, { recursive: true, force: true });
  }
});
test('spatial crossings notify departures; emotes cancel on movement and idle has no simulator', async () => {
  const h = await host(':memory:');
  const abort = new AbortController();
  const deadline = setTimeout(() => abort.abort(), 15000);
  try {
    const a = await h.send('', { connection: connection(), name: 'A' }),
      b = await h.send(`${a.code}/join`, { connection: connection(), name: 'B' });
    await h.send('pulse', pose(100), a);
    await h.send('pulse', pose(110), b);
    const stream = await fetch(`${h.base}/${b.code}/events`, {
      headers: { Authorization: 'Bearer ' + b.token, 'X-Colony-Connection': b.connection },
      signal: abort.signal,
    });
    const reader = stream.body.getReader(),
      decoder = new TextDecoder();
    let text = '';
    const readUntil = async (needle) => {
      while (!text.includes(needle)) {
        const chunk = await reader.read();
        if (chunk.done) throw Error('closed');
        text += decoder.decode(chunk.value);
      }
    };
    assert.equal((await h.send('emote', { id: 'sit' }, a)).status, 200);
    await readUntil('"id":"sit"');
    assert.equal((await h.send('emote', { id: 'arbitrary' }, a)).status, 400);
    await h.send('pulse', pose(500), a);
    await readUntil(`"type":"depart","id":"${a.playerId}"`);
    assert(text.includes('"emote":null'));
    const nearby = await h.send('pulse', pose(110), b);
    assert.equal(nearby.peers.length, 0);
    assert.equal(nearby.activity.length, 2);
    await h.send('leave', {}, a);
    await h.send('leave', {}, b);
    const health = await h.send('/health');
    assert.equal(health.activity.simulators, 0);
    assert.equal(health.activity.peers, 0);
    assert.equal(health.metrics.entityTicks, 0);
  } finally {
    clearTimeout(deadline);
    abort.abort();
    await h.close();
  }
});

test('scoped simulation cannot fall back to an older whole-world client after restart', async () => {
  const dir = await mkdtemp('/mnt/TeeBee/agent-sandboxes/activity-fence-');
  const filename = path.join(dir, 'room.sqlite');
  let h = await host(filename);
  try {
    const old = await h.send('', { connection: connection(), workerSaves: 2 }),
      route = old.code;
    assert.equal((await h.send('pulse', pose(100), old)).simulator, old.playerId);
    const scoped = await h.send(`${route}/join`, {
      connection: connection(),
      workerSaves: 2,
      localActivity: 1,
    });
    assert.equal((await h.send('pulse', pose(100), old)).simulator, null);
    assert.equal((await h.send('pulse', pose(110), scoped)).simulator, scoped.playerId);
    await h.send('leave', {}, scoped);
    assert.equal((await h.send('pulse', pose(100), old)).simulator, null);
    await h.close();
    h = await host(filename);
    const resumed = await h.send(`${route}/join`, {
      token: old.token,
      connection: connection(),
      workerSaves: 2,
    });
    assert.equal((await h.send('pulse', pose(100), resumed)).simulator, null);
    assert.equal(
      (await h.send('begin', { region: 'home', after: 0, kind: 'tick' }, resumed)).status,
      423
    );
  } finally {
    await h.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('empty room caches stay bounded without discarding durable worlds', async () => {
  const h = await host(':memory:');
  let first;
  try {
    for (let i = 0; i < 132; i++) {
      const room = await h.send('', { connection: connection() });
      first ??= room;
      await h.send('leave', {}, room);
    }
    assert((await h.send('/health')).activity.rooms <= 128);
    const resumed = await h.send(`${first.code}/join`, {
      token: first.token,
      connection: connection(),
    });
    assert.equal(resumed.playerId, first.playerId);
  } finally {
    await h.close();
  }
});
