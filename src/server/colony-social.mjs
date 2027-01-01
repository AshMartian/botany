import { randomUUID } from 'node:crypto';

const emotes = new Set(['wave', 'nod', 'dance', 'sit', 'moonwalk', 'cheer']);
const fail = (message, status = 400) => Object.assign(Error(message), { status });
/** Bounded social journal, separate from the colony revision and simulation lease. */
export function colonySocial(db, now, emit) {
  db.exec(`CREATE TABLE IF NOT EXISTS social_profiles(room TEXT, player TEXT, appearance TEXT, PRIMARY KEY(room,player));
    CREATE TABLE IF NOT EXISTS social_messages(seq INTEGER PRIMARY KEY AUTOINCREMENT, room TEXT, sender TEXT, request TEXT, payload TEXT, message TEXT, audience TEXT, UNIQUE(room,sender,request));
    CREATE INDEX IF NOT EXISTS social_messages_room ON social_messages(room,seq);
    CREATE TABLE IF NOT EXISTS social_receipts(room TEXT,sender TEXT,request TEXT,payload TEXT,message TEXT,PRIMARY KEY(room,sender,request));`);
  const profile = db.prepare('SELECT appearance FROM social_profiles WHERE room=? AND player=?');
  const rows = db.prepare('SELECT * FROM social_messages WHERE room=? ORDER BY seq DESC LIMIT 200');
  const roster = (r) =>
    [...r.peers.values()].map((p) => ({ id: p.id, name: p.name, appearance: p.appearance }));
  const visible = (row, p) => row.audience === null || JSON.parse(row.audience).includes(p.id);
  const history = (r, p) =>
    rows
      .all(r.code)
      .reverse()
      .filter((row) => visible(row, p))
      .map((row) => JSON.parse(row.message));
  function broadcastRoster(r) {
    const event = { type: 'roster', players: roster(r) };
    for (const peer of r.peers.values()) emit(peer, event);
  }
  function appearance(r, p, input) {
    const value = input.appearance;
    if (
      !value ||
      typeof value !== 'object' ||
      Array.isArray(value) ||
      JSON.stringify(value).length > 12000 ||
      Object.keys(value).length > 240
    )
      throw fail('Invalid robot appearance.');
    const clean = {};
    for (const [key, v] of Object.entries(value)) {
      if (
        !/^[a-zA-Z_]{1,40}$/.test(key) ||
        !(
          (typeof v === 'number' && Number.isFinite(v) && v >= -100 && v <= 200) ||
          (typeof v === 'string' && /^(#[0-9a-fA-F]{6}|[A-Za-z ]{0,24})$/.test(v))
        )
      )
        throw fail('Invalid robot appearance.');
      clean[key] = v;
    }
    const packed = JSON.stringify(clean);
    if (JSON.stringify(p.appearance) !== packed) {
      db.prepare('INSERT OR REPLACE INTO social_profiles VALUES(?,?,?)').run(r.code, p.id, packed);
      p.appearance = clean;
      broadcastRoster(r);
    }
    return { ok: true };
  }
  function chat(r, p, input, nearby) {
    const { requestId, channel, target } = input;
    let control;
    if (input.kind !== undefined) {
      if (
        input.kind !== 'agent-control' ||
        channel !== 'dm' ||
        !input.control ||
        typeof input.control !== 'object'
      )
        throw fail('Invalid agent request.');
      const action = input.control.action;
      if (action === 'set-goal') {
        const objective =
          typeof input.control.objective === 'string' ? input.control.objective.trim() : '';
        if (!objective || objective.length > 400 || /[\p{Cc}\p{Cf}]/u.test(objective))
          throw fail('Enter a goal of 1–400 characters on one line.');
        control = { action, objective };
      } else if (action === 'pause' || action === 'resume') control = { action };
      else throw fail('Unknown agent request.');
    }
    const text = control
      ? control.action === 'set-goal'
        ? control.objective
        : control.action + ' request'
      : typeof input.text === 'string'
        ? input.text.trim()
        : '';
    if (
      !/^[\w-]{12,100}$/.test(requestId ?? '') ||
      !['global', 'local', 'dm'].includes(channel) ||
      !text ||
      text.length > 400 ||
      /[\p{Cc}\p{Cf}]/u.test(text)
    )
      throw fail('Enter 1–400 characters on one line.');
    const payload = JSON.stringify({
      channel,
      target,
      text,
      ...(control ? { kind: 'agent-control', control } : {}),
    });
    const prior = db
      .prepare('SELECT * FROM social_receipts WHERE room=? AND sender=? AND request=?')
      .get(r.code, p.id, requestId);
    if (prior) {
      if (prior.payload !== payload) throw fail('Message receipt mismatch.', 409);
      return JSON.parse(prior.message);
    }
    if (now() - (p.lastChat ?? -Infinity) < 700)
      throw fail('Wait a moment before sending another message.', 429);
    const recipient = channel === 'dm' ? r.peers.get(target) : null;
    if (channel === 'dm' && (!recipient || recipient === p))
      throw fail('Choose another online explorer.', 404);
    if (channel === 'local' && !p.pose) throw fail('Enter the world before using local chat.');
    const audience =
      channel === 'global' ? null : channel === 'dm' ? [p, recipient] : [p, ...nearby(r, p)];
    const message = {
      id: randomUUID(),
      at: now(),
      channel,
      sender: p.id,
      name: p.name,
      text,
      ...(control ? { kind: 'agent-control', control } : {}),
      ...(recipient ? { target: recipient.id, targetName: recipient.name } : {}),
    };
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        'INSERT INTO social_messages(room,sender,request,payload,message,audience) VALUES(?,?,?,?,?,?)'
      ).run(
        r.code,
        p.id,
        requestId,
        payload,
        JSON.stringify(message),
        audience ? JSON.stringify(audience.map((q) => q.id)) : null
      );
      db.prepare('INSERT INTO social_receipts VALUES(?,?,?,?,?)').run(
        r.code,
        p.id,
        requestId,
        payload,
        JSON.stringify(message)
      );
      db.prepare(
        'DELETE FROM social_receipts WHERE room=? AND rowid NOT IN (SELECT rowid FROM social_receipts WHERE room=? ORDER BY rowid DESC LIMIT 4096)'
      ).run(r.code, r.code);
      db.prepare(
        'DELETE FROM social_messages WHERE room=? AND seq NOT IN (SELECT seq FROM social_messages WHERE room=? ORDER BY seq DESC LIMIT 200)'
      ).run(r.code, r.code);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    p.lastChat = now();
    for (const other of audience ?? r.peers.values()) emit(other, { type: 'chat', message });
    return message;
  }
  function emote(r, p, input, nearby) {
    if (!emotes.has(input.id) && input.id !== null) throw fail('Unknown emote.');
    if (input.id !== null && now() - (p.lastEmote ?? -Infinity) < 600)
      throw fail('Wait a moment before another emote.', 429);
    if (input.id !== null) p.lastEmote = now();
    p.emote =
      input.id === null
        ? null
        : {
            id: input.id,
            serial: randomUUID(),
            at: now(),
            duration: input.id === 'sit' ? 30000 : 5000,
          };
    const event = { type: 'emote', player: p.id, emote: p.emote, serverTime: now() };
    for (const other of [p, ...nearby(r, p)]) emit(other, event);
    return event;
  }
  return {
    roster,
    history,
    broadcastRoster,
    appearance,
    chat,
    emote,
    load: (r, p) => {
      const row = profile.get(r.code, p.id);
      return row ? JSON.parse(row.appearance) : undefined;
    },
  };
}
