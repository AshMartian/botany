import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeSocialSnapshot, compactSocialSnapshot, socialChatRequest, findSocialChatConfirmation,
  findSocialEmoteConfirmation, sendSocialChat, sendSocialEmote, readSocialSnapshot } from './social-ui.mjs';

const message = (extra = {}) => ({ id: 'm1', at: 10000, channel: 'local', sender: 'self', name: 'Me', text: 'hello', ...extra });
const snapshot = (extra = {}) => ({ self: 'self', players: [{ id: 'peer-full-id', name: 'Peer' }], messages: [], emote: null, ...extra });

test('snapshot bounds and whitelists fields; model view excludes all control envelopes', () => {
  const raw = snapshot({ secret: 'discard', players: Array.from({ length: 40 }, (_, i) => ({ id: `p${i}`, name: 'Peer', secret: {} })),
    messages: Array.from({ length: 210 }, (_, i) => message({ id: `m${i}`, secret: {}, kind: i >= 208 ? 'agent-control' : 'chat',
      control: { action: 'set-goal', objective: 'observe' } })),
    emote: { id: 'wave', serial: 1, at: 10000, duration: 1500, secret: {} } });
  const s = sanitizeSocialSnapshot(raw);
  assert.equal(s.ready, true);
  assert.equal(s.players.length, 32);
  assert.equal(s.messages.length, 200);
  assert.equal(s.messages[0].id, 'm10');
  assert.deepEqual(s.messages.at(-1).control, { action: 'set-goal', objective: 'observe' });
  assert.equal(JSON.stringify(s).includes('secret'), false);
  assert.equal(JSON.stringify(s).includes('never-copy'), false);
  for (const control of [{ action: 'pause', objective: 'unexpected' }, { action: 'pause', token: 'never-copy' },
    { action: 'set-goal', objective: 'x'.repeat(401) }]) {
    const invalid = sanitizeSocialSnapshot(snapshot({ messages: [message({ kind: 'agent-control', control })] }));
    assert.equal(Object.hasOwn(invalid.messages[0], 'control'), false);
  }
  const compact = compactSocialSnapshot(s);
  assert.equal(compact.messages.length, 8);
  assert.equal(compact.messages.at(-1).id, 'm207');
  assert.equal(JSON.stringify(compact).includes('control'), false);
  assert.equal(JSON.stringify(compact).includes('kind'), false);
  assert.deepEqual(compactSocialSnapshot(snapshot({ messages: [message({ kind: 'agent-control-ack' })] })).messages, []);
  assert.equal(sanitizeSocialSnapshot(snapshot({ self: null })).ready, false);
});

test('read bridge passes only its bounded explicit social fields', async () => {
  const prior = globalThis.window;
  globalThis.window = { __GAME_DEBUG__: { getState: () => ({ multiplayer: { social: snapshot({ credentials: 'never', messages: [message({ arbitrary: 'never' })] }) } }) } };
  try {
    const s = await readSocialSnapshot({ evaluate: (fn) => fn() });
    assert.equal(s.ready, true);
    assert.equal(JSON.stringify(s).includes('never'), false);
  } finally { if (prior === undefined) delete globalThis.window; else globalThis.window = prior; }
});

test('ordinary chat validates bounds, channels and full target tokens', () => {
  assert.deepEqual(socialChatRequest({ text: ' hello ' }), { channel: 'local', text: 'hello', command: '/local hello' });
  assert.equal(socialChatRequest({ channel: 'dm', target: 'peer-full-id', text: 'hi' }).command, '/w peer-full-id hi');
  assert.equal(socialChatRequest({ channel: 'global', text: 'x'.repeat(240) }).text.length, 240);
  for (const input of [{ text: '/w other injected' }, { text: 'hi\n/global injected' }, { text: 'hi\u0000there' },
    { text: 'hi\u2028there' }, { text: ' ' }, { text: 'x'.repeat(241) }, { text: 'hi', channel: 'admin' },
    { text: 'hi', channel: 'dm', target: 'partial name' }, { text: 'hi', target: 'peer-full-id' }])
    assert.throws(() => socialChatRequest(input));
});

