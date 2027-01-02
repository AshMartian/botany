import { expect, test, type Page } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { captureUi, countUiClicks } from './helpers/uiAudit';
import { readQuestSnapshot } from '../../scripts/local-agent/quests.mjs';

const fixture = {
  desktop: 'QA entry fixture',
  touch: 'QA observer fixture',
  renamed: 'QA harbor fixture',
  retry: 'QA ridge fixture',
  touchRenamed: 'QA valley fixture',
};

async function ready(page: Page) {
  await page.waitForFunction(
    () => {
      const state = (window as any).__GAME_DEBUG__?.getState();
      return state?.isPlayerSpawned && !state.isWorldLoading && state.loadedChunkCount > 0;
    },
    null,
    { timeout: 120_000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
}

async function enter(page: Page, name: string, code?: string) {
  await page.goto('/?quality=low', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /play with friends/i }).click();
  await page.getByLabel('Your callsign').fill(name);
  if (code) await page.getByLabel('Join code').fill(code);
  await page
    .getByRole('button', { name: code ? 'Join colony' : 'Create colony', exact: true })
    .click();
  await page.waitForURL(/colony=/, { waitUntil: 'domcontentloaded' });
  await ready(page);
}

async function pack(page: Page) {
  return page.evaluate(async () => {
    const load = (p: string) => import(/* @vite-ignore */ p);
    const inventory = (await load('/src/stores/inventoryStore.ts')).useInventoryStore();
    return { id: String(inventory.currentPlayerId), items: JSON.stringify(inventory.items) };
  });
}

const menu = (page: Page) => page.getByRole('button', { name: 'Open mission menu', exact: true });
const resume = (page: Page) => page.getByRole('button', { name: 'Resume mission', exact: true });
const callsign = (page: Page) => page.getByRole('textbox', { name: 'Your callsign' });
const nearby = (page: Page) => page.locator('[data-testid=shared-colony-info] summary');
const peers = (page: Page) => page.locator('[data-testid=shared-colony-info] li');

async function openTouchMenu(page: Page) {
  await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
  await menu(page).tap();
}

async function avatar(page: Page, id: string) {
  return page.evaluate((id) => {
    const scene = (window as any).scene;
    const mesh = scene?.getMeshByName('shared-head-' + id);
    const label = document.querySelector<HTMLElement>(`[data-shared-name="${id}"]`);
    if (!mesh || !label) return null;
    const camera = scene.activeCamera;
    mesh.computeWorldMatrix(true);
    const position = mesh.getAbsolutePosition().clone();
    const engine = scene.getEngine();
    const canvas = engine.getRenderingCanvas().getBoundingClientRect();
    const renderWidth = engine.getRenderWidth(),
      renderHeight = engine.getRenderHeight();
    const viewport = camera.viewport.toGlobal(renderWidth, renderHeight);
    const Vector = position.constructor,
      Matrix = mesh.getWorldMatrix().constructor;
    const project = (point: any) => {
      const p = Vector.Project(point, Matrix.Identity(), scene.getTransformMatrix(), viewport);
      return {
        x: canvas.left + (p.x * canvas.width) / renderWidth,
        y: canvas.top + (p.y * canvas.height) / renderHeight,
        z: p.z,
      };
    };
    const bounds = (item: any) => {
      item.computeWorldMatrix(true);
      const points = item
        .getBoundingInfo()
        .boundingBox.vectorsWorld.map(project)
        .filter((p: any) => Number.isFinite(p.x) && Number.isFinite(p.y) && p.z >= 0 && p.z <= 1);
      return points.length
        ? {
            left: Math.min(...points.map((p: any) => p.x)),
            right: Math.max(...points.map((p: any) => p.x)),
            top: Math.min(...points.map((p: any) => p.y)),
            bottom: Math.max(...points.map((p: any) => p.y)),
          }
        : null;
    };
    const headTop = position.clone();
    headTop.y = mesh.getBoundingInfo().boundingBox.maximumWorld.y;
    const selfId = (window as any).__colonyStores().get('inventory').currentPlayerId;
    const self = scene.getMeshByName('playerFoot_' + selfId);
    const leader = document.querySelector<HTMLElement>(`[data-shared-leader="${id}"]`);
    let link = null;
    if (leader?.checkVisibility({ checkVisibilityCSS: true })) {
      const style = getComputedStyle(leader),
        m = new DOMMatrixReadOnly(style.transform);
      const parent = (leader.offsetParent as HTMLElement).getBoundingClientRect();
      const origin = style.transformOrigin.split(' ').map(parseFloat);
      const start = {
        x: parent.left + leader.offsetLeft + m.e + origin[0],
        y: parent.top + leader.offsetTop + m.f + origin[1],
      };
      const length = parseFloat(style.width);
      link = {
        start,
        end: { x: start.x + m.a * length, y: start.y + m.b * length },
        length,
        pointerEvents: style.pointerEvents,
      };
    }
    const dir = position.subtract(camera.globalPosition);
    const yaw = Math.atan2(dir.x, dir.z) - camera.rotation.y;
    const pitch = -Math.atan2(dir.y, Math.hypot(dir.x, dir.z)) - camera.rotation.x;
    return {
      name: label.textContent,
      yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)),
      pitch,
      distance: Number(dir.length()),
      head: { anchor: project(headTop), bounds: bounds(mesh) },
      self: self ? bounds(self) : null,
      ownLabels: document.querySelectorAll(`[data-shared-name="${selfId}"]`).length,
      leader: link,
    };
  }, id);
}

