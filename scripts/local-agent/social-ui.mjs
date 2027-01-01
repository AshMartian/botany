// Normal UI only. A snapshot is observation, never authorization to execute goals.
const id = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';
const ordinary = (m) => !m.kind?.startsWith('agent-control');
const emotes = { wave: '1 Wave', nod: '2 Nod', dance: '3 Dance', sit: '4 Sit', moonwalk: '5 Moonwalk', cheer: '6 Cheer' };

export function sanitizeSocialSnapshot(raw) {
  if (!raw || !id(raw.self) || !Array.isArray(raw.players) || !Array.isArray(raw.messages))
    return { ready: false, reason: 'Social observation is unavailable.' };
  const players = raw.players.slice(0, 32).flatMap((p) => id(p?.id) && typeof p.name === 'string' ? [{ id: p.id, name: text(p.name, 80) }] : []);
  const messages = raw.messages.slice(-200).flatMap((m) => {
    if (!id(m?.id) || !id(m.sender) || !Number.isFinite(m.at) || !['global', 'local', 'dm'].includes(m.channel) || typeof m.text !== 'string') return [];
    const result = { id: m.id, at: m.at, channel: m.channel, sender: m.sender, name: text(m.name, 80), text: text(m.text, 1200) };
    if (id(m.target)) result.target = m.target;
    if (typeof m.targetName === 'string') result.targetName = text(m.targetName, 80);
    if (typeof m.kind === 'string') result.kind = text(m.kind, 64);
    const c = m.control;
    // Invalid envelopes must not become valid by removing unexpected fields.
    if (m.kind === 'agent-control' && c && ['set-goal', 'pause', 'resume'].includes(c.action) &&
        Object.keys(c).every((k) => k === 'action' || (c.action === 'set-goal' && k === 'objective')) &&
        (c.action !== 'set-goal' || (typeof c.objective === 'string' && c.objective.length >= 1 && c.objective.length <= 400))) {
      result.control = { action: c.action };
      if (c.action === 'set-goal') result.control.objective = c.objective;
    }
    return [result];
  });
  const e = raw.emote;
  const emote = e && Object.hasOwn(emotes, e.id) && Number.isSafeInteger(e.serial) && e.serial >= 0 && Number.isFinite(e.at) && Number.isFinite(e.duration)
    ? { id: e.id, serial: e.serial, at: e.at, duration: e.duration } : null;
  return { ready: true, self: raw.self, players, messages, emote };
}

export async function readSocialSnapshot(page) {
  const raw = await page.evaluate(() => {
    const social = window.__GAME_DEBUG__?.getState()?.multiplayer?.social;
    if (!social) return null;
    const control = (c) => c && ['set-goal', 'pause', 'resume'].includes(c.action) &&
      Object.keys(c).every((k) => k === 'action' || (c.action === 'set-goal' && k === 'objective')) &&
      (c.action !== 'set-goal' || (typeof c.objective === 'string' && c.objective.length >= 1 && c.objective.length <= 400))
      ? { action: c.action, ...(c.action === 'set-goal' ? { objective: c.objective } : {}) } : undefined;
    return {
      self: social.self,
      players: Array.isArray(social.players) ? social.players.slice(0, 32).map((p) => ({ id: p.id, name: p.name })) : null,
      messages: Array.isArray(social.messages) ? social.messages.slice(-200).map((m) => ({ id: m.id, at: m.at, channel: m.channel,
        sender: m.sender, name: m.name, text: m.text, target: m.target, targetName: m.targetName, kind: m.kind,
        control: m.kind === 'agent-control' ? control(m.control) : undefined })) : null,
      emote: social.emote ? { id: social.emote.id, serial: social.emote.serial, at: social.emote.at, duration: social.emote.duration } : null,
    };
  });
  return sanitizeSocialSnapshot(raw);
}

export function compactSocialSnapshot(snapshot) {
  const s = sanitizeSocialSnapshot(snapshot);
  if (!s.ready) return s;
  return { ready: true, self: s.self, players: s.players, emote: s.emote,
    messages: s.messages.filter(ordinary).slice(-8).map((m) => ({ id: m.id, at: m.at, channel: m.channel,
      sender: m.sender, name: m.name, text: text(m.text, 240), ...(m.target ? { target: m.target } : {}), ...(m.targetName ? { targetName: m.targetName } : {}) })) };
}