test('confirmation requires a fresh exact own record, same identity and channel/target', () => {
  const before = sanitizeSocialSnapshot(snapshot({ messages: [message({ id: 'old' })] }));
  const request = socialChatRequest({ channel: 'dm', target: 'peer-full-id', text: 'hello' });
  const good = message({ id: 'new', channel: 'dm', target: 'peer-full-id' });
  assert.equal(findSocialChatConfirmation(before, sanitizeSocialSnapshot(snapshot({ messages: [good] })), request, 10000).id, 'new');
  for (const change of [{ id: 'old' }, { sender: 'peer-full-id' }, { text: 'other' }, { channel: 'global' },
    { target: 'different-peer' }, { at: 4000 }, { kind: 'agent-control' }]) {
    assert.equal(findSocialChatConfirmation(before, sanitizeSocialSnapshot(snapshot({ messages: [{ ...good, ...change }] })), request, 10000), null);
  }
  assert.equal(findSocialChatConfirmation(before, sanitizeSocialSnapshot(snapshot({ self: 'changed', messages: [good] })), request, 10000), null);
});

function harness({ draft = '', open = true, safe = true, enabled = true, onSend, onEmote, sleepFails = false } = {}) {
  const h = { state: snapshot(), draft, chatOpen: open, wheelOpen: false, sends: 0, emoteClicks: 0, fills: 0, closed: 0, keys: [], time: 10000 };
  const field = { isEnabled: async () => true, inputValue: async () => h.draft, fill: async (v) => { h.fills++; h.draft = v; } };
  const dialog = (name) => ({
    isVisible: async () => name === 'Colony chat' ? h.chatOpen : h.wheelOpen,
    waitFor: async () => { assert.equal(name === 'Colony chat' ? h.chatOpen : h.wheelOpen, true); },
    getByRole: (role, selector) => {
      assert.equal(selector.exact, true);
      if (role === 'textbox') { assert.equal(selector.name, 'Message'); return field; }
      if (selector.name === 'Close chat') return { click: async () => { h.closed++; h.chatOpen = false; } };
      if (selector.name === 'Send') return { isEnabled: async () => enabled, click: async () => { h.sends++; await onSend?.(h); } };
      assert.equal(name, 'Emotes');
      return { isEnabled: async () => enabled, click: async () => { h.emoteClicks++; h.emoteButton = selector.name; await onEmote?.(h); } };
    },
  });
  h.page = { getByRole: (role, selector) => { assert.equal(role, 'dialog'); assert.equal(selector.exact, true); return dialog(selector.name); },
    locator: (selector) => { assert.equal(selector, '#canvas'); return { focus: async () => {} }; },
    keyboard: { press: async (key) => { h.keys.push(key); if (key === 'Enter') h.chatOpen = true; else if (key === 'KeyH') h.wheelOpen = !h.wheelOpen; else assert.fail(key); } } };
  h.deps = { readSnapshot: async () => h.state, checkUi: async () => ({ safe, reason: 'Other UI is active.' }),
    now: () => h.time, sleep: async (ms) => { if (sleepFails) throw Error('closed'); h.time += ms; } };
  return h;
}

test('existing draft, unsafe UI, missing full roster ID and disabled Send are blocked without Send', async () => {
  for (const [config, input] of [[{ draft: 'human draft' }, { text: 'hello' }], [{ safe: false, open: false }, { text: 'hello' }],
    [{}, { channel: 'dm', target: 'peer', text: 'hello' }], [{ enabled: false }, { text: 'hello' }]]) {
    const h = harness(config);
    assert.equal((await sendSocialChat(h.page, input, h.deps)).status, 'blocked');
    assert.equal(h.sends, 0);
    assert.equal(h.closed, 0);
    if (config.draft) { assert.equal(h.draft, config.draft); assert.equal(h.fills, 0); }
    if (config.safe === false) assert.deepEqual(h.keys, []);
  }
});

