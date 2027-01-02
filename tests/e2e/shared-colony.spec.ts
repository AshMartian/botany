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
    // Replace the previous hover quote before reading the clicked site's fill.
    await first.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    );
    await first.waitForFunction(async () => {
      const path = '/src/stores/buildingStore.ts';
      const b = (await import(/* @vite-ignore */ path)).useBuildingStore();
      return !!b.worldAim && b.canPlan;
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
    const removal = await resumed.evaluate(async (id) => {
      const path = '/src/stores/recoveryStore.ts';
      const recovery = (await import(/* @vite-ignore */ path)).useRecoveryStore();
      const ok = await recovery.dismantle(id);
      return { ok, message: recovery.message };
    }, storage.id);
    console.log('Recovery', removal);
    expect(removal.ok).toBe(true);
    await expect.poll(async () => (await state(second)).sites.length).toBe(0);
    expect((await state(resumed)).production.recovery['building:' + storage.id].phase).toBe(
      'ready'
    );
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

test('the initiating player keeps a rejected depot and clears its meshes and collisions on undo or dismantle', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Flat terrain keeps the paid build independent of any earthworks.
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, 2 * i);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.goto('/');
  await page.getByRole('button', { name: /play with friends/i }).click();
  await page
    .getByRole('button', { name: 'Create colony', exact: true })
    .click({ noWaitAfter: true });
  await page.waitForURL(/colony=/, { waitUntil: 'domcontentloaded' });
  await ready(page);
  await fundDesign(page, 'storage_depot_01');
  await page.locator('#canvas').focus();
  await page.keyboard.press('KeyN');
  await chooseStructure(page, 'storage_depot_01');
  await surfaceClick(page, 420, 420);
  await page.getByTestId('world-place').click();
  await expect.poll(async () => (await state(page)).sites.length).toBe(1);
  const id = (await state(page)).sites[0].id;

  let reject = false;
  await page.route('**/api/colonies/*/commit', (route) => {
    const { patches } = route.request().postDataJSON();
    if (
      reject &&
      patches.some((p: any) => p.store === 'placed-structures' && p.key === id && p.delete)
    ) {
      reject = false;
      return route.fulfill({ status: 409, json: { rejected: true, error: 'Fixture refusal' } });
    }
    return route.continue();
  });
  for (const operation of ['undo', 'dismantle'] as const) {
    if (operation === 'dismantle') await page.getByTestId('construction-redo').click();
    await page.waitForFunction(
      (id) =>
        (window as any).collisions.listCollisions.some(
          (mesh: any) => mesh.metadata?.buildingId === id
        ),
      id
    );
    // Babylon clears metadata during disposal. Keep the original references
    // to catch stale collisions even after they lose their building ID.
    await page.evaluate(async (id) => {
      const w = window as any;
      const load = (path: string) => import(/* @vite-ignore */ path);
      const { gameSaves, buildingSchema } = await load('/src/services/GameSaves.ts');
      const belongs = (mesh: any) => mesh.metadata?.buildingId === id;
      const root = w.scene.transformNodes.find(belongs);
      const meshes = w.scene.meshes.filter(belongs);
      const collisions = w.collisions.listCollisions.filter(belongs);
      w.qaDepot = async () => ({
        roots: w.scene.transformNodes.filter(belongs).length,
        liveRoot: !root.isDisposed(),
        paid:
          (await gameSaves().database(buildingSchema).get('placed-structures', id))
            ?.paidMaterials ?? null,
        visible: meshes.filter(
          (mesh: any) =>
            !mesh.isDisposed() && mesh.isEnabled() && mesh.isVisible && mesh.getTotalVertices() > 0
        ).length,
        originalMeshes: meshes.filter((mesh: any) => w.scene.meshes.includes(mesh)).length,
        originalCollisions: collisions.filter((mesh: any) =>
          w.collisions.listCollisions.includes(mesh)
        ).length,
        live: meshes.filter((mesh: any) => !mesh.isDisposed()).length,
        meshes: w.scene.meshes.filter(belongs).length,
        collisions: w.collisions.listCollisions.filter(belongs).length,
      });
    }, id);
    const inspect = () => page.evaluate(() => (window as any).qaDepot());
    const paid = await state(page);
    const before = await inspect();
    console.log(operation, 'before', before);
    expect(before.paid).toEqual({ Iron: 2, Regolith: 2 });
    expect(before.roots).toBe(1);
    expect(before.liveRoot).toBe(true);
    expect(before.visible).toBeGreaterThan(0);
    expect(before.collisions).toBeGreaterThan(0);
    expect(before.originalMeshes).toBe(before.meshes);
    expect(before.originalCollisions).toBe(before.collisions);
    const remove = () =>
      page.evaluate(
        async ({ id, operation }) => {
          const load = (path: string) => import(/* @vite-ignore */ path);
          if (operation === 'undo')
            return (await load('/src/stores/buildingStore.ts'))
              .useBuildingStore()
              .undoConstruction();
          return (await load('/src/stores/recoveryStore.ts')).useRecoveryStore().dismantle(id);
        },
        { id, operation }
      );
    reject = true;
    await expect(remove()).rejects.toThrow(/Fixture refusal/);
    expect(reject).toBe(false);
    const retained = await state(page);
    expect(retained.sites).toEqual(paid.sites);
    expect(retained.items).toEqual(paid.items);
    expect(retained.production.recovery).toEqual(paid.production.recovery);
    const rejected = await inspect();
    console.log(operation, 'rejected', rejected);
    expect(rejected).toEqual(before);
    await captureUi(page, info, operation + '-rejected');

    if (operation === 'undo') await page.getByTestId('construction-undo').click();
    else expect(await remove()).toBe(true);
    await expect.poll(async () => (await state(page)).sites).toEqual([]);
    const after = await inspect();
    console.log(operation, 'accepted', after);
    await captureUi(page, info, operation + '-accepted');
    expect(after).toEqual({
      roots: 0,
      liveRoot: false,
      paid: null,
      visible: 0,
      originalMeshes: 0,
      originalCollisions: 0,
      live: 0,
      meshes: 0,
      collisions: 0,
    });
  }
  expect(errors).toEqual([]);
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

async function pilot(page: Page) {
  return page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const ship = (await load('/src/stores/starshipStore.ts')).useStarshipStore();
    const pack = (await load('/src/stores/inventoryStore.ts')).useInventoryStore();
    const { savedRecord } = await load('/src/services/GameRecords.ts');
    const { gameSaves } = await load('/src/services/GameSaves.ts');
    return {
      fuel: ship.fuel,
      landed: ship.landed,
      altitude: ship.altitude,
      piloting: ship.piloting,
      disembarking: ship.disembarking,
      replacementPending: ship.replacementPending,
      error: ship.error,
      stored: savedRecord('terraform-personal-starship-v1')?.fuel,
      anchor: ship.anchor && { ...ship.anchor },
      position: savedRecord('playerGlobalPosition')?.position,
      id: pack.currentPlayerId,
      unavailable: gameSaves().unavailable,
      methane: pack.getItemById('methane')?.quantity ?? 0,
      oxygen: pack.getItemById('oxygen')?.quantity ?? 0,
      checkpoint: (window as any).qaCheckpoint,
    };
  });
}

