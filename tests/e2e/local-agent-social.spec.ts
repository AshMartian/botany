import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
// @ts-expect-error Ashbox runs Node22; this repository still has Node18 declarations.
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
// Actual untyped Node controller modules, never browser test doubles.
// @ts-expect-error The controller's MJS boundary has no TypeScript declarations.
import { createGoalControl } from '../../scripts/local-agent/goal-control.mjs';
// @ts-expect-error The controller's MJS boundary has no TypeScript declarations.
import { createGoalSession } from '../../scripts/local-agent/goal-session.mjs';
// @ts-expect-error The controller's MJS boundary has no TypeScript declarations.
import { consumeCampaignResumeIntent } from '../../scripts/local-agent/campaign.mjs';
// @ts-expect-error The controller's MJS boundary has no TypeScript declarations.
import { compactSocialSnapshot, readSocialSnapshot, sendSocialChat, sendSocialEmote } from '../../scripts/local-agent/social-ui.mjs';
// @ts-expect-error The browser-safe MJS observation helper has no TypeScript declarations.
import { collectObservationUi } from '../../scripts/local-agent/observation-ui.mjs';

// DECLARED FIXTURE: two ordinary UI players in an isolated scratch-backed room.
// Only private harness goal/campaign/identity files are seeded. No economy,
// terrain, avatar store, clocks, real profiles, services or models are edited.
// Hypothesis: normal UI transport reaches the independently authenticated peer;
// explicit fixture-ID authorization changes only private goals once, persisting
// through reload while the disabled scheduler remains disabled.
async function ready(page: Page) {
  await page.waitForFunction(() => {
    const s = (window as any).__GAME_DEBUG__?.getState();
    return s?.isPlayerSpawned && !s.isWorldLoading && s.loadedChunkCount > 0;
  }, null, { timeout: 120_000 });
  await expect(page.locator('#loading_overlay')).toBeHidden();
}
async function enter(page: Page, name: string, code?: string) {
  await page.goto('/?quality=low', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /play with friends/i }).click();
  await page.getByLabel('Your callsign').fill(name);
  if (code) await page.getByLabel('Join code').fill(code);
  await page.getByRole('button', { name: code ? 'Join colony' : 'Create colony', exact: true }).click();
  await ready(page);
}
async function pose(page: Page) {
  return page.evaluate(() => {
    const foot = (window as any).scene.meshes.find((m: any) => m.name.startsWith('playerFoot_'));
    return { x: foot.position.x, z: foot.position.z };
  });
}
async function openChat(page: Page) {
  await page.bringToFront();
  const dialog = page.getByRole('dialog', { name: 'Colony chat', exact: true });
  if (!(await dialog.isVisible())) {
    await page.locator('#canvas').focus(); await page.keyboard.press('Enter');
  }
  await expect(dialog).toBeVisible();
  return dialog;
}
async function closeChat(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Colony chat', exact: true });
  if (await dialog.isVisible()) {
    await expect(dialog.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue('');
    await dialog.getByRole('button', { name: 'Close chat', exact: true }).click();
  }
}
async function facePeer(page: Page, id: string) {
  await page.bringToFront();
  const { width, height } = page.viewportSize()!;
  for (let i = 0; i < 7; i++) {
    const v = await page.evaluate(id => {
      const scene = (window as any).scene, root = scene.getNodeByName('shared-player-' + id);
      if (!root) return null;
      const camera = scene.activeCamera, delta = root.position.subtract(camera.globalPosition);
      delta.y += 0.2;
      const yaw = Math.atan2(delta.x, delta.z) - camera.rotation.y;
      return { yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)), pitch: -Math.atan2(delta.y, Math.hypot(delta.x, delta.z)) - camera.rotation.x };
    }, id);
    expect(v, 'remote avatar is present in the live scene').not.toBeNull();
    if (Math.abs(v!.yaw) < 0.35 && Math.abs(v!.pitch) < 0.25) return;
    const dx = Math.round(Math.max(-width * 0.7, Math.min(width * 0.7, v!.yaw / 0.004)));
    const dy = Math.round(Math.max(-120, Math.min(120, v!.pitch / 0.004)));
    await page.mouse.move((width - dx) / 2, (height - dy) / 2);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move((width + dx) / 2, (height + dy) / 2, { steps: 6 });
    await page.mouse.up({ button: 'right' });
  }
  throw Error('Native camera framing did not converge; inspect retained evidence.');
}
const digest = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