async function checkLabel(
  page: Page,
  id: string,
  name: string,
  info: Parameters<typeof captureUi>[1],
  stem: string
) {
  const label = page.locator(`[data-shared-name="${id}"]`);
  await expect(label).toBeVisible();
  await expect(label).toHaveText(name);
  await expect(label).toHaveCSS('pointer-events', 'none');
  await expect(label).toHaveCSS('font-size', '14px');
  await expect(label).toHaveCSS('text-transform', 'none');
  const typography = await label.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      fontSize: s.fontSize,
      textTransform: s.textTransform,
      letterSpacing: s.letterSpacing,
      lineHeight: s.lineHeight,
    };
  });
  const spacing = typography.letterSpacing;
  expect(spacing === 'normal' || parseFloat(spacing) === 0).toBe(true);
  const box = await label.boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw Error('Missing projected label or viewport.');
  const { x, y, width, height } = box;
  const { width: w, height: h } = viewport;
  expect(x).toBeGreaterThanOrEqual(0);
  expect(y).toBeGreaterThanOrEqual(0);
  expect(x + width).toBeLessThanOrEqual(w);
  expect(y + height).toBeLessThanOrEqual(h);
  expect(
    x + width <= w / 2 - 20 || x >= w / 2 + 20 || y + height <= h / 2 - 20 || y >= h / 2 + 20
  ).toBe(true);
  expect(height).toBeLessThanOrEqual(30);
  const geometry = (await avatar(page, id))!;
  expect(geometry.ownLabels).toBe(0);
  expect(geometry.head.anchor.z).toBeGreaterThan(0);
  expect(geometry.head.anchor.z).toBeLessThan(1);
  const verticalGap = geometry.head.anchor.y - (y + height);
  const head = geometry.head.bounds!;
  const horizontalGap = Math.max(x - head.right, head.left - (x + width), 0);
  await writeFile(
    info.outputPath(stem + '-geometry.json'),
    JSON.stringify(
      { label: { x, y, width, height }, typography, verticalGap, horizontalGap, ...geometry },
      null,
      2
    )
  );
  expect(verticalGap).toBeGreaterThanOrEqual(2);
  expect(verticalGap).toBeLessThanOrEqual(20);
  const overlaps = (r: { left: number; right: number; top: number; bottom: number }) =>
    x < r.right && x + width > r.left && y < r.bottom && y + height > r.top;
  expect(overlaps(head)).toBe(false);
  if (geometry.self) expect(overlaps(geometry.self)).toBe(false);
  if (geometry.leader) expect(geometry.leader.pointerEvents).toBe('none');
  if (horizontalGap > 20) {
    expect(geometry.leader).not.toBeNull();
    expect(geometry.leader!.pointerEvents).toBe('none');
    expect(geometry.leader!.length).toBeLessThanOrEqual(160);
    expect(
      Math.hypot(
        geometry.leader!.end.x - geometry.head.anchor.x,
        geometry.leader!.end.y - geometry.head.anchor.y
      )
    ).toBeLessThanOrEqual(3);
    const join = geometry.leader!.start;
    expect(
      Math.hypot(
        Math.max(x - join.x, join.x - x - width, 0),
        Math.max(y - join.y, join.y - y - height, 0)
      )
    ).toBeLessThanOrEqual(3);
  }
  return { x, y, width, height, verticalGap, horizontalGap, typography, ...geometry };
}