// Read the personal foot pose, then use the same ordinary look and walking
// controls as the boarding scenario. The other crew member has a separate avatar.
async function aimPioneer(page: Page) {
  const pose = () =>
    page.evaluate(async () => {
      const path = '/src/stores/playerStore.ts';
      const id = (await import(/* @vite-ignore */ path)).usePlayerStore().selfPlayerId;
      const scene = (window as any).scene;
      const foot = scene.getMeshById('playerFoot_' + id);
      const ship = scene.getTransformNodeByName('pioneer-shuttle');
      return {
        x: foot.position.x - ship.position.x,
        z: foot.position.z - ship.position.z,
        yaw: foot.rotation.y,
        scale: (window as any).average || 1,
      };
    });
  await page.locator('#canvas').focus();
  // Turn toward the stair side (-Z). Keep fine corrections in the same drag.
  for (let drag = 0; drag < 5; drag++) {
    if (Math.cos((await pose()).yaw) < -0.9999) break;
    let x = 640;
    await page.mouse.move(x, 400);
    await page.mouse.down({ button: 'right' });
    try {
      for (let n = 0; n < 16; n++) {
        const { yaw, scale } = await pose();
        const error = Math.atan2(Math.sin(Math.PI - yaw), Math.cos(Math.PI - yaw));
        if (n && Math.abs(error) < 0.01) break;
        x += n ? Math.round(Math.max(-160, Math.min(160, error / (0.004 * scale)))) : 12;
        if (x < 10 || x > 1270) break;
        await page.mouse.move(x, 400);
        await page.waitForTimeout(120);
      }
    } finally {
      await page.mouse.up({ button: 'right' });
    }
  }
  expect(Math.cos((await pose()).yaw)).toBeLessThan(-0.9999);
  // Stay clear of the fins until aligned with the front stairs.
  for (const [axis, target] of [
    ['z', 8.8],
    ['x', 0],
    ['z', 5],
  ] as const) {
    for (let i = 0; i < 25; i++) {
      const delta = target - (await pose())[axis];
      if (Math.abs(delta) < 0.3) break;
      const key = axis === 'x' ? (delta > 0 ? 'KeyA' : 'KeyD') : delta > 0 ? 'KeyS' : 'KeyW';
      await page.keyboard.down(key);
      try {
        await page.waitForTimeout(Math.min(800, 85 + Math.abs(delta) * 236));
      } finally {
        await page.keyboard.up(key);
      }
      await page.waitForTimeout(150);
    }
    expect(Math.abs(target - (await pose())[axis])).toBeLessThan(0.3);
  }
  const card = page.getByTestId('machine-glance');
  await expect(card).toContainText('Pioneer shuttle');
  await expect(card).toContainText('Refuel +10%');
  await expect(card).toContainText('Board shuttle');
  await expect(card.locator('.glance-action[aria-disabled=true]')).toHaveCount(0);
  return pose();
}