test('fixture UI social and private authorized goals persist without starting a model', async ({ browser, baseURL }, info) => {
  test.setTimeout(480_000);
  const sourceFiles = ['package-lock.json', 'scripts/local-agent/social-ui.mjs', 'scripts/local-agent/observation-ui.mjs', 'scripts/local-agent/goal-session.mjs', 'scripts/local-agent/goal-control.mjs', 'scripts/local-agent/campaign.mjs', 'tests/e2e/local-agent-social.spec.ts', 'config/playwright/suites/local-agent-social.config.ts'];
  const provenance = {
    revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    dirty: !!execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim(),
    files: Object.fromEntries(sourceFiles.map(f => [f, digest(f)])),
  };
  if (path.resolve(tmpdir()) !== '/mnt/TeeBee/agent-sandboxes/qa-las') throw Error('Use the admitted config and disk scratch.');
  const data = mkdtempSync(path.join(tmpdir(), 'goal-'));
  chmodSync(data, 0o700);
  const privateJson = (name: string, value: unknown) => {
    const file = path.join(data, name), next = file + '.next';
    writeFileSync(next, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
    renameSync(next, file);
  };
  const readJson = (name: string) => JSON.parse(readFileSync(path.join(data, name), 'utf8'));
  const contexts: BrowserContext[] = [];
  const actions: any[] = [], errors: string[] = [];
  let buildBefore: unknown, buildAfter: unknown, code: string | null = null;
  let fixtureIds: { operator: string; agent: string } | null = null;
  let completed = false;
  try {
    const a = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 }, recordVideo: { dir: info.outputPath('video-a') } });
    contexts.push(a);
    const b = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 }, recordVideo: { dir: info.outputPath('video-b') } });
    contexts.push(b);
    const operator = await a.newPage(), agent = await b.newPage();
    // Mirror the controller's read-only instrumentation in this page and reloads.
    const observationUiScript = 'window.__localObservationUi = ' + collectObservationUi.toString() + ';';
    await agent.addInitScript({ content: observationUiScript });
    await agent.evaluate(observationUiScript);
    for (const page of [operator, agent]) page.on('pageerror', e => errors.push(e.message));
    await a.tracing.start({ screenshots: true, snapshots: true, sources: true });
    await b.tracing.start({ screenshots: true, snapshots: true, sources: true });
    buildBefore = await (await operator.request.get('/build-info.json')).json();
    await enter(operator, 'Fixture Operator');
    code = new URL(operator.url()).searchParams.get('colony');
    expect(code).toBeTruthy(); expect(code).not.toBe('EWDSSUWB');
    await enter(agent, 'Fixture Agent', code!);
    await expect.poll(async () => (await readSocialSnapshot(agent)).players.length).toBe(2);
    // Exact independently authenticated IDs; never names or roster order.
    fixtureIds = { operator: (await readSocialSnapshot(operator)).self, agent: (await readSocialSnapshot(agent)).self };
    expect(fixtureIds.operator).not.toBe(fixtureIds.agent);
    const ids = fixtureIds;
    expect(Object.keys(await readSocialSnapshot(agent)).sort()).toEqual(['emote', 'messages', 'players', 'ready', 'self']);
    actions.push({ phase: 'baseline', code, ids, site: await pose(agent), setup: 'ordinary Create/Join at default planet spawn; explicitly designated fixture operator A' });

    await agent.bringToFront();
    const local = await sendSocialChat(agent, { channel: 'local', text: 'Fixture local channel WASD' });
    expect(local.status, JSON.stringify(local)).toBe('confirmed');
    await expect.poll(async () => (await readSocialSnapshot(operator)).messages.some((m: any) => m.id === local.message.id)).toBe(true);
    await agent.waitForTimeout(800); // Actual sender-rate-limit spacing, no clock override.
    const dm = await sendSocialChat(agent, { channel: 'dm', target: ids.operator, text: 'Fixture private delivery' });
    expect(dm.status, JSON.stringify(dm)).toBe('confirmed');
    await expect.poll(async () => (await readSocialSnapshot(operator)).messages.some((m: any) => m.id === dm.message.id && m.target === ids.operator)).toBe(true);

    const dialog = await openChat(agent), field = dialog.getByRole('textbox', { name: 'Message', exact: true });
    expect(await field.evaluate(el => !!el.closest('#colony-message,[role="dialog"][aria-label="Colony chat"] form'))).toBe(true);
    expect(await dialog.getByRole('button', { name: 'Send', exact: true }).evaluate(el => !!el.closest('[role="dialog"][aria-label="Colony chat"] form'))).toBe(true);
    const beforeTyping = await pose(agent);
    await field.focus(); await agent.keyboard.down('KeyW'); await agent.waitForTimeout(350); await agent.keyboard.up('KeyW');
    const afterTyping = await pose(agent);
    expect(Math.hypot(afterTyping.x - beforeTyping.x, afterTyping.z - beforeTyping.z)).toBeLessThan(0.1);
    await field.fill('preserve this fixture draft');
    const rejected = await sendSocialChat(agent, { channel: 'local', text: 'must not replace draft' });
    expect(rejected.status).toBe('blocked');
    await expect(field).toHaveValue('preserve this fixture draft');
    await agent.screenshot({ path: info.outputPath('draft-preserved.png') });
    await field.fill(''); await closeChat(agent); // One normal-input recovery of our own known draft.
    await agent.waitForTimeout(800);
    const recovered = await sendSocialChat(agent, { channel: 'local', text: 'Draft recovery confirmed' });
    expect(recovered.status, JSON.stringify(recovered)).toBe('confirmed');
    actions.push({ phase: 'normal-chat-and-draft-recovery', local, dm, rejected, recovered, beforeTyping, afterTyping });

    await facePeer(operator, ids.agent); await agent.bringToFront();
    const wave = await sendSocialEmote(agent, { emote: 'wave' });
    expect(wave.status, JSON.stringify(wave)).toBe('confirmed');
    await expect.poll(() => operator.evaluate(id => (window as any).__GAME_DEBUG__.getState().multiplayer.peers.find((p: any) => p.id === id)?.emote?.id, ids.agent)).toBe('wave');
    await expect.poll(() => operator.evaluate(id => {
      const rig = (window as any).scene.getNodeByName('shared-rig-' + id);
      return !!rig?.getChildMeshes().some((m: any) => m.isEnabled() && m.isVisible && m.getTotalVertices() > 0);
    }, ids.agent)).toBe(true);
    await operator.bringToFront(); await operator.screenshot({ path: info.outputPath('remote-wave-ground.png') });
    await agent.bringToFront(); await agent.locator('#canvas').focus();
    await agent.keyboard.down('KeyW'); await agent.waitForTimeout(250); await agent.keyboard.up('KeyW');
    await expect.poll(async () => (await readSocialSnapshot(agent)).emote).toBeNull();
    actions.push({ phase: 'native-emote-and-movement-cancel', wave });

    privateJson('config.json', { code });
    privateJson('goal.json', { objective: 'Fixture baseline', paused: true, fixture: true });
    privateJson('campaign.json', { schema: 'terraform-campaign/v1', enabled: false, ack: { eventId: 1, playerId: ids.agent, at: new Date().toISOString() }, hold: null });
    privateJson('acks.json', {});
    const ledger = new DatabaseSync(path.join(data, 'research.sqlite'));
    try {
      ledger.exec('CREATE TABLE events(id INTEGER PRIMARY KEY,at TEXT,kind TEXT,value TEXT)');
      ledger.prepare('INSERT INTO events(at,kind,value) VALUES(?,?,?)').run(new Date().toISOString(), 'start', JSON.stringify({ code, player: ids.agent, fixture: true }));
    } finally { ledger.close(); }
    chmodSync(path.join(data, 'research.sqlite'), 0o600);
    const baseline = readFileSync(path.join(data, 'goal.json'), 'utf8');
    const campaignBaseline = readFileSync(path.join(data, 'campaign.json'), 'utf8');
    const makeSession = () => createGoalSession({
      room: code,
      readSnapshot: async () => {
        const identity = () => agent.evaluate(() => {
          const s = (window as any).__GAME_DEBUG__.getState();
          return { room: s.multiplayer.code, connection: s.multiplayer.connection };
        });
        const before = await identity(), social = await readSocialSnapshot(agent), after = await identity();
        expect(after).toEqual(before);
        return { ...after, ready: social.ready, self: social.self, social };
      },
      createControl: (self: string) => createGoalControl({ data, room: code, self }),
      consumeResume: async (intent: any) => {
        const result = await consumeCampaignResumeIntent(intent, { data, caller: 'operator' });
        actions.push({ phase: 'real-private-resume-consumer', result });
        expect(result.currentEnabled).toBe(false); expect(result.reason).toBe('scheduler-disabled');
        return result;
      },
      readAck: (id: string) => readJson('acks.json')[id],
      writeAck: (id: string, receipt: unknown) => privateJson('acks.json', { ...readJson('acks.json'), [id]: receipt }),
      sendChat: (message: any) => sendSocialChat(agent, message),
    });
    const relay = async (suffix: string, action: string) => {
      await operator.waitForTimeout(800);
      const seen = new Set((await readSocialSnapshot(agent)).messages.map((m: any) => m.id));
      const chat = await openChat(operator), input = chat.getByRole('textbox', { name: 'Message', exact: true });
      await expect(input).toHaveValue(''); await input.fill(`/goal ${ids.agent} ${suffix}`);
      await chat.getByRole('button', { name: 'Send', exact: true }).click();
      const matches = (m: any) => !seen.has(m.id) && m.sender === ids.operator && m.target === ids.agent && m.kind === 'agent-control' && m.control?.action === action;
      await expect.poll(async () => (await readSocialSnapshot(agent)).messages.some(matches)).toBe(true);
      await closeChat(operator);
      return (await readSocialSnapshot(agent)).messages.find(matches);
    };
    const session = makeSession();
    const controlSentinel = 'QA_CONTROL_OBSERVATION_SENTINEL';
    const ordinarySentinel = 'QA_ORDINARY_OBSERVATION_SENTINEL';
    const unbound = await relay(controlSentinel, 'set-goal');
    await session.poll(); expect(await session.drain()).toBeNull();
    expect(readFileSync(path.join(data, 'goal.json'), 'utf8')).toBe(baseline);
    await operator.waitForTimeout(800);
    const ordinary = await sendSocialChat(operator, { channel: 'dm', target: ids.agent, text: `Ordinary text /goal must never authorize anything ${ordinarySentinel}` });
    expect(ordinary.status, JSON.stringify(ordinary)).toBe('confirmed');
    await expect.poll(async () => (await readSocialSnapshot(agent)).messages.some((m: any) => m.id === ordinary.message.id)).toBe(true);
    const agentChat = await openChat(agent);
    // Establish that both sentinels really are present in the rendered chat,
    // rather than accepting an empty or not-yet-delivered observation.
    await expect(agentChat).toContainText(controlSentinel);
    await expect(agentChat).toContainText(ordinarySentinel);
    const generalUi = await agent.evaluate(() => {
      const collect = (window as any).__localObservationUi;
      const general = collect();
      // Match the controller's ordinary, unfocused control-list request too.
      const controls = collect({ maxChars: 0, maxControls: 70 });
      const chat = document.querySelector('[role="dialog"][aria-label="Colony chat"]');
      const scoped = collect({ root: chat, maxControls: 70 });
      // DOM elements stay inside this realm; serialize text/names/counters only.
      return {
        text: general.text,
        names: controls.controls.map((c: any) => String(c.name)),
        counters: {
          textVisited: general.visited, textTruncated: Number(general.truncated),
          defaultControls: general.controls.length,
          controlsVisited: controls.visited, controlsTruncated: Number(controls.truncated),
          chatDescendants: controls.controls.filter((c: any) => chat?.contains(c.element)).length,
          scopedVisited: scoped.visited, scopedTextChars: scoped.text.length, scopedControls: scoped.controls.length,
        },
      };
    });
    expect(generalUi.text.length).toBeGreaterThan(0);
    expect(generalUi.counters.textVisited).toBeGreaterThan(0);
    expect(generalUi.counters.textVisited).toBeLessThanOrEqual(3000);
    expect(generalUi.counters.controlsVisited).toBeGreaterThan(0);
    expect(generalUi.text).not.toContain(controlSentinel);
    expect(generalUi.text).not.toContain(ordinarySentinel);
    expect(generalUi.counters).toMatchObject({ defaultControls: 0, chatDescendants: 0, scopedVisited: 0, scopedTextChars: 0, scopedControls: 0 });
    expect(generalUi.names.map((name: string) => name.trim().toLowerCase())).not.toContain('message');
    expect(generalUi.names.map((name: string) => name.trim().toLowerCase())).not.toContain('send');
    await expect(agentChat.getByRole('textbox', { name: 'Message', exact: true })).toHaveValue('');
    await agent.screenshot({ path: info.outputPath('chat-observation-boundary.png') });
    await closeChat(agent); // Deliberately close only our empty fixture panel.
    actions.push({ phase: 'rendered-chat-observation-boundary', generalUi, controlSentinel, ordinarySentinel });
    await session.bind([ids.operator]); // Explicit fixture operator only; never a real profile.
    await session.poll(); expect(await session.drain()).toBeNull();
    expect(readFileSync(path.join(data, 'goal.json'), 'utf8')).toBe(baseline);
    const compact = compactSocialSnapshot(await readSocialSnapshot(agent));
    expect(compact.messages.some((m: any) => m.id === unbound.id)).toBe(false);
    for (const m of compact.messages) { expect(m).not.toHaveProperty('kind'); expect(m).not.toHaveProperty('control'); }
    const request = await relay('Gather three fixture Regolith', 'set-goal');
    await session.poll();
    expect(readJson('goal.json')).toMatchObject({ objective: 'Gather three fixture Regolith', paused: true, sourceMessageId: request.id });
    const ack = await session.drain();
    expect(ack?.status, JSON.stringify(ack)).toBe('confirmed');
    await expect.poll(async () => (await readSocialSnapshot(operator)).messages.some((m: any) => m.id === ack.message.id && m.sender === ids.agent && m.text === 'Applied set-goal request.')).toBe(true);
    const pause = await relay('--pause', 'pause');
    await session.poll(); expect(readJson('goal.json').paused).toBe(true);
    await agent.waitForTimeout(800); expect((await session.drain())?.status).toBe('confirmed');
    const resume = await relay('--resume', 'resume');
    await session.poll(); expect(readJson('goal.json').paused).toBe(false);
    await agent.waitForTimeout(800);
    const resumeAck = await session.drain();
    expect(resumeAck?.status, JSON.stringify(resumeAck)).toBe('confirmed');
    expect(resumeAck.message.text).toContain('Scheduler is disabled; no model started.');
    expect(readFileSync(path.join(data, 'campaign.json'), 'utf8')).toBe(campaignBaseline);
    expect(readJson('campaign-resume.json').records[resume.id].result.reason).toBe('scheduler-disabled');
    actions.push({ phase: 'authorized-private-goals', unbound, ordinary, request, ack, pause, resume, resumeAck, goalHash: digest(path.join(data, 'goal.json')) });

    const goalExact = readFileSync(path.join(data, 'goal.json'), 'utf8');
    const acksExact = readFileSync(path.join(data, 'acks.json'), 'utf8');
    const ackIds = Object.values(readJson('acks.json')).map((r: any) => r.messageId).sort();
    const beforeReload = await pose(agent);
    await agent.reload({ waitUntil: 'domcontentloaded' }); await ready(agent);
    await expect.poll(async () => (await readSocialSnapshot(agent)).self).toBe(ids.agent);
    await expect.poll(async () => (await readSocialSnapshot(agent)).messages.some((m: any) => m.id === resume.id)).toBe(true);
    const reopened = makeSession();
    expect((await reopened.status()).operatorControl.binding.operators).toEqual([ids.operator]);
    await reopened.poll(); expect(await reopened.drain()).toBeNull();
    expect(readFileSync(path.join(data, 'goal.json'), 'utf8')).toBe(goalExact);
    expect(readFileSync(path.join(data, 'acks.json'), 'utf8')).toBe(acksExact);
    expect((await readSocialSnapshot(agent)).messages.filter((m: any) => ackIds.includes(m.id)).map((m: any) => m.id).sort()).toEqual(ackIds);
    const afterReload = await pose(agent);
    expect(Math.hypot(afterReload.x - beforeReload.x, afterReload.z - beforeReload.z)).toBeLessThan(2);
    await agent.screenshot({ path: info.outputPath('same-context-reload.png') });
    buildAfter = await (await agent.request.get('/build-info.json')).json();
    expect(buildAfter, 'source server changed during run').toEqual(buildBefore);
    expect(Object.fromEntries(sourceFiles.map(f => [f, digest(f)])), 'source changed during run').toEqual(provenance.files);
    expect(errors).toEqual([]);
    actions.push({ phase: 'reload-dedup', ids, beforeReload, afterReload, ackIds, goalHash: digest(path.join(data, 'goal.json')), schedulerEnabled: readJson('campaign.json').enabled });
    completed = true;
  } finally {
    // Close only these owned contexts; retain unique evidence on failure.
    await Promise.allSettled(contexts.flatMap((context, i) => context.pages().map((page, j) => page.screenshot({ path: info.outputPath(`final-${i}-${j}.png`), timeout: 5_000 }))));
    await Promise.allSettled(contexts.map((context, i) => context.tracing.stop({ path: info.outputPath(`${i === 0 ? 'operator' : 'agent'}-trace.zip`) })));
    const closes = await Promise.allSettled(contexts.map(context => context.close()));
    const privateEvidence = info.outputPath('private-goal-fixture');
    let scratchRemoved = false, copyError: string | undefined;
    try {
      mkdirSync(privateEvidence, { recursive: true, mode: 0o700 });
      cpSync(data, privateEvidence, { recursive: true, force: false, errorOnExist: true });
      for (const file of readdirSync(data)) expect(digest(path.join(privateEvidence, file))).toBe(digest(path.join(data, file)));
      rmSync(data, { recursive: true }); // Only our byte-verified copied private fixture.
      scratchRemoved = true;
    } catch (error) { copyError = String(error); }
    writeFileSync(info.outputPath('acceptance.json'), JSON.stringify({
      mode: 'declared isolated fixture; not retained-world, autonomous or fresh-survival evidence',
      hypothesis: 'normal UI social plus exact fixture operator goals persist once across reload while scheduler stays disabled',
      setupAssistance: ['isolated scratch room through ordinary Create/Join', 'independent contexts', 'private goal/config/disabled campaign/research identity fixture files', 'manual Node orchestration; no model autonomy'],
      result: completed ? 'pass-pending-screenshot-and-video-review' : 'failed-or-blocked; inspect assertion/trace',
      provenance, buildBefore, buildAfter, code, fixtureIds, actions, errors,
      cleanup: { ownedContextsClosed: closes.map(r => r.status), privateScratchCopiedTo: privateEvidence, scratch: data, scratchRemoved, copyError },
      untested: ['real human operator binding', 'retained EWDSSUWB player', 'walk/gather funding', 'model autonomy', 'enabled campaign/service launch', 'server restart', 'touch', 'dozens-player performance', 'production release'],
    }, null, 2));
    if (completed && (copyError || closes.some(r => r.status === 'rejected'))) throw Error('Owned cleanup incomplete; inspect acceptance.json and preserve scratch.');
  }
});
