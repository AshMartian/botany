import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { captureUi, countUiClicks } from './helpers/uiAudit';
async function ready(page: Page) {
  await page.waitForFunction(
    () => {
      const s = (window as any).__GAME_DEBUG__?.getState();
      return s?.isPlayerSpawned && !s.isWorldLoading && s.loadedChunkCount > 0;
    },
    null,
    { timeout: 120000 }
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
  await ready(page);
}
async function social(page: Page) {
  return page.evaluate(async () => {
    const path = '/src/services/shared/SocialClient.ts';
    const s = (await import(/* @vite-ignore */ path)).socialState;
    return JSON.parse(JSON.stringify(s));
  });
}
async function peerView(page: Page, id: string) {
  return page.evaluate((id) => {
    const scene = (window as any).scene,
      root = scene.getNodeByName('shared-player-' + id),
      camera = scene.activeCamera;
    if (!root || !camera) return null;
    const delta = root.position.subtract(camera.globalPosition);
    delta.y += 0.2;
    const yaw = Math.atan2(delta.x, delta.z) - camera.rotation.y;
    return {
      yaw: Math.atan2(Math.sin(yaw), Math.cos(yaw)),
      pitch: -Math.atan2(delta.y, Math.hypot(delta.x, delta.z)) - camera.rotation.x,
      distance: delta.length(),
    };
  }, id);
}
async function facePeer(page: Page, id: string) {
  await page.bringToFront();
  const { width, height } = page.viewportSize()!;
  for (let i = 0; i < 7; i++) {
    const view = await peerView(page, id);
    if (!view) throw Error('Peer did not render');
    if (Math.abs(view.yaw) < 0.35 && Math.abs(view.pitch) < 0.25) return;
    const dx = Math.round(Math.max(-width * 0.7, Math.min(width * 0.7, view.yaw / 0.004))),
      dy = Math.round(Math.max(-120, Math.min(120, view.pitch / 0.004)));
    const x = (width - dx) / 2,
      y = (height - dy) / 2;
    await page.mouse.move(x, y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
    await page.mouse.up({ button: 'right' });
  }
  const view = await peerView(page, id);
  expect(Math.abs(view!.yaw)).toBeLessThan(0.55);
}
// CPU-skinned vertex bounds verify actual rendered geometry, rather than
// conservative culling boxes or metadata attached to an invisible shell.
async function robotGeometry(page: Page, id: string) {
  return page.evaluate(async (id) => {
    const scene = (window as any).scene;
    const root = scene.getNodeByName('shared-rig-' + id);
    if (!root) return null;
    const Vector3 = root.position.constructor;
    const points: any[] = [];
    const meshes: any[] = [];
    for (const mesh of root.getChildMeshes()) {
      if (!mesh.isVisible || !mesh.isEnabled() || !mesh.skeleton) continue;
      mesh.skeleton.prepare(true);
      const data = mesh.getPositionData(true, true);
      if (!data) continue;
      const matrix = mesh.computeWorldMatrix(true);
      for (const vertex of new Set<number>(mesh.getIndices() ?? [])) {
        const i = vertex * 3;
        points.push(
          Vector3.TransformCoordinates(new Vector3(data[i], data[i + 1], data[i + 2]), matrix)
        );
      }
      meshes.push({ name: mesh.name, scale: mesh.scaling.asArray(), parent: mesh.parent?.name });
    }
    const lo = ['x', 'y', 'z'].map((axis) =>
      points.reduce((n, p) => Math.min(n, p[axis]), Infinity)
    );
    const hi = ['x', 'y', 'z'].map((axis) =>
      points.reduce((n, p) => Math.max(n, p[axis]), -Infinity)
    );
    const matrix = scene.getTransformMatrix();
    const viewport = scene.activeCamera.viewport.toGlobal(
      scene.getEngine().getRenderWidth(),
      scene.getEngine().getRenderHeight()
    );
    const Identity = matrix.constructor.Identity();
    const projected = points.map((p) => Vector3.Project(p, Identity, matrix, viewport));
    const screen = {
      left: projected.reduce((n, p) => Math.min(n, p.x), Infinity),
      top: projected.reduce((n, p) => Math.min(n, p.y), Infinity),
      right: projected.reduce((n, p) => Math.max(n, p.x), -Infinity),
      bottom: projected.reduce((n, p) => Math.max(n, p.y), -Infinity),
    };
    const parent = root.parent.position;
    const ground = (window as any).terrainManager?.sampleHeightAtEngine(parent.x, parent.z);
    const foot = scene.meshes.find((m: any) => m.name.startsWith('playerFoot_'));
    return {
      lo,
      hi,
      height: hi[1] - lo[1],
      width: hi[0] - lo[0],
      root: root.position.asArray(),
      parent: parent.asArray(),
      ground,
      selfFoot: foot?.position.asArray(),
      camera: scene.activeCamera.globalPosition.asArray(),
      screen,
      meshes,
      hierarchy: root
        .getDescendants()
        .filter((n: any) => n.scaling)
        .map((n: any) => ({
          name: n.name,
          scale: n.scaling.asArray(),
          position: n.position.asArray(),
          parent: n.parent?.name,
        })),
    };
  }, id);
}
// Prepared roster-only clients exercise the32-player UI limit; they do not
// render avatars or establish a rendered32-player performance claim.
async function fillRoster(page: Page, code: string, count: number) {
  for (let i = 0; i < count; i++) {
    const response = await page.request.post(`/api/colonies/${code}/join`, {
      data: {
        connection: randomUUID(),
        workerSaves: 2,
        localActivity: 1,
        name: `QA long-name explorer ${String(i).padStart(2, '0')}`,
      },
    });
    expect(response.status()).toBe(200);
  }
}
async function position(page: Page) {
  return page.evaluate(() => {
    const w = window as any;
    const s = w.__GAME_DEBUG__.getState();
    const foot = w.scene.meshes.find((m: any) => m.name.startsWith('playerFoot_'));
    return {
      x: foot.position.x,
      z: foot.position.z,
      input: w.__GAME_DEBUG__.getInputState(),
      state: s,
    };
  });
}
test('two players chat, whisper, emote, retain separate robots, and recover on reload', async ({
  browser,
  baseURL,
}, info) => {
  const a = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } }),
    b = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } });
  const first = await a.newPage(),
    second = await b.newPage(),
    errors: string[] = [];
  first.on('pageerror', (e) => errors.push(e.message));
  second.on('pageerror', (e) => errors.push(e.message));
  const actions: any[] = [];
  try {
    await enter(first, 'Harbor');
    const code = new URL(first.url()).searchParams.get('colony')!;
    await enter(second, 'Ridge', code);
    await expect.poll(async () => (await social(first)).players.length).toBe(2);
    const ids = { a: (await social(first)).self, b: (await social(second)).self };
    await expect
      .poll(() =>
        second.evaluate((id) => !!(window as any).scene.getNodeByName('shared-rig-' + id), ids.a)
      )
      .toBe(true);
    // Face one another through ordinary movement so the gesture remains legible.
    await facePeer(first, ids.b);
    await first.locator('#canvas').focus();
    await first.keyboard.down('KeyW');
    await first.waitForTimeout(120);
    await first.keyboard.up('KeyW');
    await facePeer(second, ids.a);
    const peerName = second.locator(`[data-shared-name="${ids.a}"]`);
    await expect(peerName).toHaveText('Harbor');
    await expect(peerName).toBeVisible();
    await captureUi(second, info, 'remote-third-person-name.png');
    await second.locator('#canvas').focus();
    await second.keyboard.press('KeyV'); // Ordinary first-person view excludes the viewing robot.
    await expect
      .poll(() =>
        second.evaluate(async () => {
          const path = '/src/stores/playerCameraStore.ts';
          return (await import(/* @vite-ignore */ path)).usePlayerCameraStore().mode;
        })
      )
      .toBe('first-person');
    await second.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    );
    await facePeer(second, ids.a);
    await expect(peerName).toBeVisible();
    await captureUi(second, info, 'remote-idle-first-person.png');
    const idleGeometry = await robotGeometry(second, ids.a);
    await writeFile(
      info.outputPath('remote-idle-geometry.json'),
      JSON.stringify(idleGeometry, null, 2)
    );
    await first.bringToFront();
    await first.keyboard.press('Enter');
    await expect(first.getByRole('dialog', { name: 'Colony chat' })).toBeVisible();
    const start = await position(first);
    await expect(first.getByLabel('Message', { exact: true })).toBeFocused();
    await first.keyboard.down('KeyW');
    await first.waitForTimeout(350);
    await first.keyboard.up('KeyW');
    await first.getByLabel('Message', { exact: true }).fill('');
    await first
      .getByLabel('Message', { exact: true })
      .pressSequentially('WASD hello crew', { delay: 15 });
    await first.getByLabel('Message', { exact: true }).press('Enter');
    await expect
      .poll(async () =>
        (await social(second)).messages.some((m: any) => m.text === 'WASD hello crew')
      )
      .toBe(true);
    const after = await position(first);
    expect(Math.hypot(after.x - start.x, after.z - start.z)).toBeLessThan(0.2);
    await captureUi(first, info, 'desktop-chat.png');
    actions.push({
      task: 'global chat',
      keys: ['Enter', 'heldW350ms in text field', 'typed message', 'Enter'],
      result: 'delivered to independent player',
    });
    await first.getByLabel('Chat channel').selectOption('local');
    await first.getByLabel('Message', { exact: true }).fill('hello nearby');
    await first.waitForTimeout(800);
    await first.getByLabel('Message', { exact: true }).press('Enter');
    await expect
      .poll(async () =>
        (await social(second)).messages.some(
          (m: any) => m.channel === 'local' && m.text === 'hello nearby'
        )
      )
      .toBe(true);
    await first.getByLabel('Message', { exact: true }).fill('/global');
    await first.getByLabel('Message', { exact: true }).press('Enter');
    await expect(first.getByLabel('Chat channel')).toHaveValue('global');
    await expect(first.getByLabel('Message', { exact: true })).toHaveValue('');
    await first.waitForTimeout(800);
    await first.getByLabel('Message', { exact: true }).fill('/w Ridge private hello');
    await first.getByLabel('Message', { exact: true }).press('Enter');
    await expect
      .poll(async () =>
        (await social(second)).messages.some(
          (m: any) => m.channel === 'dm' && m.text === 'private hello'
        )
      )
      .toBe(true);
    await first.waitForTimeout(800);
    await first.getByLabel('Message', { exact: true }).fill('/goal Ridge build one solar array');
    await first.getByLabel('Message', { exact: true }).press('Enter');
    await expect(first.getByRole('status').filter({ hasText: 'Goal request sent' })).toBeVisible();
    await expect
      .poll(async () =>
        second.evaluate(() =>
          (window as any).__GAME_DEBUG__
            .getState()
            .multiplayer.social.messages.some(
              (m: any) =>
                m.kind === 'agent-control' && m.control.objective === 'build one solar array'
            )
        )
      )
      .toBe(true);
    const observation = await second.evaluate(
      () => (window as any).__GAME_DEBUG__.getState().multiplayer.social
    );
    expect(Object.keys(observation)).toEqual(['self', 'players', 'messages', 'emote']);
    expect(
      observation.players.every((p: any) => Object.keys(p).sort().join(',') === 'id,name')
    ).toBe(true);
    await captureUi(first, info, 'desktop-goal-request.png');
    await fillRoster(first, code, 30);
    await first.getByText('32 online', { exact: true }).click();
    await captureUi(first, info, 'desktop-full-roster.png');
    await first.getByText('32 online', { exact: true }).click();
    actions.push({ fixture: '30 roster-only protocol clients; no rendered crowd or FPS claim' });
    await first.getByLabel('Message', { exact: true }).fill('/w Missing kept draft');
    await first.getByLabel('Message', { exact: true }).press('Enter');
    await expect(first.getByRole('alert')).toHaveText('Explorer is offline.');
    await expect(first.getByLabel('Message', { exact: true })).toHaveValue('/w Missing kept draft');
    await captureUi(first, info, 'desktop-chat-recovery.png');
    await first.keyboard.press('Escape');
    await first.keyboard.press('H');
    await expect(first.getByRole('dialog', { name: 'Emotes', exact: true })).toBeVisible();
    await captureUi(first, info, 'desktop-emotes.png');
    await first.keyboard.press('Digit1');
    await expect
      .poll(async () => {
        const path = '/src/services/shared/SharedClient.ts';
        return second.evaluate(
          async ({ path, id }) =>
            (await import(/* @vite-ignore */ path)).sharedStatus.peers.find((p: any) => p.id === id)
              ?.emote?.id,
          { path, id: ids.a }
        );
      })
      .toBe('wave');
    await second.bringToFront();
    await facePeer(second, ids.a);
    await captureUi(second, info, 'remote-wave.png');
    const waveGeometry = await robotGeometry(second, ids.a);
    await writeFile(
      info.outputPath('remote-wave-geometry.json'),
      JSON.stringify(waveGeometry, null, 2)
    );
    expect(waveGeometry!.width - idleGeometry!.width).toBeGreaterThan(0.15);
    expect(waveGeometry?.height).toBeGreaterThan(1.2);
    expect(waveGeometry?.height).toBeLessThan(2.6);
    expect(waveGeometry?.ground).toBeTruthy();
    expect(waveGeometry!.lo[1]).toBeGreaterThan(waveGeometry!.ground.y - 0.25);
    expect(waveGeometry!.hi[1]).toBeGreaterThan(waveGeometry!.ground.y + 1.2);
    expect(waveGeometry!.hi[1]).toBeLessThan(waveGeometry!.ground.y + 2.8);
    expect(waveGeometry!.screen.bottom - waveGeometry!.screen.top).toBeGreaterThan(70);
    expect(waveGeometry!.screen.top).toBeLessThan(800);
    expect(waveGeometry!.screen.bottom).toBeGreaterThan(0);
    const armature = waveGeometry!.hierarchy.find((node: any) => node.name === 'SKELET')!;
    expect(armature.scale.reduce((a: number, b: number) => a * b, 1)).toBeGreaterThan(0);
    await first.bringToFront();
    await first.keyboard.press('H');
    await first.keyboard.press('Escape');
    expect((await social(first)).emote.id).toBe('wave');
    await first.keyboard.down('KeyW');
    await first.waitForTimeout(400);
    await first.keyboard.up('KeyW');
    await expect.poll(async () => (await social(first)).emote).toBeNull();
    // A real controller sampler, using standard button edges and stick axes.
    await first.evaluate(async () => {
      const path = '/src/services/GamepadInput.ts';
      const Input = (await import(/* @vite-ignore */ path)).GamepadInput;
      const w = window as any;
      w.__socialPad = new Input();
      w.__socialButtons = Array.from({ length: 17 }, () => ({
        pressed: false,
        value: 0,
        touched: false,
      }));
      w.__socialSample = (button: number, axes = [0, 0, 0, 0]) => {
        w.__socialButtons.forEach((b: any, i: number) => {
          b.pressed = i === button;
          b.value = b.pressed ? 1 : 0;
        });
        w.__socialPad.sample(
          {
            index: 8,
            id: 'Social QA',
            mapping: 'standard',
            connected: true,
            axes,
            buttons: w.__socialButtons,
            timestamp: performance.now(),
          },
          performance.now()
        );
      };
      w.__socialSample(-1);
      w.__socialSample(11);
    });
    await expect(first.getByRole('dialog', { name: 'Emotes', exact: true })).toBeVisible();
    await first.evaluate(() => {
      const w = window as any;
      w.__socialSample(-1, [0, -1, 0, 0]);
      w.__socialSample(0, [0, -1, 0, 0]);
    });
    await expect.poll(async () => (await social(first)).emote?.id).toBe('wave');
    await first.evaluate(() => {
      const w = window as any;
      w.__socialSample(-1);
      w.__socialPad.stop();
    });
    await first.keyboard.press('KeyT');
    await expect(first.locator('.workshop')).toBeVisible();
    const chest = first.locator('[data-part=chest]');
    if (!(await chest.evaluate((e) => (e as HTMLDetailsElement).open)))
      await first.locator('[data-edit=chest]').click();
    const width = first.getByRole('slider', { name: 'Chest width', exact: true });
    let appearanceWrites = 0;
    const appearanceObserver = (request: any) => {
      if (request.method() === 'POST' && request.url().endsWith('/appearance')) appearanceWrites++;
    };
    first.on('request', appearanceObserver);
    await width.press('End');
    await expect.poll(async () => (await social(first)).appearance?.width).toBe(130);
    await first.waitForTimeout(650); // Covers the appearance-publication debounce.
    expect(appearanceWrites).toBe(1);
    await first.locator('.workshop').getByRole('button', { name: /Undo/ }).click();
    await expect(width).toHaveValue('100');
    await expect.poll(async () => (await social(first)).appearance?.width).toBe(100);
    await width.press('End');
    await expect.poll(async () => (await social(first)).appearance?.width).toBe(130);
    const beforeSame = appearanceWrites;
    await width.press('End');
    await first.waitForTimeout(650);
    expect(appearanceWrites).toBe(beforeSame);
    await first.route('**/api/colonies/*/appearance', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Prepared appearance failure' }),
      })
    );
    await width.press('Home');
    await expect(first.locator('#workshop-feedback .feedback')).toHaveText(
      'Could not confirm design. Try again.'
    );
    await expect(first.locator('#workshop-feedback .feedback')).toBeInViewport();
    await expect(width).toHaveValue('130');
    expect((await social(first)).appearance?.width).toBe(130);
    await captureUi(first, info, 'workshop-failed-change.png');
    await first.unroute('**/api/colonies/*/appearance');
    await width.press('Home');
    await expect.poll(async () => (await social(first)).appearance?.width).toBe(80);
    await width.press('End');
    await expect.poll(async () => (await social(first)).appearance?.width).toBe(130);
    await captureUi(first, info, 'workshop-recovered.png');
    first.off('request', appearanceObserver);
    actions.push({
      task: 'personal robot design',
      keys: ['T', 'End', 'End', 'End'],
      clicks: ['Chest', 'Undo'],
      result: 'immediate save, undo, repeat and same choice; other player retained own design',
    });
    await expect
      .poll(
        async () =>
          (await social(second)).players.find((p: any) => p.id === ids.a)?.appearance?.width
      )
      .toBe(130);
    expect((await social(second)).appearance?.width).not.toBe(130);
    await expect
      .poll(() =>
        second.evaluate(
          (id) =>
            (window as any).scene
              .getNodeByName('shared-rig-' + id)
              ?.getChildMeshes()
              .some((m: any) => m.metadata?.frame?.width === 130),
          ids.a
        )
      )
      .toBe(true);
    await facePeer(second, ids.a);
    await captureUi(second, info, 'remote-custom-robot.png');
    await first.bringToFront();
    await first.keyboard.press('Escape');
    // Prepared slow replay: an existing personal design must be fetched before
    // a missing-profile bootstrap is allowed to upload the colony default.
    let releaseProfile!: () => void;
    const profileGate = new Promise<void>((resolve) => (releaseProfile = resolve));
    await first.route('**/api/colonies/*/social', async (route) => {
      const response = await route.fetch();
      await profileGate;
      await route.fulfill({ response });
    });
    const beforeReload = appearanceWrites;
    first.on('request', appearanceObserver);
    try {
      await first.reload({ waitUntil: 'domcontentloaded' });
      await ready(first);
      await first.waitForTimeout(850); // Past the missing-profile debounce.
      expect((await social(first)).profileReady).toBe(false);
      expect(appearanceWrites).toBe(beforeReload);
    } finally {
      releaseProfile();
    }
    await expect.poll(async () => (await social(first)).appearance?.width).toBe(130);
    await first.waitForTimeout(650);
    expect(appearanceWrites).toBe(beforeReload);
    first.off('request', appearanceObserver);
    await first.unroute('**/api/colonies/*/social');
    expect((await social(first)).self).toBe(ids.a);
    await expect
      .poll(async () => (await social(first)).messages.some((m: any) => m.text === 'private hello'))
      .toBe(true);
    await first.keyboard.press('Enter');
    await captureUi(first, info, 'desktop-reloaded.png');
    // Prepared local feed fixture: this exercises bounded rendering only, not
    // server chat delivery or rate limits (covered above with normal messages).
    const appendFeed = async (count: number) =>
      first.evaluate(async (count) => {
        const path = '/src/services/shared/SocialClient.ts';
        const { rememberMessage } = await import(/* @vite-ignore */ path);
        for (let i = 0; i < count; i++)
          rememberMessage({
            id: crypto.randomUUID(),
            at: Date.now(),
            channel: 'global',
            sender: 'fixture',
            name: 'Feed fixture',
            text: 'History row ' + crypto.randomUUID(),
          });
      }, count);
    await appendFeed(205);
    const log = first.getByRole('log', { name: 'Messages' });
    await expect
      .poll(() => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
      .toBeLessThan(24);
    await appendFeed(1);
    await expect
      .poll(() => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
      .toBeLessThan(24);
    const anchor = await log.evaluate((el) => {
      el.scrollTop = el.scrollHeight / 2;
      el.dispatchEvent(new Event('scroll'));
      const top = el.getBoundingClientRect().top;
      const row = Array.from(el.querySelectorAll<HTMLElement>('[data-message-id]')).find(
        (row) => row.getBoundingClientRect().bottom > top
      )!;
      return { id: row.dataset.messageId, offset: row.getBoundingClientRect().top - top };
    });
    await appendFeed(1);
    await expect(first.getByRole('button', { name: 'New messages ↓', exact: true })).toBeVisible();
    const offset = await log.evaluate((el, id) => {
      const row = Array.from(el.querySelectorAll<HTMLElement>('[data-message-id]')).find(
        (row) => row.dataset.messageId === id
      )!;
      return row.getBoundingClientRect().top - el.getBoundingClientRect().top;
    }, anchor.id);
    expect(Math.abs(offset - anchor.offset)).toBeLessThan(2);
    await first.getByRole('button', { name: 'New messages ↓', exact: true }).click();
    await expect
      .poll(() => log.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
      .toBeLessThan(24);
    await captureUi(first, info, 'desktop-bounded-feed.png');
    await first.keyboard.press('Escape');
    await first.evaluate(async () => {
      const path = '/src/services/shared/SocialClient.ts';
      const { rememberMessage } = await import(/* @vite-ignore */ path);
      for (const text of [
        'Long message '.repeat(30),
        'Recent message two',
        'Newest message stays visible',
      ])
        rememberMessage({
          id: crypto.randomUUID(),
          at: Date.now(),
          channel: 'global',
          sender: 'fixture',
          name: 'Feed fixture',
          text,
        });
    });
    const peek = first.locator('.peek-log p');
    await expect(peek).toHaveCount(3);
    await expect(peek.last()).toContainText('Newest message stays visible');
    expect(await peek.first().evaluate((el) => el.getBoundingClientRect().height)).toBeLessThan(25);
    await captureUi(first, info, 'desktop-long-message-peek.png');
    expect(errors).toEqual([]);
    await writeFile(
      info.outputPath('actions.json'),
      JSON.stringify(
        { mode: 'feature', fixture: 'no grants; two ordinary new players', actions, ids, errors },
        null,
        2
      )
    );
  } finally {
    await Promise.allSettled([first.goto('about:blank'), second.goto('about:blank')]);
    await a.close();
    await b.close();
  }
});
test('touch chat and emote wheel fit portrait and landscape and return to play', async ({
  browser,
  baseURL,
}, info) => {
  const context = await browser.newContext({
    baseURL,
    hasTouch: true,
    isMobile: true,
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  try {
    await enter(page, 'Touch crew');
    await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
    await page.getByRole('button', { name: 'Open mission menu', exact: true }).tap();
    await captureUi(page, info, 'touch-entry-menu.png');
    const clicks = await countUiClicks(page);
    await page.getByRole('button', { name: 'Crew chat & emotes', exact: true }).tap();
    expect(await clicks.count()).toBe(1);
    await clicks.stop();
    await expect(page.getByRole('dialog', { name: 'Colony chat' })).toBeVisible();
    await page.getByLabel('Message', { exact: true }).fill('hello from touch');
    await page.getByRole('button', { name: 'Send', exact: true }).tap();
    await expect(page.getByRole('log')).toContainText('hello from touch');
    await fillRoster(page, new URL(page.url()).searchParams.get('colony')!, 31);
    await page.getByText('32 online', { exact: true }).tap();
    await captureUi(page, info, 'touch-landscape-chat.png');
    // Prepared local history fixture, separate from real transport/rate checks.
    await page.evaluate(async () => {
      const path = '/src/services/shared/SocialClient.ts';
      const { rememberMessage } = await import(/* @vite-ignore */ path);
      for (let i = 0; i < 205; i++)
        rememberMessage({
          id: crypto.randomUUID(),
          at: Date.now(),
          channel: 'global',
          sender: 'fixture',
          name: 'History fixture',
          text: 'Prepared local history ' + i,
        });
    });
    const touchLog = page.getByRole('log', { name: 'Messages' });
    await expect
      .poll(() => touchLog.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
      .toBeLessThan(24);
    await touchLog.evaluate((el) => {
      el.scrollTop = el.scrollHeight / 2;
      el.dispatchEvent(new Event('scroll'));
    });
    await page.evaluate(async () => {
      const path = '/src/services/shared/SocialClient.ts';
      const { rememberMessage } = await import(/* @vite-ignore */ path);
      rememberMessage({
        id: crypto.randomUUID(),
        at: Date.now(),
        channel: 'global',
        sender: 'fixture',
        name: 'History fixture',
        text: 'One new prepared row',
      });
    });
    await expect(
      page.getByRole('button', { name: 'New messages ↓', exact: true })
    ).toBeInViewport();
    await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeInViewport();
    await captureUi(page, info, 'touch-landscape-history.png');
    await page.getByRole('button', { name: 'New messages ↓', exact: true }).tap();
    await page.getByText('32 online', { exact: true }).tap();
    await page.getByRole('button', { name: 'Emotes', exact: true }).tap();
    await captureUi(page, info, 'touch-landscape-emotes.png');
    await page.getByRole('button', { name: '4 Sit', exact: true }).tap();
    await expect.poll(async () => (await social(page)).emote?.id).toBe('sit');
    await page.waitForTimeout(300);
    await captureUi(page, info, 'touch-sitting.png');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Open navigation', exact: true }).tap();
    await page.getByRole('button', { name: 'Open mission menu', exact: true }).tap();
    await page.getByRole('button', { name: 'Crew chat & emotes', exact: true }).tap();
    await captureUi(page, info, 'touch-portrait-chat.png');
    const dialog = await page.getByRole('dialog', { name: 'Colony chat' }).boundingBox();
    expect(dialog!.x).toBeGreaterThanOrEqual(0);
    expect(dialog!.x + dialog!.width).toBeLessThanOrEqual(390);
    await page.getByRole('button', { name: 'Close chat' }).tap();
    await expect(page.getByRole('dialog', { name: 'Colony chat' })).toBeHidden();
  } finally {
    await page.goto('about:blank');
    await context.close();
  }
});