test('private Pioneer flight waits for SQL, fences lost replies and recovers one refill', async ({
  browser,
  baseURL,
}, info) => {
  const a = await browser.newContext({ baseURL, viewport: { width: 1280, height: 800 } });
  const b = await browser.newContext({
    baseURL,
    viewport: { width: 768, height: 1024 },
    hasTouch: true,
  });
  const first = await a.newPage(),
    second = await b.newPage();
  const errors: string[] = [];
  for (const page of [first, second]) {
    page.on('pageerror', (e) => errors.push(e.message));
    const raw = Buffer.alloc(128 * 128 * 2);
    for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
    await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
      r.fulfill({ body: raw, contentType: 'application/octet-stream' })
    );
  }
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let mode: 'pass' | 'hold' | 'drop' = 'pass',
    dropped = 0,
    waiting = false;
  const observations: Record<string, unknown> = {};
  try {
    await first.goto('/');
    await first.getByRole('button', { name: /play with friends/i }).click();
    await first
      .getByRole('button', { name: 'Create colony', exact: true })
      .click({ noWaitAfter: true });
    await first.waitForURL(/colony=/, { waitUntil: 'domcontentloaded' });
    await ready(first);
    const code = new URL(first.url()).searchParams.get('colony')!;
    await second.goto('/?colony=' + code, { waitUntil: 'domcontentloaded' });
    await ready(second);
    await expect.poll(async () => (await pilot(second)).anchor).toBeTruthy();
    const other = await pilot(second);
    expect(other.id).not.toBe((await pilot(first)).id);
    expect(other.position).not.toEqual((await pilot(first)).position);
    // Prepare both purchases before input play. No top-up between sessions.
    await supply(first, 'methane', 2);
    await supply(first, 'oxygen', 8);
    expect(await pilot(first)).toMatchObject({ fuel: 0.3, methane: 2, oxygen: 8 });
    observations.approach = await aimPioneer(first);
    await captureUi(first, info, 'pioneer-target');
    await first.keyboard.press('KeyE');
    await expect
      .poll(() => pilot(first))
      .toMatchObject({ fuel: 0.4, stored: 0.4, methane: 1, oxygen: 4 });
    await first.route('**/api/colonies/*/commit', async (route) => {
      const body = route.request().postDataJSON();
      if (
        mode === 'pass' ||
        !body.patches.some((p: any) => String(p.key).endsWith('/terraform-personal-starship-v1'))
      )
        return route.continue();
      const response = await route.fetch();
      if (mode === 'hold') {
        waiting = true;
        await held;
        return route.fulfill({ response });
      }
      if (!dropped) {
        await first.evaluate(async () => {
          const path = '/src/services/MissionCheckpoint.ts';
          const { checkpoint } = await import(/* @vite-ignore */ path);
          const w = window as any;
          w.qaCheckpoint = 'waiting';
          void checkpoint(w.game.savePosition).then(
            () => {
              w.qaCheckpoint = 'accepted';
            },
            () => {
              w.qaCheckpoint = 'failed';
            }
          );
        });
        await first.waitForTimeout(150);
        observations.pending = await pilot(first);
      }
      dropped++;
      return route.abort('connectionclosed');
    });
    await first.waitForTimeout(650); // Let the shared action cooldown finish.
    await first.keyboard.press('KeyF');
    await expect(first.locator('.flight-hud')).toBeVisible();
    mode = 'hold';
    await first.getByRole('button', { name: 'Full', exact: true }).click();
    await expect.poll(() => waiting).toBe(true);
    await first.waitForTimeout(300);
    observations.held = await pilot(first);
    expect(observations.held).toMatchObject({ fuel: 0.4, stored: 0.4, landed: true });
    await captureUi(first, info, 'held-fuel');
    mode = 'pass';
    release();
    // The native Autoland safety envelope needs more than20m clearance.
    await expect.poll(async () => (await pilot(first)).altitude).toBeGreaterThan(35);
    observations.flying = await pilot(first);
    await first.evaluate(async () => {
      const path = '/src/services/MissionCheckpoint.ts';
      const { checkpoint } = await import(/* @vite-ignore */ path);
      await checkpoint((window as any).game.savePosition);
    });
    const settled = await pilot(first);
    expect(settled.stored).toBeCloseTo(settled.fuel, 10);
    expect(settled.fuel).toBeLessThan(0.4);
    observations.settled = settled;
    await first.reload({ waitUntil: 'domcontentloaded' });
    await ready(first);
    await expect
      .poll(() => pilot(first))
      .toMatchObject({ id: settled.id, fuel: settled.fuel, landed: false });
    // Current Pioneer restores the saved airborne snapshot with engines off.
    // Land through the HUD before testing a second ground refuel.
    await first.getByRole('button', { name: 'Autoland', exact: true }).click();
    await expect
      .poll(() => pilot(first), { timeout: 120000 })
      .toMatchObject({ landed: true, piloting: true, replacementPending: false });
    await first.getByRole('button', { name: 'Exit ship', exact: true }).click();
    await expect
      .poll(() => pilot(first))
      .toMatchObject({ piloting: false, disembarking: false, replacementPending: false });
    settled.fuel = (await pilot(first)).fuel;
    await expect
      .poll(() => pilot(second))
      .toMatchObject({ id: other.id, fuel: other.fuel, anchor: other.anchor });
    const unchanged = await pilot(second);
    expect(unchanged.position.x).toBeCloseTo(other.position.x, 4);
    expect(unchanged.position.z).toBeCloseTo(other.position.z, 4);
    // Lose both identical receipts after SQL. No unacknowledged fuel,
    // inventory consumption or successful checkpoint may become visible.
    expect(await pilot(first)).toMatchObject({ methane: 1, oxygen: 4 });
    observations.returnApproach = await aimPioneer(first);
    await captureUi(first, info, 'pioneer-recovered-target');
    mode = 'drop';
    await first.keyboard.press('KeyE');
    await expect.poll(() => dropped).toBe(2);
    await expect(first.getByRole('alertdialog')).toBeVisible();
    expect(observations.pending).toMatchObject({
      checkpoint: 'waiting',
      fuel: settled.fuel,
      methane: 1,
      oxygen: 4,
    });
    await expect.poll(() => pilot(first)).toMatchObject({ checkpoint: 'failed' });
    observations.uncertain = await pilot(first);
    expect(observations.uncertain).toMatchObject({
      unavailable: true,
      fuel: settled.fuel,
      methane: 1,
      oxygen: 4,
    });
    expect(
      await first.evaluate(async () => {
        const path = '/src/services/MissionCheckpoint.ts';
        const { checkpoint } = await import(/* @vite-ignore */ path);
        return checkpoint((window as any).game.savePosition).then(
          () => true,
          () => false
        );
      })
    ).toBe(false);
    await captureUi(first, info, 'unconfirmed-refill');
    mode = 'pass';
    await first
      .getByRole('button', { name: 'Reconnect', exact: true })
      .click({ noWaitAfter: true });
    await first.waitForEvent('domcontentloaded');
    await ready(first);
    const restored = await pilot(first);
    expect(restored).toMatchObject({ id: settled.id, methane: 0, oxygen: 0 });
    expect(restored.fuel).toBeCloseTo(settled.fuel + 0.1, 10);
    observations.restored = restored;
    observations.other = await pilot(second);
    expect((await pilot(second)).fuel).toBe(other.fuel);
    await first.goto('/');
    await expect(first.getByRole('button', { name: /play with friends/i })).toBeVisible();
    const solo = await pilot(first);
    expect(solo.stored).toBeUndefined();
    expect(solo.position).toBeUndefined();
    expect(solo.id).not.toEqual(restored.id);
    observations.solo = solo;
    expect(errors).toEqual([]);
  } finally {
    release();
    console.log('Pioneer', JSON.stringify({ observations, dropped, errors }));
    await Promise.all(
      [first, second].map((page) =>
        page.goto('about:blank', { waitUntil: 'commit' }).catch(() => undefined)
      )
    );
    await Promise.all([a.close(), b.close()]);
  }
});

