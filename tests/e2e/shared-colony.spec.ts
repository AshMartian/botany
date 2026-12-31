import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { chooseStructure, surfaceClick, fundDesign } from './helpers/construction';
import { countUiClicks, captureUi as captureUiBase } from './helpers/uiAudit';
const captureUi = (page: Page, info: TestInfo, name: string) =>
  captureUiBase(page, info, name + '.png');

async function ready(page: Page) {
  await page.waitForFunction(
    () => {
      const s = (window as any).__GAME_DEBUG__?.getState();
      return s?.isPlayerSpawned && !s.isWorldLoading && s.loadedChunkCount > 0;
    },
    null,
    { timeout: 120_000 }
  );
  await expect(page.locator('#loading_overlay')).toBeHidden();
}
async function state(page: Page) {
  return page.evaluate(async () => {
    const load = (p: string) => import(/* @vite-ignore */ p);
    const b = (await load('/src/stores/buildingStore.ts')).useBuildingStore();
    const i = (await load('/src/stores/inventoryStore.ts')).useInventoryStore();
    const p = (await load('/src/stores/productionStore.ts')).useProductionStore();
    const c = (await load('/src/stores/colonyStore.ts')).useColonyStore();
    const session = (await load('/src/services/shared/SharedClient.ts')).sharedStatus;
    return JSON.parse(
      JSON.stringify({
        sites: b.placedBuildings,
        items: i.items,
        production: p.data,
        colony: c.data,
        player: i.currentPlayerId,
        connection: session.connection,
        error: session.error,
        peers: session.peers,
        game: (window as any).__GAME_DEBUG__.getState(),
      })
    );
  });
}
async function supply(page: Page, id: string, quantity: number) {
  await page.evaluate(
    async ({ id, quantity }) => {
      const load = (p: string) => import(/* @vite-ignore */ p);
      const i = (await load('/src/stores/inventoryStore.ts')).useInventoryStore();
      const { productionItem } = await load('/src/models/machines/Production.ts');
      if ((await i.addItem(i.currentPlayerId, productionItem(id, quantity))) !== quantity)
        throw Error('Fixture supply rejected');
    },
    { id, quantity }
  );
}
async function transfer(
  page: Page,
  id: string,
  item: string,
  quantity: number,
  direction: 'deposit' | 'withdraw'
) {
  return page.evaluate(
    async (args) => {
      const path = '/src/stores/productionStore.ts';
      return (await import(/* @vite-ignore */ path)).useProductionStore().transfer(...args);
    },
    [id, item, quantity, direction]
  );
}

async function terrainHeight(page: Page, cut: { global: { x: number; z: number } }) {
  return page.evaluate(async ({ global }) => {
    const path = '/src/models/terrain/WorldManager.ts';
    const w = window as any,
      Vector = w.scene.activeCamera.position.constructor;
    const local = (await import(/* @vite-ignore */ path)).default.toEngine(
      new Vector(global.x, 0, global.z)
    );
    return w.terrainManager.sampleHeightAtEngine(local.x, local.z)?.y;
  }, cut);
}