export function socialChatRequest({ channel = 'local', text: value, target } = {}) {
  if (!['local', 'global', 'dm'].includes(channel) || typeof value !== 'string' || value.length > 240 ||
      /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value) || !value.trim() || value.trim().startsWith('/'))
    throw Error('Use 1–240 single-line ordinary text without a leading chat command.');
  if (channel === 'dm' ? !id(target) : target !== undefined) throw Error('DM requires an observed full player ID; public chat has no target.');
  const message = value.trim();
  return { channel, text: message, ...(channel === 'dm' ? { target } : {}), command: channel === 'dm' ? `/w ${target} ${message}` : `/${channel} ${message}` };
}

export function findSocialChatConfirmation(before, after, request, sentAt) {
  if (!before.ready || !after.ready || before.self !== after.self) return null;
  const seen = new Set(before.messages.map((m) => m.id));
  const minAt = Math.max(sentAt - 5000, ...before.messages.map((m) => m.at));
  return after.messages.find((m) => !seen.has(m.id) && ordinary(m) && m.sender === before.self &&
    m.at >= minAt && m.channel === request.channel && m.text === request.text &&
    (request.channel === 'dm' ? m.target === request.target : !m.target)) ?? null;
}

async function readUiSafety(page, desired) {
  return page.evaluate((desired) => {
    const g = window.__GAME_DEBUG__?.getState();
    if (g?.isPlayerSpawned !== true || g.isWorldLoading !== false || g.isPlacing !== false || g.isMachineMenuOpen !== false)
      return { safe: false, reason: 'Player is loading, placing, in a machine panel, or state is uncertain.' };
    const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; };
    const dialogs = [...document.querySelectorAll('[role="dialog"],dialog[open]')].filter(visible);
    if (dialogs.some((e) => e.getAttribute('aria-label') !== desired)) return { safe: false, reason: 'Another dialog is open.' };
    if ([...document.querySelectorAll('[data-testid="world-build-view"]')].some(visible)) return { safe: false, reason: 'Construction view is open.' };
    const active = document.activeElement;
    if (active?.matches('input,textarea,select,[contenteditable=true]') && !(desired === 'Colony chat' && active.id === 'colony-message'))
      return { safe: false, reason: 'Another editable control has focus.' };
    return { safe: true };
  }, desired);
}

function options(input, deps, page) {
  const timeoutMs = input.timeoutMs ?? 5000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 10000) throw Error('Confirmation timeout must be 100–10000 ms.');
  return { timeoutMs, readSnapshot: deps.readSnapshot ?? readSocialSnapshot, checkUi: deps.checkUi ?? readUiSafety,
    now: deps.now ?? Date.now, sleep: deps.sleep ?? ((ms) => page.waitForTimeout(ms)) };
}
const blocked = (reason) => ({ status: 'blocked', reason });

export async function sendSocialChat(page, input = {}, deps = {}) {
  let request, o;
  try { request = socialChatRequest(input); o = options(input, deps, page); } catch (e) { return blocked(e.message); }
  let attempted = false, opened = false, before, sentAt;
  const dialog = page.getByRole('dialog', { name: 'Colony chat', exact: true });
  try {
    before = sanitizeSocialSnapshot(await o.readSnapshot(page));
    if (!before.ready) return blocked(before.reason);
    if (request.channel === 'dm' && !before.players.some((p) => p.id === request.target)) return blocked('The full DM player ID is not in the observed roster.');
    const safety = await o.checkUi(page, 'Colony chat'); if (!safety.safe) return blocked(safety.reason);
    if (!(await dialog.isVisible())) {
      await page.locator('#canvas').focus(); await page.keyboard.press('Enter'); opened = true;
      await dialog.waitFor({ state: 'visible', timeout: o.timeoutMs });
    }
    const field = dialog.getByRole('textbox', { name: 'Message', exact: true });
    if (!(await field.isEnabled()) || (await field.inputValue()) !== '') return blocked('Existing or busy chat draft is preserved.');
    const freshSafety = await o.checkUi(page, 'Colony chat'); if (!freshSafety.safe) return blocked(freshSafety.reason);
    if ((await field.inputValue()) !== '') return blocked('Chat draft changed; preserved.');
    await field.fill(request.command);
    if ((await field.inputValue()) !== request.command) return blocked('Chat input did not retain the full command; nothing sent.');
    const send = dialog.getByRole('button', { name: 'Send', exact: true });
    if (!(await send.isEnabled())) return blocked('Send is unavailable; draft preserved.');
    const current = sanitizeSocialSnapshot(await o.readSnapshot(page));
    if (!current.ready || current.self !== before.self) return blocked('Social identity changed before Send.');
    const finalSafety = await o.checkUi(page, 'Colony chat');
    if (!finalSafety.safe || (await field.inputValue()) !== request.command) return blocked('Chat changed before Send; draft preserved.');
    before = current; sentAt = o.now(); attempted = true;
    await send.click({ timeout: o.timeoutMs });
  } catch (e) { if (!attempted) return blocked(e.message); }
  const deadline = o.now() + o.timeoutMs;
  do {
    try {
      const after = sanitizeSocialSnapshot(await o.readSnapshot(page));
      const message = findSocialChatConfirmation(before, after, request, sentAt);
      if (message) {
        if (opened) {
          try {
            const safety = await o.checkUi(page, 'Colony chat');
            if (safety.safe && (await dialog.getByRole('textbox', { name: 'Message', exact: true }).inputValue()) === '')
              await dialog.getByRole('button', { name: 'Close chat', exact: true }).click({ timeout: o.timeoutMs });
          } catch { /* Sending is confirmed even if closing the owned panel fails. */ }
        }
        return { status: 'confirmed', message };
      }
    } catch { /* A failed observation cannot establish that Send failed. */ }
    if (o.now() >= deadline) break;
    try { await o.sleep(Math.min(100, deadline - o.now())); } catch { break; }
  } while (o.now() <= deadline);
  return { status: 'unknown', reason: 'Send was attempted without a fresh matching own-message confirmation. Do not retry blindly.' };
}