test('large room reset and changed terrain commit keep the browser responsive', async ({
  page,
}, info) => {
  await page.goto('/');
  await expect(page.getByRole('button', { name: /play with friends/i })).toBeVisible();
  const result = await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { createSaveClient } = await load('/src/services/saves/index.ts');
    const { terrainSchema } = await load('/src/services/saves/gameSchemas.ts');
    const first = createSaveClient();
    let second: any;
    const observations: any[] = [];
    async function measure(name: string, work: () => Promise<void>) {
      let previous = 0,
        frame = 0;
      const gaps: number[] = [],
        longTasks: number[] = [];
      const observe = new PerformanceObserver((list) =>
        longTasks.push(...list.getEntries().map((t) => t.duration))
      );
      observe.observe({ type: 'longtask' });
      const tick = (now: number) => {
        if (previous) gaps.push(now - previous);
        previous = now;
        frame = requestAnimationFrame(tick);
      };
      await new Promise<void>((resolve) =>
        requestAnimationFrame((t) => {
          tick(t);
          resolve();
        })
      );
      const start = performance.now();
      await work();
      const duration = performance.now() - start,
        frames = gaps.length;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      cancelAnimationFrame(frame);
      observe.disconnect();
      observations.push({ name, duration, frames, maxFrameMs: Math.max(...gaps), longTasks });
    }
    const store = 'terrain-chunks',
      total = 32;
    try {
      const { code } = await first.joinRoom({});
      await first.initializeRoom(undefined, async () => undefined);
      for (let offset = 0; offset < total; offset += 16) {
        await first.withRoomCommand(async (owner: any) => {
          await first.database(terrainSchema, owner).transaction(async (tx: any) => {
            for (let i = offset; i < offset + 16; i++) {
              const key = i + '_0';
              await tx.objectStore(store).put(
                {
                  chunkId: key,
                  width: 256,
                  height: 256,
                  vertexData: [],
                  resourceNodes: [],
                  baseGrid: new Float32Array(65536).fill(i),
                },
                key
              );
            }
          });
        });
      }
      second = createSaveClient();
      let rows = 0;
      await measure('reset', async () => {
        await second.joinRoom({ code });
        await second.initializeRoom(undefined, async (change: any, owner: any) => {
          if (!change.reset) return;
          rows = await second.database(terrainSchema, owner).transaction(async (tx: any) => {
            const terrain = tx.objectStore(store);
            const keys = await terrain.getAllKeys();
            for (const key of keys) {
              const row = await terrain.get(key);
              if (row.baseGrid[65535] !== Number(key.split('_')[0])) throw Error('Damaged grid');
            }
            return keys.length;
          });
        });
      });
      await measure('change', () =>
        second.withRoomCommand(async (owner: any) => {
          const db = second.database(terrainSchema, owner);
          await db.transaction(async (tx: any) => {
            for (let i = 0; i < 8; i++) {
              const key = i + '_0';
              const row = await tx.objectStore(store).get(key);
              row.baseGrid[65535] = 73;
              await tx.objectStore(store).put(row, key);
            }
          });
        })
      );
      await first.refreshRoom();
      return {
        bytes: total * 65536 * 4,
        changedBytes: 8 * 65536 * 4,
        rows,
        changed: (await first.database(terrainSchema).get(store, '4_0')).baseGrid[65535],
        observations,
      };
    } finally {
      first.close();
      second?.close();
    }
  });
  console.log('Room performance', JSON.stringify(result));
  await info.attach('room-worker.json', {
    body: JSON.stringify(result),
    contentType: 'application/json',
  });
  expect(result).toMatchObject({ rows: 32, changed: 73 });
  for (const r of result.observations) {
    expect(r.frames).toBeGreaterThanOrEqual(2);
    expect(r.maxFrameMs).toBeLessThan(100);
    expect(r.longTasks).toEqual([]);
  }
});