async function faceAvatar(page: Page, id: string, touch = false) {
  await expect.poll(() => avatar(page, id)).not.toBeNull();
  const { width, height } = page.viewportSize()!;
  const session = touch ? await page.context().newCDPSession(page) : undefined;
  let drags = 0;
  try {
    for (; drags < 7; drags++) {
      const view = (await avatar(page, id))!;
      if (Math.abs(view.yaw) < (touch ? 0.18 : 0.4) && Math.abs(view.pitch) < 0.3) break;
      const dx = Math.round(Math.max(-width * 0.72, Math.min(width * 0.72, view.yaw / 0.004)));
      const dy = Math.round(Math.max(-160, Math.min(160, view.pitch / 0.004)));
      const x = Math.round((width - dx) / 2),
        y = Math.round((height - dy) / 2);
      if (session) {
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [{ x, y }],
        });
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: x + dx, y: y + dy }],
        });
        await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await page.mouse.move(x, y);
        await page.mouse.down({ button: 'right' });
        await page.mouse.move(x + dx, y + dy, { steps: 6 });
        await page.mouse.up({ button: 'right' });
      }
      await expect.poll(async () => (await avatar(page, id))?.yaw).not.toBe(view.yaw);
    }
  } finally {
    await session?.detach();
  }
  const result = (await avatar(page, id))!;
  expect(Math.abs(result.yaw)).toBeLessThan(touch ? 0.28 : 0.54);
  expect(Math.abs(result.pitch)).toBeLessThan(0.4);
  return drags;
}

async function readyQuests(page: Page) {
  const snapshot = await page.evaluate(readQuestSnapshot);
  if (!snapshot.ready) throw Error(snapshot.reason);
  return snapshot;
}

async function countQuestInputs(page: Page, touch: boolean, info: Parameters<typeof captureUi>[1]) {
  const device = touch ? 'touch' : 'desktop';
  const before = await readyQuests(page);
  expect(before.ready).toBe(true);
  const candidate = before.next?.trackable
    ? before.next
    : before.current?.trackable
      ? before.current
      : null;
  const input = await countUiClicks(page, touch);
  let alreadyTracked = false;
  const activate = (target: ReturnType<Page['getByRole']>) =>
    touch ? target.tap() : target.click();
  try {
    const open = page.getByRole('button', { name: /^Open quest (journal|list)$/ });
    const navigation = page.getByRole('button', { name: 'Open navigation', exact: true });
    if (!(await open.isVisible()) && (await navigation.isVisible())) await activate(navigation);
    await activate(open);
    const journal = page.getByTestId('quest-journal');
    if ((await readyQuests(page)).journal.page !== 'quests')
      await activate(journal.getByRole('button', { name: 'Quests', exact: true }));
    await captureUi(page, info, device + '-quest-entry.png');
    if (candidate) {
      const browse = journal.getByRole('button', { name: '← Browse all quests', exact: true });
      if (await browse.isVisible()) await activate(browse);
      const all = journal.getByRole('button', { name: 'All quests', exact: true });
      if ((await all.getAttribute('aria-pressed')) !== 'true') await activate(all);
      await activate(journal.getByTestId('quest-row-' + candidate.id));
      const track = journal.getByTestId('quest-track');
      alreadyTracked = (await track.getAttribute('aria-pressed')) === 'true';
      if (!alreadyTracked) await activate(track);
      const tracked = await readyQuests(page);
      expect(tracked.trackedId).toBe(candidate.id);
      await captureUi(page, info, device + '-quest-tracked.png');
    }
    await activate(page.getByRole('button', { name: 'Close quest journal', exact: true }));
    expect((await readyQuests(page)).journal.open).toBe(false);
    await writeFile(
      info.outputPath(device + '-quest-actions.json'),
      JSON.stringify(
        {
          device,
          sequence:
            'World → quest journal → Quests → browse if needed → All quests → incomplete quest → Track → close → world',
          trustedActivations: await input.count(),
          typing: 0,
          keys: 0,
          explicitScrollInputs: 0,
          scrollLimit:
            'Locators may scroll the selected quest into view; no explicit wheel or scroll gesture is issued.',
          track: candidate?.id ?? null,
          alreadyTracked,
          result: candidate
            ? alreadyTracked
              ? 'Already tracked; no Track activation issued'
              : 'Tracked through normal UI'
            : 'Open/close only; no incomplete current/next quest available. No rewards forced.',
          setup:
            'Existing isolated peer profiles after identity checks; quest progress and tracking are shared-world state.',
        },
        null,
        2
      )
    );
  } finally {
    await input.stop();
  }
}