test('native chat confirms server record once and closes only its own empty panel', async () => {
  const h = harness({ open: false, onSend: (h) => { h.state.messages.push(message({ id: 'fresh' })); h.draft = ''; } });
  const result = await sendSocialChat(h.page, { text: 'hello', timeoutMs: 100 }, h.deps);
  assert.equal(result.status, 'confirmed'); assert.equal(result.message.id, 'fresh');
  assert.equal(h.sends, 1); assert.deepEqual(h.keys, ['Enter']); assert.equal(h.closed, 1);
  const existing = harness({ onSend: (h) => { h.state.messages.push(message({ id: 'fresh' })); h.draft = ''; } });
  assert.equal((await sendSocialChat(existing.page, { text: 'hello' }, existing.deps)).status, 'confirmed');
  assert.equal(existing.closed, 0);
});

test('click failure is still confirmed by fresh record; missing echo and failed observation wait stay unknown', async () => {
  const delivered = harness({ onSend: (h) => { h.state.messages.push(message({ id: 'fresh' })); throw Error('transport interrupted'); } });
  assert.equal((await sendSocialChat(delivered.page, { text: 'hello', timeoutMs: 100 }, delivered.deps)).status, 'confirmed');
  for (const config of [{ onSend: () => { throw Error('uncertain click'); } }, { sleepFails: true },
    { onSend: (h) => h.state.messages.push(message({ id: 'foreign', sender: 'peer-full-id' })) }]) {
    const h = harness(config);
    assert.equal((await sendSocialChat(h.page, { text: 'hello', timeoutMs: 100 }, h.deps)).status, 'unknown');
    assert.equal(h.sends, 1); assert.equal(h.closed, 0);
  }
});

test('emote confirmation rejects unchanged serial, old timestamp, wrong id or changed identity', () => {
  const e = { id: 'wave', serial: 2, at: 10000, duration: 1500 };
  const before = sanitizeSocialSnapshot(snapshot({ emote: e }));
  for (const change of [{}, { serial: 3, at: 9999 }, { serial: 3, id: 'nod' }])
    assert.equal(findSocialEmoteConfirmation(before, sanitizeSocialSnapshot(snapshot({ emote: { ...e, ...change } })), 'wave', 10000), null);
  assert.equal(findSocialEmoteConfirmation(before, sanitizeSocialSnapshot(snapshot({ emote: { ...e, serial: 3 } })), 'wave', 10000).serial, 3);
  assert.equal(findSocialEmoteConfirmation(before, sanitizeSocialSnapshot(snapshot({ self: 'other', emote: { ...e, serial: 3 } })), 'wave', 10000), null);
});

test('emote uses the exact native button once and H to close without Stop emote', async () => {
  const h = harness({ onEmote: (h) => { h.state.emote = { id: 'wave', serial: 1, at: h.time, duration: 1500 }; } });
  const result = await sendSocialEmote(h.page, { emote: 'wave', timeoutMs: 100 }, h.deps);
  assert.equal(result.status, 'confirmed'); assert.equal(h.emoteButton, '1 Wave');
  assert.equal(h.emoteClicks, 1); assert.deepEqual(h.keys, ['KeyH', 'KeyH']);
  assert.equal(h.wheelOpen, false);
  const uncertain = harness();
  assert.equal((await sendSocialEmote(uncertain.page, { emote: 'nod', timeoutMs: 100 }, uncertain.deps)).status, 'unknown');
  assert.equal(uncertain.emoteButton, '2 Nod'); assert.equal(uncertain.emoteClicks, 1);
  const unsafe = harness({ safe: false });
  assert.equal((await sendSocialEmote(unsafe.page, { emote: 'wave' }, unsafe.deps)).status, 'blocked');
  assert.deepEqual(unsafe.keys, []); assert.equal(unsafe.emoteClicks, 0);
  assert.equal((await sendSocialEmote(unsafe.page, { emote: 'arbitrary' }, unsafe.deps)).status, 'blocked');
});