for (const touch of [false, true]) {
  test(
    'direct colony link can retry and return safely on ' + (touch ? 'touch' : 'desktop'),
    async ({ browser, baseURL }, info) => {
      const ctx = await browser.newContext({
        baseURL,
        hasTouch: touch,
        isMobile: touch,
        viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      });
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      const press = async (name: string) => {
        const button = page.getByRole('button', { name, exact: true });
        const box = await button.boundingBox();
        expect(box?.height).toBeGreaterThanOrEqual(44);
        const changed = page.waitForEvent('domcontentloaded');
        if (touch) await button.tap({ noWaitAfter: true });
        else await button.click({ noWaitAfter: true });
        await changed;
      };
      const failure = async (label: string, message: RegExp) => {
        await expect(page.getByRole('status')).toContainText(message);
        await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Main menu' })).toBeVisible();
        await captureUi(page, info, (touch ? 'touch-' : 'desktop-') + label);
      };
      try {
        await page.goto('/?colony=bad&play=1&crew=Explorer');
        await failure('invalid', /Colony not found/);
        expect(
          await page.evaluate(async () => (await indexedDB.databases()).map((db) => db.name))
        ).not.toContain('game-inventory');
        await page.goto('/?colony=ABCDEFGH&play=1&crew=Explorer');
        await failure('unknown', /Colony not found/);
        await press('Main menu');
        await expect(page.getByRole('button', { name: /play with friends/i })).toBeVisible();
        expect(new URL(page.url()).search).toBe('');
        const response = await ctx.request.post('/api/colonies', {
          data: { workerSaves: 2, name: 'Host', connection: 'isolated-boot-test-' + Date.now() },
        });
        expect(response.ok()).toBe(true);
        const { code, token, playerId } = await response.json();
        const key = 'terraform-shared-session-' + code;
        await page.evaluate((key) => {
          localStorage.setItem(key, 'invalid');
          localStorage.setItem('terraform-colony-v1', '{"xp":81}');
        }, key);
        await page.goto('/?colony=' + code);
        await failure('credential', /Could not resume your explorer/);
        expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe('invalid');
        await page.evaluate(({ key, token }) => localStorage.setItem(key, token), { key, token });
        const network = '**/api/colonies/health';
        await ctx.route(network, (r) => r.abort('internetdisconnected'));
        await page.reload();
        await failure('offline', /Could not reach the colony/);
        await ctx.unroute(network);
        await press('Retry');
        await ready(page);
        expect((await state(page)).player).toBe(playerId);
        expect(await page.evaluate(() => localStorage.getItem('terraform-colony-v1'))).toBe(
          '{"xp":81}'
        );
        expect(errors).toEqual([]);
        await captureUi(page, info, (touch ? 'touch-' : 'desktop-') + 'retry-success');
        console.log('Direct-link recovery', { touch, menuPresses: 1, retryPresses: 1, errors });
      } finally {
        await page.goto('about:blank', { waitUntil: 'commit' }).catch(() => undefined);
        await ctx.close();
      }
    }
  );
}