test('live callsigns reach the peer list and world, then survive rejoining the same pack', async ({
  browser,
  baseURL,
}, info) => {
  test.skip(!info.project.metadata.sharedIdentity, 'Requires the isolated shared identity host.');
  const sourceFiles = [
    'tests/e2e/shared-identity.spec.ts',
    'config/playwright/suites/shared-identity.config.ts',
    'src/views/gui/SharedColonyInfo.vue',
    'src/services/shared/SharedClient.ts',
    'src/services/shared/SharedView.ts',
    'src/services/shared/SharedNameLayout.ts',
    'scripts/local-agent/quests.mjs',
    'scripts/local-agent/quests.d.mts',
    'scripts/qa/colony-browser.ts',
    'package-lock.json',
  ];
  await writeFile(
    info.outputPath('acceptance.json'),
    JSON.stringify(
      {
        mode: 'fixture',
        hypothesis:
          'A callsign edit updates the existing peer identity and attached world label once, recovers from a delayed service failure, and survives reconnect without changing pack ownership.',
        success:
          'Desktop and emulated touch receive confirmed names in peer list and world label near/far. Label bottom stays2–20CSSpx above actual rendered head top, with leader target within3px when horizontally displaced; font preserves case at14px without added letter spacing. Bounds, self/reticle clearance and no pointer capture hold. Cancel and unchanged edit cause no write; delayed503 preserves draft through reopen; retry or Escape recovers; reconnect retains player ID, pack and name.',
        timeoutMs: info.timeout,
        expectedFailure: 'Intercepted profile 503, including response after closing the menu',
        setup:
          'Two fresh isolated browser profiles create/join a private colony through normal UI, low graphics, operator-selected temporary QA names. Touch join replies omit playerName to exercise compatibility. Profile responses are delayed and return a simulated 503 for explicit failure checks. No player pose, resources, saves or clocks are injected. No model-selected-name or strategy claim.',
        untested: [
          'Three-or-more peer plural count',
          'Physical touch device',
          'Model-selected callsign',
        ],
        revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
        dirty: execFileSync('git', ['status', '--short'], { encoding: 'utf8' }),
        sourceHashes: Object.fromEntries(
          await Promise.all(
            sourceFiles.map(async (file) => [
              file,
              createHash('sha256')
                .update(await readFile(file))
                .digest('hex'),
            ])
          )
        ),
      },
      null,
      2
    )
  );
  const desktop = await browser.newContext({
    baseURL,
    viewport: { width: 1280, height: 800 },
    recordVideo: { dir: info.outputPath('desktop-video'), size: { width: 1280, height: 800 } },
  });
  const touch = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    recordVideo: { dir: info.outputPath('touch-video'), size: { width: 390, height: 844 } },
  });
  const bridge = await build({
    entryPoints: ['scripts/qa/colony-browser.ts'],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
  });
  await Promise.all([
    desktop.addInitScript({ content: bridge.outputFiles[0].text }),
    touch.addInitScript({ content: bridge.outputFiles[0].text }),
  ]);
  await desktop.tracing.start({ screenshots: true, snapshots: true, sources: true });
  await touch.tracing.start({ screenshots: true, snapshots: true, sources: true });
  const a = await desktop.newPage(),
    b = await touch.newPage();
  let requests = 0,
    legacyJoinReplies = 0;
  a.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/profile')) requests++;
  });
  await touch.route('**/join', async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    if (response.ok() && typeof data.playerName === 'string') {
      delete data.playerName;
      legacyJoinReplies++;
    }
    await route.fulfill({ response, json: data });
  });
  try {
    await enter(a, fixture.desktop);
    const entryUrl = a.url();
    const code = new URL(entryUrl).searchParams.get('colony')!;
    await menu(a).click();
    await expect(callsign(a)).toHaveValue(fixture.desktop);
    await expect(nearby(a)).toHaveCount(0);
    await captureUi(a, info, 'desktop-alone.png');
    await resume(a).click();
    await enter(b, fixture.touch, code);
    expect(legacyJoinReplies).toBe(2);
    const aPack = await pack(a),
      bPack = await pack(b);
    expect(aPack.id).not.toBe(bPack.id);
    expect(JSON.parse(aPack.items).length).toBeGreaterThan(0);
    const desktopInputs = await countUiClicks(a);
    await menu(a).click();
    await expect(callsign(a)).toHaveValue(fixture.desktop);
    await expect(nearby(a)).toHaveText('1 explorer nearby');
    await nearby(a).click();
    await expect(peers(a)).toHaveText(fixture.touch);
    await captureUi(a, info, 'desktop-entry.png');

    let releaseProfile: () => void = () => undefined;
    const profileHeld = new Promise<void>((resolve) => {
      releaseProfile = resolve;
    });
    await a.route(
      '**/profile',
      async (route) => {
        await profileHeld;
        await route.continue();
      },
      { times: 1 }
    );
    await callsign(a).click();
    await callsign(a).fill(fixture.renamed);
    await a.keyboard.press('Enter');
    await expect(a.getByText('Updating callsign…')).toBeVisible();
    await a.keyboard.press('Tab');
    await captureUi(a, info, 'desktop-pending.png');
    releaseProfile();
    await expect(a.getByText('Updating callsign…')).toBeHidden();
    await expect(callsign(a)).toHaveValue(fixture.renamed);
    expect(await desktopInputs.count()).toBe(3);
    await desktopInputs.stop();
    expect(requests).toBe(1);

    await openTouchMenu(b);
    await expect(callsign(b)).toHaveValue(fixture.touch);
    await expect(nearby(b)).toHaveText('1 explorer nearby');
    await nearby(b).tap();
    await expect(peers(b)).toHaveText(fixture.renamed);
    await captureUi(b, info, 'touch-peer-list.png');

    await expect(b.locator('[data-shared-name]')).toHaveCount(1);
    const corrections = await countUiClicks(a);
    await callsign(a).click();
    await callsign(a).fill('QA canceled fixture');
    await a.keyboard.press('Escape');
    await expect(callsign(a)).toHaveValue(fixture.renamed);
    expect(requests).toBe(1);
    await callsign(a).click();
    await callsign(a).fill(fixture.renamed);
    await a.keyboard.press('Enter');
    await a.keyboard.press('Tab');
    expect(requests).toBe(1);

    await a.route(
      '**/profile',
      (route) =>
        route.fulfill({
          status: 503,
          json: { error: 'Colony service unavailable.' },
        }),
      { times: 1 }
    );
    await callsign(a).click();
    await callsign(a).fill(fixture.retry);
    await a.keyboard.press('Enter');
    await expect(a.getByRole('alert')).toHaveText('Could not update. Press Enter to retry.');
    await expect(peers(b)).toHaveText(fixture.renamed);
    await captureUi(a, info, 'desktop-failed.png');
    expect(requests).toBe(2);
    await a.keyboard.press('Enter');
    await expect(a.getByRole('alert')).toBeHidden();
    await expect(peers(b)).toHaveText(fixture.retry);
    expect(requests).toBe(3);
    await resume(a).click();
    expect(await corrections.count()).toBe(4);
    await corrections.stop();

    // Blur on Resume closes the menu before the profile response can arrive.
    const blurInputs = await countUiClicks(a);
    let releaseFailure: () => void = () => undefined;
    const delayedFailure = new Promise<void>((resolve) => {
      releaseFailure = resolve;
    });
    await a.route(
      '**/profile',
      async (route) => {
        await delayedFailure;
        await route.fulfill({ status: 503, json: { error: 'Colony service unavailable.' } });
      },
      { times: 1 }
    );
    await menu(a).click();
    await callsign(a).click();
    await callsign(a).fill('QA unsaved fixture');
    const failedBlur = a.waitForResponse((response) => response.url().endsWith('/profile'));
    await resume(a).click();
    await expect(callsign(a)).toBeHidden();
    releaseFailure();
    expect((await failedBlur).status()).toBe(503);
    await menu(a).click();
    await expect(callsign(a)).toHaveValue('QA unsaved fixture');
    await expect(a.getByRole('alert')).toHaveText('Could not update. Press Enter to retry.');
    await expect(peers(b)).toHaveText(fixture.retry);
    await captureUi(a, info, 'desktop-failed-blur.png');
    await callsign(a).click();
    await a.keyboard.press('Escape');
    await expect(callsign(a)).toHaveValue(fixture.retry);
    await expect(a.getByRole('alert')).toBeHidden();
    await resume(a).click();
    expect(await blurInputs.count()).toBe(6);
    expect(requests).toBe(4);
    await blurInputs.stop();

    await resume(b).tap();
    const touchInputs = await countUiClicks(b, true);
    await openTouchMenu(b);
    await callsign(b).tap();
    await callsign(b).fill(fixture.touchRenamed);
    const touchWrite = b.waitForResponse((response) => response.url().endsWith('/profile'));
    await nearby(b).tap();
    expect((await touchWrite).ok()).toBe(true);
    await expect(callsign(b)).toHaveValue(fixture.touchRenamed);
    await resume(b).tap();
    expect(await touchInputs.count()).toBe(5);
    await touchInputs.stop();

    await expect.poll(async () => (await avatar(a, bPack.id))?.name).toBe(fixture.touchRenamed);
    await expect.poll(async () => (await avatar(b, aPack.id))?.name).toBe(fixture.retry);
    const desktopDrags = await faceAvatar(a, bPack.id);
    const desktopNear = await checkLabel(a, bPack.id, fixture.touchRenamed, info, 'desktop-near');
    await captureUi(a, info, 'desktop-world.png');
    const touchDrags = await faceAvatar(b, aPack.id, true);
    const touchNear = await checkLabel(b, aPack.id, fixture.retry, info, 'touch-near');
    await captureUi(b, info, 'touch-world.png');

    const near = (await avatar(a, bPack.id))!.distance;
    await a.locator('#canvas').focus();
    await a.keyboard.down('KeyS');
    try {
      await expect
        .poll(async () => (await avatar(a, bPack.id))?.distance)
        .toBeGreaterThan(near + 15);
    } finally {
      await a.keyboard.up('KeyS');
    }
    const desktopFarDrags = await faceAvatar(a, bPack.id);
    const desktopFar = await checkLabel(a, bPack.id, fixture.touchRenamed, info, 'desktop-far');
    await captureUi(a, info, 'desktop-world-far.png');
    const touchFarDrags = await faceAvatar(b, aPack.id, true);
    const touchFar = await checkLabel(b, aPack.id, fixture.retry, info, 'touch-far');
    await captureUi(b, info, 'touch-world-far.png');
    const far = (await avatar(a, bPack.id))!.distance;

    await a.goto(entryUrl, { waitUntil: 'domcontentloaded' });
    await ready(a);
    expect(await pack(a)).toEqual(aPack);
    expect(await pack(b)).toEqual(bPack);
    await menu(a).click();
    await expect(callsign(a)).toHaveValue(fixture.retry);
    await nearby(a).click();
    await expect(peers(a)).toHaveText(fixture.touchRenamed);
    await captureUi(a, info, 'desktop-reconnected.png');
    await resume(a).click();
    await writeFile(
      info.outputPath('identity-actions.json'),
      JSON.stringify(
        {
          setup:
            'Two fresh browser profiles join an isolated colony through Play with Friends using the low graphics preset and fixture callsigns. The touch join replies omit playerName to verify compatibility. Three-or-more peer count remains untested.',
          desktopFirst:
            'World → Mission menu → nearby list (evidence only) → callsign → type → Enter → Tab. 3 clicks, 1 edit, 2 keys, 1 delayed reply, 1 write.',
          desktopCorrections:
            'Cancel: 1 click, 1 edit, Escape, 0 writes. Same choice: 1 click, 1 edit, Enter and Tab, 0 writes. Failure and retry: 1 click, 1 edit, Enter twice, 1 failed and 1 accepted write. Resume: 1 click.',
          desktopFailedBlur:
            'World → Mission menu → callsign → edit → Resume → 503 reply → reopen → callsign → Escape → Resume. 6 clicks, 1 edit, 1 key, 1 failed write. Draft and error recovered, then discarded.',
          touch:
            'World → Open navigation → Mission menu → callsign → type → nearby list (blur) → Resume. 5 taps, 1 edit, 1 reply, 1 write.',
          world: { desktopDrags, touchDrags, desktopFarDrags, touchFarDrags, near, far },
          labels: { desktopNear, touchNear, desktopFar, touchFar },
          reconnect:
            'Navigate to original entry URL; same crew ID, inventory and updated callsign, plus peer list verified.',
        },
        null,
        2
      ) + '\n'
    );
    await countQuestInputs(a, false, info);
    await countQuestInputs(b, true, info);
  } catch (error) {
    await Promise.allSettled([
      captureUi(a, info, 'desktop-failure-state.png'),
      captureUi(b, info, 'touch-failure-state.png'),
    ]);
    throw error;
  } finally {
    await Promise.allSettled([
      desktop.tracing.stop({ path: info.outputPath('desktop-trace.zip') }),
      touch.tracing.stop({ path: info.outputPath('touch-trace.zip') }),
    ]);
    await Promise.all([a, b].map((page) => page.goto('about:blank').catch(() => undefined)));
    await Promise.all([desktop.close(), touch.close()]);
  }
});
