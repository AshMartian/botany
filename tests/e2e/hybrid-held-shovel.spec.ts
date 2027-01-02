import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import { ready, failureState } from './helpers/excavatorReview';
import { assertTerrainAlbedo } from './helpers/terrainAlbedo';
test.afterEach(async ({ page }, info) => failureState(page, info));
async function state(page: Page) {
  return page.evaluate(() => {
    const s = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    return {
      quantity: s.get('inventory').getItemById('regolith')?.quantity ?? 0,
      excavation: JSON.parse(JSON.stringify(s.get('production').data.excavation)),
      ore: JSON.parse(JSON.stringify(s.get('production').data.ore ?? null)),
    };
  });
}
async function probe(page: Page) {
  return page.evaluate(() => {
    const w = window as any,
      s = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    const hit = w.scene.pickWithRay(
        w.camera.babylonCamera.getForwardRay(12),
        (m: any) => m.metadata?.isTerrainChunk || m.metadata?.volumetricTerrain
      ),
      p = hit?.pickedPoint;
    const player = w.__GAME_DEBUG__.getState().playerPosition,
      b = w.__hybridFixture,
      x = p && p.x + b.engineOrigin.x,
      z = p && p.z + b.engineOrigin.z;
    const gap =
      p && Math.hypot(Math.max(b.minX - x, x - b.maxX, 0), Math.max(b.minZ - z, z - b.maxZ, 0));
    return {
      yaw: w.camera.meshHead.rotation.y,
      pitch: w.camera.meshHead.rotation.x,
      gap,
      point: p?.asArray(),
      distance: p && Math.hypot(p.x - player.x, p.z - player.z),
      volume: !!hit?.pickedMesh?.metadata?.volumetricTerrain,
      enabled: s.get('player').interactions.some((a: any) => /^Dig/.test(a.text) && !a.disabled),
      actions: s
        .get('player')
        .interactions.map((a: any) => ({ text: a.text, disabled: a.disabled })),
    };
  });
}
// Flat RAW, owned shovel and a retained covered cave are declared engineering
// setup. One trusted held command then crosses the boundary using normal look.
test('one held shovel command crosses native and saved-cave ground without another press', async ({
  page,
}, info) => {
  const touch = !!info.project.use.hasTouch,
    errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.addInitScript(() => {
    if (!localStorage.getItem('playerGlobalPosition'))
      localStorage.setItem(
        'playerGlobalPosition',
        JSON.stringify({ position: { x: 3837.3 / 18432, z: 3836.2 / 9216 }, timestamp: Date.now() })
      );
  });
  await page.goto('/?quality=' + (touch ? 'low' : 'balanced'));
  const play = page.getByRole('button', { name: /^play/i }).first();
  if (touch) await play.tap();
  else await play.click();
  await ready(page);
  const fixture = await page.evaluate(async () => {
    const w = window as any,
      m = w.terrainManager,
      s = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s;
    const chunk = m.loadedChunks.get(m.getChunkKey(30, 29)),
      mesh = chunk.getMesh(),
      res = chunk.getResolution(),
      data = chunk.getMutablePositions(),
      step = 128 / (res - 1),
      gx = 0,
      gz = Math.floor((res - 2) / 8) * 8,
      nx = Math.min(9, res - gx),
      nz = Math.min(9, res - gz);
    const heights: number[] = [];
    for (let z = 0; z < nz; z++)
      for (let x = 0; x < nx; x++)
        heights.push(data[((gz + z) * res + gx + x) * 3 + 1] + mesh.position.y);
    const origin = {
      x: 30 * 128 + gx * step,
      y: Math.min(...heights) - 16,
      z: 29 * 128 + gz * step,
    };
    const patch = {
      key: `30:29:${gx}:${gz}`,
      chunkX: 30,
      chunkZ: 29,
      gridX: gx,
      gridZ: gz,
      resolution: res,
      nx,
      nz,
      origin,
      width: (nx - 1) * step,
      depth: (nz - 1) * step,
      heights,
      cuts: [
        {
          id: 'held-old-cut',
          center: { x: origin.x + 4, y: heights[0] - 4, z: origin.z + 3 },
          radius: 0.65,
        },
      ],
    };
    await s.get('production').transact(({ production }: any) => {
      production.excavation = {
        version: 1,
        patches: { [patch.key]: patch },
        removedVolume: 0,
        manualRemainder: 0,
        autoOrdinal: {},
      };
      production.ore ??= {
        version: 1,
        deposits: {},
        loose: {},
        delivered: { iron_ore: 0, silica_ore: 0 },
      };
      return 'Prepared covered cave';
    });
    const inv = s.get('inventory');
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('shovel'));
    await inv.moveItem(inv.currentPlayerId, inv.getItemById('shovel').stackId, {
      type: 'hotbar',
      index: 0,
    });
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('shovel').stackId);
    const address = m.debugStatus().playerChunk,
      base = m.loadedChunks.get(m.getChunkKey(address.x, address.y)).getMesh();
    const fixture = {
      minX: origin.x,
      maxX: origin.x + patch.width,
      minZ: origin.z,
      maxZ: origin.z + patch.depth,
      engineOrigin: { x: address.x * 128 - base.position.x, z: address.y * 128 - base.position.z },
      patch,
    };
    w.__hybridFixture = fixture;
    return fixture;
  });
  await ready(page);
  const views: any[] = [];
  let native: any, volume: any;
  const initialYaw = await page.evaluate(() => (window as any).camera.meshHead.rotation.y);
  // View-only fixture search happens before the held gameplay action.
  for (const pitch of [0.95, 1.1, 1.25, 0.8, 0.65, 1.4]) {
    for (const offset of [0, 0.25, -0.25, 0.5, -0.5, 0.75, -0.75, 1, -1, 1.25, -1.25, 1.5, -1.5]) {
      await page.evaluate(
        ({ pitch, yaw }) => {
          const head = (window as any).camera.meshHead;
          head.rotation.set(pitch, yaw, 0);
          window.scene.getMeshByName(head.name.replace('playerHead_', 'playerFoot_'))!.rotation.y =
            yaw;
        },
        { pitch, yaw: initialYaw + offset }
      );
      await page.waitForTimeout(300);
      const p = await probe(page);
      views.push(p);
      if (p.enabled && p.distance! <= 1.1) {
        if (p.gap! > 2.6 && p.gap! < 3.4 && !native) native = p;
        if (p.gap! > 1.5 && p.gap! < 2.4 && !volume) volume = p;
      }
    }
    if (native && volume) break;
  }
  fs.writeFileSync(
    info.outputPath('held-fixture-views.json'),
    JSON.stringify({ fixture, views, native, volume }, null, 2)
  );
  expect(native, 'Native reachable start').toBeTruthy();
  expect(volume, 'Hybrid reachable endpoint').toBeTruthy();
  const session = touch ? await page.context().newCDPSession(page) : undefined,
    viewport = page.viewportSize()!,
    look = { x: viewport.width * 0.65, y: viewport.height * 0.5 };
  let heldPoint: { x: number; y: number; id: number } | undefined;
  let heldLook: { x: number; y: number; id: number } | undefined;
  async function drag(dx: number, dy: number) {
    if (session) {
      const anchor = heldPoint ? [heldPoint] : [];
      const start = heldLook ?? { ...look, id: 2 };
      if (!heldLook)
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [...anchor, start],
        });
      const end = {
        x: Math.max(8, Math.min(viewport.width - 8, start.x + dx)),
        y: Math.max(8, Math.min(viewport.height - 8, start.y + dy)),
        id: 2,
      };
      for (let i = 1; i <= 8; i++)
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [
            ...anchor,
            {
              x: start.x + ((end.x - start.x) * i) / 8,
              y: start.y + ((end.y - start.y) * i) / 8,
              id: 2,
            },
          ],
        });
      // CDP TouchEnd requires an empty list. Keep BOTH fingers down through
      // the held phase; a partial TouchEnd would release the action finger.
      if (heldPoint) heldLook = end;
      else await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.mouse.move(look.x, look.y);
      await page.mouse.down({ button: 'right' });
      await page.mouse.move(look.x + dx, look.y + dy, { steps: 8 });
      await page.mouse.up({ button: 'right' });
    }
    await page.waitForTimeout(100);
  }
  await page.evaluate((p) => {
    const head = (window as any).camera.meshHead;
    head.rotation.set(p.pitch, p.yaw, 0);
    window.scene.getMeshByName(head.name.replace('playerHead_', 'playerFoot_'))!.rotation.y = p.yaw;
  }, native);
  await page.waitForTimeout(200);
  const pre = await probe(page);
  await drag(16, 16);
  const calibrated = await probe(page),
    rate = { yaw: (calibrated.yaw - pre.yaw) / 16, pitch: (calibrated.pitch - pre.pitch) / 16 };
  expect(Math.abs(rate.yaw)).toBeGreaterThan(0.00001);
  expect(Math.abs(rate.pitch)).toBeGreaterThan(0.00001);
  await page.evaluate((p) => {
    const head = (window as any).camera.meshHead;
    head.rotation.set(p.pitch, p.yaw, 0);
    window.scene.getMeshByName(head.name.replace('playerHead_', 'playerFoot_'))!.rotation.y = p.yaw;
  }, native);
  await page.waitForTimeout(300);
  const before = await state(page);
  await page.screenshot({ path: info.outputPath('held-native-before.png') });
  const action = page
    .getByRole('group', { name: 'Target actions', exact: true })
    .getByRole('button', { name: /^Dig/ })
    .first();
  await expect(action).toBeEnabled();
  await page.evaluate(() => {
    const w = window as any,
      rows: any[] = [];
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const key = (e: KeyboardEvent) => {
      if (e.code === 'KeyF')
        rows.push({ at: performance.now(), event: e.type, trusted: e.isTrusted });
    };
    document.addEventListener('keydown', key, true);
    document.addEventListener('keyup', key, true);
    const pointer = (event: Event): void => {
      const e = event as PointerEvent;
      rows.push({
        at: performance.now(),
        event: e.type,
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        trusted: e.isTrusted,
        target:
          (e.target as Element)?.id ||
          (e.target as Element)?.closest?.('button')?.getAttribute('aria-label'),
      });
    };
    const pointerEvents = ['pointerdown', 'pointerup', 'pointercancel', 'lostpointercapture'];
    pointerEvents.forEach((type) => document.addEventListener(type, pointer, true));
    const observer = w.scene.onAfterRenderObservable.add(() => {
      if (rows.length >= 600) return;
      rows.push({
        at: performance.now(),
        yaw: w.camera.meshHead.rotation.y,
        pitch: w.camera.meshHead.rotation.x,
        actions: stores.get('player').interactions.map((a: any) => ({
          text: a.text,
          disabled: a.disabled,
          cooldown: a.cooldown ? { ...a.cooldown } : undefined,
        })),
        removed: stores.get('production').data.excavation?.removedVolume,
      });
    });
    w.__heldTimeline = {
      stop: () => {
        w.scene.onAfterRenderObservable.remove(observer);
        document.removeEventListener('keydown', key, true);
        document.removeEventListener('keyup', key, true);
        pointerEvents.forEach((type) => document.removeEventListener(type, pointer, true));
        return rows;
      },
    };
  });
  if (session) {
    const r = await action.boundingBox();
    if (!r) throw Error('No touch action');
    heldPoint = { x: r.x + r.width / 2, y: r.y + r.height / 2, id: 1 };
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [heldPoint],
    });
  } else await page.keyboard.down('KeyF');
  try {
    await expect
      .poll(async () => (await state(page)).quantity, { timeout: 20000 })
      .toBeGreaterThan(before.quantity);
    for (let i = 0; i < 6; i++) {
      const p = await probe(page),
        dy = volume.pitch - p.pitch,
        dx = volume.yaw - p.yaw;
      if (Math.abs(dx) < 0.025 && Math.abs(dy) < 0.025) break;
      await drag(
        Math.max(-viewport.width * 0.2, Math.min(viewport.width * 0.2, dx / rate.yaw)),
        Math.max(-viewport.height * 0.2, Math.min(viewport.height * 0.2, dy / rate.pitch))
      );
    }
    await expect
      .poll(
        async () =>
          Object.values((await state(page)).excavation.patches)
            .flatMap((p: any) => p.cuts)
            .filter((c: any) => c.id !== 'held-old-cut').length,
        { timeout: 30000 }
      )
      .toBeGreaterThan(0);
  } finally {
    if (session) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await session.detach();
    } else await page.keyboard.up('KeyF');
    const timeline = await page.evaluate(() => (window as any).__heldTimeline.stop());
    fs.writeFileSync(
      info.outputPath('held-target-timeline.json'),
      JSON.stringify(timeline, null, 2)
    );
  }
  await page.waitForFunction(() => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    return (
      !stores.get('player').interactions.some((a: any) => a.cooldown?.pending) &&
      !window.scene.metadata?.excavationWorker?.pendingJobs &&
      !window.scene.metadata?.excavationViewPending
    );
  });
  await ready(page);
  const after = await state(page);
  expect(after.ore).toEqual(before.ore);
  expect(after.excavation.patches[fixture.patch.key].cuts).toEqual(fixture.patch.cuts);
  await assertTerrainAlbedo(page, info, 'held-boundary-after');
  await page.reload();
  if (touch) await play.tap();
  else await play.click();
  await ready(page);
  const restored = await state(page);
  expect(restored).toEqual(after);
  await assertTerrainAlbedo(page, info, 'held-boundary-reloaded');
  fs.writeFileSync(
    info.outputPath('held-boundary-actions.json'),
    JSON.stringify(
      {
        scope:
          'Prepared compiled native/cavity boundary; one held F or simultaneous touch action/look; not funded strategy',
        before,
        after,
        restored,
        rate,
        errors,
      },
      null,
      2
    )
  );
  expect(errors).toEqual([]);
});