test('delayed legacy models stay read-only and a replayed refill keeps an intervening peer deposit', async ({
  browser,
  baseURL,
}, info) => {
  const first = await browser.newPage({ baseURL }),
    second = await browser.newPage({ baseURL });
  const errors: string[] = [];
  const depot = 'qa-legacy-depot';
  const spawns = () => first.evaluate(() => (window as any).qaLoads);
  try {
    for (const page of [first, second]) {
      page.on('pageerror', (err) => errors.push(err.message));
      const raw = Buffer.alloc(128 * 128 * 2);
      for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, 2 * i);
      await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
        route.fulfill({ body: raw, contentType: 'application/octet-stream' })
      );
    }
    // Delay the model itself, after the spawn service has issued its token.
    await first.route('**/src/services/IndustrialInstances.ts*', async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(
        /(async function placedStructure\([^)]*\)\s*\{)/,
        "$1 if (prefix==='placed_qa-legacy-depot') { window.qaLoads.started++; await window.qaHold; }"
      );
      await route.fulfill({ response, body });
    });
    await first.goto('/');
    await first.getByRole('button', { name: /play with friends/i }).click();
    await first
      .getByRole('button', { name: 'Create colony', exact: true })
      .click({ noWaitAfter: true });
    await first.waitForURL(/colony=/, { waitUntil: 'domcontentloaded' });
    await ready(first);
    const code = new URL(first.url()).searchParams.get('colony');
    await second.goto('/?colony=' + code, { waitUntil: 'domcontentloaded' });
    await ready(second);
    for (const page of [first, second])
      await page.evaluate(async () => {
        const load = (p: string) => import(/* @vite-ignore */ p);
        const w = window as any;
        w.qaResume = (await load('/src/services/GameSaves.ts')).pausePeriodicWrites();
        w.qaLoads = { started: 0, repairs: 0 };
        w.qaHold = new Promise<void>((resolve) => {
          w.qaRelease = resolve;
        });
        const store = (await load('/src/stores/buildingStore.ts')).useBuildingStore();
        const save = store.saveAnchor;
        store.saveAnchor = (...args: any[]) => {
          w.qaLoads.repairs++;
          return save(...args);
        };
      });
    const position = (await state(first)).game.playerPosition;
    await second.evaluate(
      async ({ depot, position }) => {
        const load = (p: string) => import(/* @vite-ignore */ p);
        const { gameSaves, buildingSchema } = await load('/src/services/GameSaves.ts');
        const player = (await load('/src/stores/inventoryStore.ts')).useInventoryStore()
          .currentPlayerId;
        const client = gameSaves();
        await client.withRoomCommand((owner: unknown) =>
          client.database(buildingSchema, owner).put('placed-structures', {
            id: depot,
            blueprintId: 'storage_depot_01',
            placedByPlayerId: player,
            position: { ...position, x: position.x + 10, y: 0 },
            rotation: { x: 0, y: 0, z: 0, w: 1 },
          })
        );
      },
      { depot, position }
    );
    await expect.poll(async () => (await spawns()).started).toBeGreaterThan(0);
    await first.evaluate(() => {
      (window as any).qaRelease();
    });
    await expect
      .poll(
        async () =>
          (await state(first)).sites.find((s: any) => s.id === 'qa-legacy-depot')?.anchorVersion
      )
      .toBe(2);
    await supply(second, 'iron', 1);
    await supply(first, 'methane', 1);
    await supply(first, 'oxygen', 4);
    expect(await spawns()).toEqual({ started: 1, repairs: 0 });
    let attempts = 0,
      deposit = false;
    const receipts: string[] = [];
    await first.route('**/api/colonies/*/commit', async (route) => {
      const body = route.request().postDataJSON();
      if (!body.patches.some((p: any) => String(p.key).endsWith('/terraform-personal-starship-v1')))
        return route.continue();
      const response = await route.fetch();
      receipts.push(body.requestId);
      if (++attempts === 1) {
        deposit = await transfer(second, depot, 'iron', 1, 'deposit');
        return route.abort('connectionclosed');
      }
      return route.fulfill({ response });
    });
    const approach = await aimPioneer(first);
    await captureUi(first, info, 'legacy-pioneer-target');
    await first.keyboard.press('KeyE');
    await expect
      .poll(() => pilot(first))
      .toMatchObject({ fuel: 0.4, stored: 0.4, methane: 0, oxygen: 0 });
    expect(attempts).toBe(2);
    expect(new Set(receipts).size).toBe(1);
    expect(deposit).toBe(true);
    const stock = (await state(first)).production.units[depot]?.stock.iron;
    expect(stock).toBe(1);
    expect((await state(second)).production.units[depot]?.stock.iron).toBe(1);
    expect(await spawns()).toEqual({ started: 1, repairs: 0 });
    await captureUi(first, info, 'replayed-after-deposit');
    console.log(
      'Replay and model',
      JSON.stringify({ approach, attempts, deposit, stock, spawns: await spawns(), errors })
    );
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});