export function findSocialEmoteConfirmation(before, after, requested, sentAt) {
  if (!before.ready || !after.ready || before.self !== after.self) return null;
  const e = after.emote;
  if (!e || e.id !== requested || e.at < sentAt - 5000) return null;
  if (before.emote && (e.serial <= before.emote.serial || e.at < before.emote.at)) return null;
  return e;
}

/** Press a native emote button once; unknown means it must not be retried blindly. */
export async function sendSocialEmote(page, input = {}, deps = {}) {
  let o;
  try {
    if (!Object.hasOwn(emotes, input.emote)) throw Error('Choose wave, nod, dance, sit, moonwalk, or cheer.');
    o = options(input, deps, page);
  } catch (e) { return blocked(e.message); }
  let attempted = false, opened = false, before, sentAt;
  const dialog = page.getByRole('dialog', { name: 'Emotes', exact: true });
  try {
    before = sanitizeSocialSnapshot(await o.readSnapshot(page));
    if (!before.ready) return blocked(before.reason);
    const safety = await o.checkUi(page, 'Emotes'); if (!safety.safe) return blocked(safety.reason);
    if (!(await dialog.isVisible())) {
      await page.locator('#canvas').focus(); await page.keyboard.press('KeyH'); opened = true;
      await dialog.waitFor({ state: 'visible', timeout: o.timeoutMs });
    }
    const button = dialog.getByRole('button', { name: emotes[input.emote], exact: true });
    if (!(await button.isEnabled())) return blocked('Emote button is unavailable.');
    const current = sanitizeSocialSnapshot(await o.readSnapshot(page));
    if (!current.ready || current.self !== before.self) return blocked('Social identity changed before emote.');
    const finalSafety = await o.checkUi(page, 'Emotes'); if (!finalSafety.safe) return blocked(finalSafety.reason);
    before = current; sentAt = o.now(); attempted = true;
    await button.click({ timeout: o.timeoutMs });
  } catch (e) { if (!attempted) return blocked(e.message); }
  const deadline = o.now() + o.timeoutMs;
  do {
    try {
      const after = sanitizeSocialSnapshot(await o.readSnapshot(page));
      const emote = findSocialEmoteConfirmation(before, after, input.emote, sentAt);
      if (emote) {
        if (opened) {
          try {
            const safety = await o.checkUi(page, 'Emotes');
            // The wheel's center is Stop emote: H closes without cancelling it.
            if (safety.safe && await dialog.isVisible()) await page.keyboard.press('KeyH');
          } catch { /* The native emote remains confirmed if panel closure fails. */ }
        }
        return { status: 'confirmed', emote };
      }
    } catch { /* Observation failure after click is uncertain, never blocked. */ }
    if (o.now() >= deadline) break;
    try { await o.sleep(Math.min(100, deadline - o.now())); } catch { break; }
  } while (o.now() <= deadline);
  return { status: 'unknown', reason: 'Emote was attempted without a fresh matching self-emote confirmation. Do not retry blindly.' };
}