test('two independent players share paid structures, finite stock, terrain and resumed saves', async ({
  browser,
  baseURL,
}, info) => {
  const a = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } });
  const b = await browser.newContext({
    baseURL,
    hasTouch: true,
    viewport: { width: 1280, height: 800 },
  });
  const first = await a.newPage(),
    second = await b.newPage();
  const errors: string[] = [];
  first.on('pageerror', (e) => errors.push('first: ' + e.message));
  second.on('pageerror', (e) => errors.push('second: ' + e.message));
  try {
    await first.goto('/', { waitUntil: 'domcontentloaded' });
    await first.getByRole('button', { name: /play with friends/i }).click();
    await captureUi(first, info, 'desktop-entry');
    await first.getByLabel('Your callsign').fill('QA explorer');
    await first
      .getByRole('button', { name: 'Create colony', exact: true })
      .click({ noWaitAfter: true });
    await first.waitForURL(/colony=/, { waitUntil: 'domcontentloaded' });
    await ready(first);
    const code = new URL(first.url()).searchParams.get('colony')!;
    const player = (await state(first)).player;
    console.log('Host player ready');
    await info.attach('colony-code', { body: code, contentType: 'text/plain' });
    const menuInputs = await countUiClicks(first);
    await first.getByRole('button', { name: 'Open mission menu', exact: true }).click();
    await captureUi(first, info, 'shared-menu');
    await first.getByRole('button', { name: 'Copy code', exact: true }).click();
    await expect(first.getByRole('button', { name: 'Copied', exact: true })).toBeVisible();
    await first.getByRole('button', { name: /Resume mission/ }).click();
    expect(await menuInputs.count()).toBe(3);
    await menuInputs.stop();
    await second.goto('/', { waitUntil: 'domcontentloaded' });
    await second.getByRole('button', { name: /play with friends/i }).click();
    await second.getByLabel('Your callsign').fill('Visiting explorer');
    await second.getByLabel('Join code').fill(code);
    await second
      .getByRole('button', { name: 'Join colony', exact: true })
      .click({ noWaitAfter: true });
    await ready(second);
    console.log('Second player ready');
    await expect.poll(async () => (await state(first)).peers.length).toBe(1);
    await expect.poll(async () => (await state(second)).peers.length).toBe(1);
    expect((await state(second)).player).not.toBe(player);
    await first.getByRole('button', { name: 'Open mission menu', exact: true }).click();
    await first.locator('[data-testid=shared-colony-info] summary').click();
    await first.evaluate(() =>
      Object.defineProperty(navigator.clipboard, 'writeText', {
        configurable: true,
        value: () => Promise.reject(new Error('Clipboard unavailable')),
      })
    );
    await first.getByRole('button', { name: 'Copy code', exact: true }).click();
    await expect(first.getByRole('button', { name: 'Copy failed', exact: true })).toBeVisible();
    expect(
      await first
        .locator('[data-testid=shared-colony-info] code')
        .evaluate((el) => getComputedStyle(el).userSelect)
    ).toBe('text');
    await first.evaluate(() => delete (navigator.clipboard as any).writeText);
    await captureUi(first, info, 'shared-menu-peers-desktop');
    await first.keyboard.press('Escape');
    await expect(first.getByRole('heading', { name: 'Shared colony', exact: true })).toBeHidden();
    await second.setViewportSize({ width: 390, height: 844 });
    const touchMenuInputs = await countUiClicks(second, true);
    await second.getByRole('button', { name: 'Open navigation', exact: true }).tap();
    await second.getByRole('button', { name: 'Open mission menu', exact: true }).tap();
    await second.locator('[data-testid=shared-colony-info] summary').tap();
    await captureUi(second, info, 'shared-menu-peers-touch');
    await second.getByRole('button', { name: /Resume mission/ }).tap();
    expect(await touchMenuInputs.count()).toBe(4);
    await touchMenuInputs.stop();
    await second.setViewportSize({ width: 1280, height: 800 });
    await expect
      .poll(() =>
        second.evaluate(
          () =>
            (window as any).scene.transformNodes.filter((n: any) => n.metadata?.sharedPlayerId)
              .length
        )
      )
      .toBe(1);

    // Declared fixture funding; placement itself uses the paid player UI.
    await fundDesign(first, 'storage_depot_01');
    await first.locator('#canvas').focus();
    await first.keyboard.press('KeyN');
    await chooseStructure(first, 'storage_depot_01');
    await surfaceClick(first, 420, 420);
    await first.waitForFunction(async () => {
      const path = '/src/stores/buildingStore.ts';
      return (await import(/* @vite-ignore */ path)).useBuildingStore().canPlan;
    });
    const fill = await first.evaluate(async () => {
      const path = '/src/stores/buildingStore.ts';
      return (await import(/* @vite-ignore */ path)).useBuildingStore().earthworksPreview
        .regolithNeeded;
    });
    if (fill) await supply(first, 'regolith', fill);
    await expect(first.getByTestId('world-place')).toBeEnabled();
    await first.getByTestId('world-place').click();
    await expect.poll(async () => (await state(first)).sites.length).toBe(1);
    const storage = (await state(first)).sites[0];
    expect(storage.paidMaterials).toEqual({ Iron: 2, Regolith: 2 });
    await expect
      .poll(async () => (await state(second)).sites.map((s: any) => s.id))
      .toEqual([storage.id]);
    await captureUi(first, info, 'paid-storage');
    console.log('Paid storage replicated');
    await first
      .getByTestId('world-build-view')
      .getByRole('button', { name: 'Done', exact: true })
      .click();

    await supply(first, 'iron', 4);
    expect(await transfer(first, storage.id, 'iron', 4, 'deposit')).toBe(true);
    await expect
      .poll(async () => (await state(second)).production.units[storage.id]?.stock.iron)
      .toBe(4);
    expect(await transfer(second, storage.id, 'iron', 3, 'withdraw')).toBe(true);
    await expect
      .poll(async () => (await state(first)).production.units[storage.id]?.stock.iron)
      .toBe(1);
    const last = await Promise.all([
      transfer(first, storage.id, 'iron', 1, 'withdraw'),
      transfer(second, storage.id, 'iron', 1, 'withdraw'),
    ]);
    expect(last.filter(Boolean)).toHaveLength(1);
    await expect
      .poll(async () => (await state(first)).production.units[storage.id]?.stock.iron ?? 0)
      .toBe(0);
    const iron = (s: any) =>
      s.items.filter((i: any) => i.id === 'iron').reduce((n: number, i: any) => n + i.quantity, 0);
    expect(iron(await state(first)) + iron(await state(second))).toBe(4);
    console.log('Concurrent withdrawals conserved stock');
    // An earlier production command and a later direct inventory call share one lock order.
    const sameClient = await first.evaluate(async (storageId) => {
      const load = (p: string) => import(/* @vite-ignore */ p);
      const p = (await load('/src/stores/productionStore.ts')).useProductionStore();
      const i = (await load('/src/stores/inventoryStore.ts')).useInventoryStore();
      const { productionItem } = await load('/src/models/machines/Production.ts');
      let timeout: ReturnType<typeof setTimeout>;
      try {
        return await Promise.race([
          Promise.all([
            p.transfer(storageId, 'iron', 1, 'withdraw'),
            i.addItem(i.currentPlayerId, productionItem('water_ice', 1)),
          ]),
          new Promise((_, reject) => {
            timeout = setTimeout(
              () => reject(Error('Concurrent same-player commands stalled')),
              10_000
            );
          }),
        ]);
      } finally {
        clearTimeout(timeout!);
      }
    }, storage.id);
    expect(sameClient).toEqual([false, 1]);

    await supply(first, 'shovel', 1);
    await first.evaluate(async () => {
      const path = '/src/stores/inventoryStore.ts';
      const i = (await import(/* @vite-ignore */ path)).useInventoryStore();
      await i.equipItem(
        i.currentPlayerId,
        i.items.find((item: any) => item.id === 'shovel').stackId
      );
    });
    const cut = await first.evaluate(async () => {
      const load = (p: string) => import(/* @vite-ignore */ p);
      const w = window as any;
      const foot = w.__GAME_DEBUG__.getState().playerPosition;
      const point = { x: foot.x + 0.7, z: foot.z + 0.7 };
      const before = w.terrainManager.sampleHeightAtEngine(point.x, point.z).y;
      const ray = w.scene.createPickingRay(
        0,
        0,
        w.scene.getTransformMatrix().constructor.Identity(),
        w.scene.activeCamera
      );
      ray.origin.set(point.x, before + 8, point.z);
      ray.direction.set(0, -1, 0);
      ray.length = 20;
      const hit = w.scene.pickWithRay(ray, (m: any) => m.metadata?.isTerrainChunk);
      const collector = (await load('/src/services/RegolithCollector.ts')).default;
      const action = collector.getActions(hit)[0];
      if (action?.disabled) throw Error(JSON.stringify({ action, foot, point }));
      await collector.onInteract(hit);
      const manager = (await load('/src/models/terrain/WorldManager.ts')).default;
      const global = manager.toGlobal(new ray.origin.constructor(point.x, 0, point.z));
      return {
        ...point,
        global: { x: global.x, z: global.z },
        before,
        after: w.terrainManager.sampleHeightAtEngine(point.x, point.z).y,
      };
    });
    expect(cut.after).toBeLessThan(cut.before - 0.01);
    await expect.poll(() => terrainHeight(second, cut)).toBeCloseTo(cut.after, 3);
    await captureUi(first, info, 'shared-terrain-first');
    await captureUi(second, info, 'shared-terrain-second');
    await first.close();
    const beforeClock = (await state(second)).colony.clock;
    await expect
      .poll(async () => (await state(second)).colony.clock, { timeout: 20_000 })
      .toBeGreaterThan(beforeClock + 1);
    const resumed = await a.newPage();
    await resumed.goto('/?colony=' + code, { waitUntil: 'domcontentloaded' });
    await ready(resumed);
    expect((await state(resumed)).player).toBe(player);
    expect((await state(resumed)).sites[0].id).toBe(storage.id);
    expect((await state(resumed)).production.units[storage.id].stock.iron ?? 0).toBe(0);
    expect(iron(await state(resumed)) + iron(await state(second))).toBe(4);
    expect(await terrainHeight(resumed, cut)).toBeCloseTo(cut.after, 3);
    await captureUi(resumed, info, 'rejoined-colony');
    await resumed.locator('#canvas').click();
    await expect.poll(() => resumed.evaluate(() => !!document.pointerLockElement)).toBe(true);
    await resumed.keyboard.down('KeyW');
    let interrupted = true;
    await resumed.route('**/api/colonies/**', (route) =>
      interrupted ? route.abort('internetdisconnected') : route.continue()
    );
    const recovery = resumed.getByRole('alertdialog', { name: 'Colony connection interrupted' });
    await expect(recovery).toBeVisible({ timeout: 20_000 });
    expect(await resumed.evaluate(() => !!document.pointerLockElement)).toBe(false);
    expect(
      await resumed.evaluate(async () => {
        const path = '/src/stores/playerStore.ts';
        return (await import(/* @vite-ignore */ path)).usePlayerStore().selfPlayer.move.forward
          .front;
      })
    ).toBe(false);
    await resumed.keyboard.up('KeyW');
    await expect(recovery.getByRole('button', { name: 'Reconnect', exact: true })).toBeFocused();
    await resumed.keyboard.press('Shift+Tab');
    await expect(recovery.getByRole('button', { name: 'Main menu', exact: true })).toBeFocused();
    await resumed.keyboard.press('Tab');
    await expect(recovery.getByRole('button', { name: 'Reconnect', exact: true })).toBeFocused();
    await resumed.keyboard.press('Escape');
    await expect(recovery).toBeVisible();
    await captureUi(resumed, info, 'connection-recovery-desktop');
    await resumed.setViewportSize({ width: 390, height: 844 });
    await captureUi(resumed, info, 'connection-recovery-touch');
    // Keep pulses blocked until the player's explicit reload begins.
    resumed.on('request', (request) => {
      if (request.isNavigationRequest()) interrupted = false;
    });
    const reloaded = resumed.waitForEvent('domcontentloaded');
    await recovery
      .getByRole('button', { name: 'Reconnect', exact: true })
      .click({ noWaitAfter: true });
    await reloaded;
    await ready(resumed);
    expect((await state(resumed)).player).toBe(player);
    expect((await state(resumed)).sites[0].id).toBe(storage.id);
    await expect(recovery).toBeHidden();
    expect(errors).toEqual([]);
  } finally {
    // End streamed responses before Playwright exports traces and closes profiles.
    await Promise.all(
      [a, b]
        .flatMap((context) => context.pages())
        .map((page) => page.goto('about:blank', { waitUntil: 'commit' }).catch(() => undefined))
    );
    await Promise.all([a.close(), b.close()]);
  }
});

test('touch entry rejects an unknown code and keeps correction and Back available', async ({
  browser,
  baseURL,
}, info) => {
  const context = await browser.newContext({
    baseURL,
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  const page = await context.newPage();
  await page.goto('/');
  await page.getByRole('button', { name: /play with friends/i }).tap();
  await captureUi(page, info, 'phone-entry');
  await page.getByLabel('Join code').fill('ABCDEFGH');
  await page.getByRole('button', { name: 'Join colony', exact: true }).tap();
  await expect(page.getByRole('alert')).toHaveText('Colony not found.');
  await expect(page.getByLabel('Join code')).toHaveValue('ABCDEFGH');
  await captureUi(page, info, 'phone-join-error');
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'A world worth building.' })).toBeVisible();
  await context.close();
});