for (const touch of [false, true])
  test(
    'recovery interrupts Tracks, Dig and a picker on ' + (touch ? 'touch' : 'desktop'),
    async ({ browser, baseURL }, info) => {
      const page = await browser.newPage({
        baseURL,
        hasTouch: touch,
        isMobile: touch,
        viewport: touch ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      });
      const errors: string[] = [],
        inputs: string[] = [],
        evidence: unknown[] = [];
      const press = async (label: string, control: ReturnType<Page['locator']>) => {
        if (touch) await control.tap({ noWaitAfter: true });
        else await control.click({ noWaitAfter: true });
        inputs.push((touch ? 'tap ' : 'click ') + label);
      };
      const key = async (name: string) => {
        await page.keyboard.press(name);
        inputs.push('key ' + name);
      };
      try {
        page.on('pageerror', (error) => errors.push(error.message));
        const raw = Buffer.alloc(128 * 128 * 2);
        for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
        await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
          route.fulfill({ body: raw, contentType: 'application/octet-stream' })
        );
        await page.goto('/');
        await press('Play with friends', page.getByRole('button', { name: /play with friends/i }));
        await press('Create', page.getByRole('button', { name: 'Create colony', exact: true }));
        await page.waitForURL(/colony=/, { waitUntil: 'domcontentloaded' });
        await ready(page);
        const before = (await state(page)).player;
        // Prepared materials and exact clear positions. Pay via real placement
        // and retain both the bill and the post-payment pack across reloads.
        for (const [blueprint, x, z] of [
          ['wind_turbine_01', -12, -8],
          ['wind_turbine_01', 12, -8],
          ['excavator_01', 0, 7],
        ] as const) {
          await fundDesign(page, blueprint);
          await page.evaluate(
            async ({ blueprint, x, z }) => {
              const load = (p: string) => import(/* @vite-ignore */ p);
              const b = (await load('/src/stores/buildingStore.ts')).useBuildingStore();
              const w = window as any;
              const Vector3 = w.scene.activeCamera.position.constructor;
              const pos = w.__GAME_DEBUG__.getState().playerPosition;
              const y = w.terrainManager.sampleHeightAtEngine(pos.x + x, pos.z + z)?.y ?? pos.y;
              const client = (await load('/src/services/GameSaves.ts')).gameSaves();
              const ok = await client.withRoomCommand(async (owner: unknown) => {
                b.selectBlueprintToBuild(blueprint);
                await Promise.resolve();
                b.setPlacementStatus(true);
                return b.confirmPlacement(
                  new Vector3(pos.x + x, y, pos.z + z),
                  { x: 0, y: 0, z: 0, w: 1 },
                  undefined,
                  owner
                );
              });
              if (!ok)
                throw Error(
                  b.placementError ||
                    'Fixture placement failed for ' +
                      blueprint +
                      ' ' +
                      JSON.stringify([
                        b.isPlacing,
                        b.canPlace,
                        b.isPlacementPending,
                        b.selectedBlueprintId,
                      ])
                );
            },
            { blueprint, x, z }
          );
        }
        const paid = await state(page);
        const rig = paid.sites.find((s: any) => s.blueprintId === 'excavator_01');
        expect(rig.paidMaterials).toMatchObject({ Iron: 3, Wire: 2, Regolith: 2 });
        const bills = (s: typeof paid) =>
          s.sites.map(({ id, paidMaterials }: any) => ({ id, paidMaterials }));
        for (const mode of ['tracks', 'dig', 'picker']) {
          await page.evaluate(
            (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'excavator_01'),
            rig.id
          );
          if (mode === 'picker') {
            await press(
              'Collection target',
              page.getByRole('combobox', { name: 'Collection target' })
            );
            await expect(page.getByRole('listbox')).toBeVisible();
          } else {
            await press('Drive', page.getByTestId('drive-terr-c'));
            const tab = page.locator('#terr-c-mode-' + mode);
            await press(mode, tab);
            await expect(tab).toHaveAttribute('aria-selected', 'true');
            await expect(
              page.getByTestId('terr-c-control-status').filter({ hasText: 'Saving mode' })
            ).toBeHidden();
            if (mode === 'tracks') {
              await page.keyboard.down('KeyW');
              inputs.push('hold W');
              await expect(page.locator('.drive-pad .KeyW')).toHaveAttribute(
                'aria-pressed',
                'true'
              );
            }
          }
          await captureUi(page, info, mode + '-active');
          // Inject a terminal worker failure while the tool is open.
          await page.evaluate(async () => {
            const load = (p: string) => import(/* @vite-ignore */ p);
            (await load('/src/services/GameSaves.ts')).gameSaves().close();
            (await load('/src/services/shared/SharedActions.ts')).offline();
            const w = window as any;
            w.qaKeys = [];
            window.addEventListener('keydown', (event) => w.qaKeys.push(event.code), true);
          });
          const modal = page.getByRole('alertdialog');
          const retry = modal.getByRole('button', { name: 'Reconnect' }),
            back = modal.getByRole('button', { name: 'Main menu' });
          await expect(modal).toBeVisible();
          await expect(retry).toBeFocused();
          if (mode === 'tracks') {
            await expect(page.locator('.drive-pad .KeyW')).toHaveAttribute('aria-pressed', 'false');
            await page.keyboard.up('KeyW');
            inputs.push('release W');
          }
          await key('Tab');
          await expect(back).toBeFocused();
          await key('Tab');
          await expect(retry).toBeFocused();
          await key('Shift+Tab');
          await expect(back).toBeFocused();
          await key('Tab');
          await expect(retry).toBeFocused();
          for (const k of ['Escape', 'KeyW', 'Space']) await key(k);
          await expect(retry).toBeFocused();
          const bounds = await modal.evaluate((e) => ({
            topLayer: e.matches(':modal'),
            locked: !!document.pointerLockElement,
            keys: (window as any).qaKeys,
            mode: document.querySelector('.terr-c-control [aria-selected=true]')?.id,
            picker: !!document.querySelector('[role=listbox]'),
            input: (window as any).__GAME_DEBUG__.getInputState(),
            buttons: [...e.querySelectorAll('button')].map((b) => {
              const { x, y, width, height } = b.getBoundingClientRect();
              return {
                label: b.textContent,
                x,
                y,
                width,
                height,
                focused: document.activeElement === b,
                hit: b.contains(document.elementFromPoint(x + width / 2, y + height / 2)),
              };
            }),
          }));
          evidence.push({ mode, bounds });
          expect(bounds).toMatchObject({
            topLayer: true,
            locked: false,
            keys: [],
            input: { front: false, jump: false },
            picker: mode === 'picker',
          });
          expect(bounds.buttons.every((b) => b.hit && b.height >= 44 && b.width >= 44)).toBe(true);
          if (mode !== 'picker') expect(bounds.mode).toBe('terr-c-mode-' + mode);
          if (mode === 'tracks')
            await expect(page.locator('.drive-pad .KeyW')).toHaveAttribute('aria-pressed', 'false');
          await captureUi(page, info, mode + '-offline');
          const reload = page.waitForEvent('domcontentloaded');
          await press(
            mode === 'picker' ? 'Main menu' : 'Reconnect',
            mode === 'picker' ? back : retry
          );
          await reload;
          if (mode === 'picker') {
            await expect(page.getByRole('button', { name: /play with friends/i })).toBeVisible();
            expect(new URL(page.url()).searchParams.has('colony')).toBe(false);
            await captureUi(page, info, 'menu-after-picker');
          } else {
            await ready(page);
            const resumed = await state(page);
            expect(resumed.player).toBe(before);
            expect(bills(resumed)).toEqual(bills(paid));
            expect(resumed.items).toEqual(paid.items);
            evidence.push({
              mode,
              player: resumed.player,
              bills: bills(resumed),
              items: resumed.items,
            });
            await captureUi(page, info, mode + '-rejoined');
          }
        }
        expect(errors).toEqual([]);
      } finally {
        console.log('Interruptions', JSON.stringify({ touch, inputs, evidence, errors }));
        await page.close();
      }
    }
  );
