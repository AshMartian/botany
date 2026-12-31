import { expect, test, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';
import { countUiClicks } from './helpers/uiAudit';

test.beforeEach(async ({ context, baseURL }) => {
  await installBenchmarkNetwork(context, { url: baseURL!, assets: await fixtureAssets() });
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await context.route('https://ashmartian.com/mars/patch_*.raw', (r) =>
    r.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
});

async function aimNearFeet(page: Page, minimum = 0.45, maximum = 0.7) {
  for (let step = 0; step <= 32; step++) {
    await page.evaluate(
      (pitch) => {
        (window as any).camera.meshHead.rotation.x = pitch;
      },
      (minimum > 1 ? 0.25 : 0.7) + step * 0.025
    );
    await page.waitForTimeout(100);
    const point = await page.evaluate(() => {
      const w = window as any,
        q = w.collectionQA;
      const root = w.scene.getMeshByName('characterRoot_' + q.inv.currentPlayerId);
      const ray = w.camera.babylonCamera.getForwardRay(12);
      const hit = w.terrainManager.raycastTerrainFast(ray, 12);
      if (!hit?.point) return null;
      const distance = Math.hypot(hit.point.x - root.position.x, hit.point.z - root.position.z);
      return { x: hit.point.x, y: hit.point.y, z: hit.point.z, distance };
    });
    if (point && point.distance >= minimum && point.distance <= maximum) return point;
  }
  throw Error('The actual camera ray must reach ground within hand reach');
}

async function captureHud(page: Page, path: string) {
  const session = await page.context().newCDPSession(page);
  try {
    const capture = await session.send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path, Buffer.from(capture.data, 'base64'));
  } finally {
    await session.detach();
  }
}

test('empty hands collect regolith and ore at rendered contact without excavating terrain', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().click();
  // Only the player's actual support and loaded actor are needed for this local pickup.
  await page.waitForFunction(() => {
    const w = window as any,
      state = w.__GAME_DEBUG__?.getState();
    const id = (
      document.querySelector('#app') as any
    )?.__vue_app__?.config.globalProperties.$pinia._s.get('inventory')?.currentPlayerId;
    const foot = w.scene?.getMeshByName('playerFoot_' + id);
    const root = w.scene?.getMeshByName('characterRoot_' + id);
    const ground = foot && w.terrainManager?.sampleHeightAtEngine(foot.position.x, foot.position.z);
    return (
      state?.isPlayerSpawned &&
      !state.isWorldLoading &&
      root?.metadata?.ikController &&
      ground &&
      Math.abs(foot.position.y - ground.y - 0.89) < 0.2
    );
  });
  await expect(page.locator('#loading_overlay')).toBeHidden();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let frames = 0;
        const observer = window.scene.onAfterRenderObservable.add(() => {
          if (++frames === 4) {
            window.scene.onAfterRenderObservable.remove(observer);
            resolve();
          }
        });
      })
  );
  await page.evaluate(async (touch) => {
    const w = window as any;
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inv = stores.get('inventory');
    Object.assign(stores.get('colony').data, {
      width: touch ? 80 : 130,
      hips: 130,
      arms: touch ? 80 : 130,
      left: touch ? 'Bare' : 'Clamp',
      right: touch ? 'Bare' : 'Clamp',
    });
    const motionPath = '/src/models/common/character/ToolMotion.ts',
      dropPath = '/src/services/WorldDropService.ts';
    const motion = await import(/* @vite-ignore */ motionPath),
      drops = await import(/* @vite-ignore */ dropPath);
    w.collectionQA = {
      stores,
      inv,
      motion,
      drops: drops.default,
      frames: [],
      captures: {},
      active: '',
      renderer: w.scene.getEngine().getGlInfo(),
    };
    w.camera.zoomFactor = 1;
    w.collectionQA.observer = w.scene.onAfterRenderObservable.add(() => {
      const q = w.collectionQA,
        state = q.motion.actionMotionSnapshot(w.scene);
      if (!state || !q.active) return;
      q.frames.push({
        action: state.action,
        phase: state.phase,
        release: state.release,
        contactDue: state.contactDue,
        quantity: q.inv.getItemById(q.active)?.quantity ?? 0,
      });
      const phase =
        state.phase === 'reach' && state.contactDue
          ? 'contact'
          : state.phase === 'recover' && state.release > 0.5
            ? 'recovery'
            : '';
      const key = q.active + '-' + phase;
      if (phase && !q.captures[key])
        q.captures[key] = document
          .querySelector<HTMLCanvasElement>('#canvas')!
          .toDataURL('image/png');
    });
  }, !!info.project.use.hasTouch);
  await page.waitForTimeout(600);
  for (const item of ['regolith', 'iron_ore']) {
    const point = await aimNearFeet(page);
    const before = await page.evaluate(
      ({ item, point }) => {
        const w = window as any,
          q = w.collectionQA;
        const V = w.scene.activeCamera.position.constructor;
        q.active = item;
        const p = new V(point.x, point.y, point.z);
        q.drop =
          item === 'regolith'
            ? q.drops.spawnRegolithDrop(w.scene, p, 3, 0)
            : q.drops.spawnOreDrop(w.scene, p, 'iron_ore', 2, 0);
        return {
          quantity: q.inv.getItemById(item)?.quantity ?? 0,
          terrainHeight: w.terrainManager.sampleHeightAtEngine(p.x, p.z).y,
          excavation: JSON.stringify(q.stores.get('production').data.excavation ?? null),
        };
      },
      { item, point }
    );
    const action = page.getByRole('button', { name: /^Pick up / });
    await expect(action).toBeEnabled();
    await captureHud(page, info.outputPath(item + '-before.png'));
    const clicks = await countUiClicks(page);
    try {
      if (info.project.use.hasTouch) await action.tap();
      else {
        await page.locator('#canvas').focus();
        await page.keyboard.press('KeyF');
      }
      // A camera-only change during the reach must not cancel it. It also
      // gives the motion review a readable body view instead of only the aiming view.
      await page.evaluate(() => {
        const camera = (window as any).camera;
        camera.meshHead.rotation.x = 0.25;
        camera.zoomFactor = 1.2;
      });
      await expect
        .poll(() =>
          page.evaluate(
            (item) => (window as any).collectionQA.inv.getItemById(item)?.quantity ?? 0,
            item
          )
        )
        .toBe(before.quantity + (item === 'regolith' ? 3 : 2));
      const after = await page.evaluate(
        ({ item, point }) => {
          const w = window as any,
            q = w.collectionQA;
          return {
            frames: q.frames.filter(
              (f: any) => f.action === (item === 'regolith' ? 'Scoop' : 'Collect')
            ),
            terrainHeight: w.terrainManager.sampleHeightAtEngine(point.x, point.z).y,
            excavation: JSON.stringify(q.stores.get('production').data.excavation ?? null),
            disposed: q.drop.isDisposed(),
          };
        },
        { item, point }
      );
      expect(after.frames.some((f: any) => f.phase === 'reach')).toBe(true);
      expect(
        after.frames.some(
          (f: any) => f.phase === 'reach' && f.contactDue && f.quantity === before.quantity
        )
      ).toBe(true);
      expect(after.terrainHeight).toBe(before.terrainHeight);
      expect(after.excavation).toBe(before.excavation);
      expect(after.disposed).toBe(true);
      writeFileSync(
        info.outputPath(item + '-input.json'),
        JSON.stringify(
          {
            before,
            after,
            renderer: await page.evaluate(() => (window as any).collectionQA.renderer),
            keyboardPresses: info.project.use.hasTouch ? 0 : 1,
            physicalTaps: info.project.use.hasTouch ? 1 : 0,
            trustedClicks: await clicks.count(),
          },
          null,
          2
        )
      );
      await page.waitForTimeout(400);
      await captureHud(page, info.outputPath(item + '-after.png'));
    } finally {
      await clicks.stop();
    }
  }
  // Capacity is a real filled pack fixture. The subsequent world click/tap,
  // route, physical pickup and durable receipt use normal gameplay paths.
  const distant = await aimNearFeet(page, 1.8, 2.2);
  const routeBefore = await page.evaluate(async (point) => {
    const w = window as any,
      q = w.collectionQA,
      inv = q.inv;
    while (inv.inventoryItemCount < inv.maxInventorySize)
      if ((await inv.addItem(inv.currentPlayerId, inv.createItemFromId('shovel'))) !== 1)
        throw Error('Could not fill pack fixture');
    const V = w.scene.activeCamera.position.constructor;
    q.active = 'silica_ore';
    q.drop = q.drops.spawnOreDrop(w.scene, new V(point.x, point.y, point.z), 'silica_ore', 2, 0);
    const foot = w.scene.getMeshByName('playerFoot_' + inv.currentPlayerId);
    return {
      foot: { x: foot.position.x, z: foot.position.z },
      quantity: inv.getItemById('silica_ore')?.quantity ?? 0,
      height: w.terrainManager.sampleHeightAtEngine(point.x, point.z).y,
    };
  }, distant);
  const full = page.getByRole('button', { name: /Inventory full.*Pick up Silica Ore/ });
  await expect(full).toBeDisabled();
  await expect(full.locator('.action-name')).toHaveText('Inventory full');
  await captureHud(page, info.outputPath('inventory-full-before-approach.png'));
  await page.evaluate(async () => {
    const q = (window as any).collectionQA;
    const item = q.inv.items.find((i: any) => i.id === 'shovel');
    await q.inv.removeItem(q.inv.currentPlayerId, item.stackId);
  });
  const closer = page.getByRole('button', { name: /Move closer.*Pick up Silica Ore/ });
  await expect(closer).toBeDisabled();
  await expect(closer.locator('.action-name')).toHaveText('Move closer');
  await captureHud(page, info.outputPath('move-closer.png'));
  const screenPoint = await page.evaluate(() => {
    const w = window as any,
      q = w.collectionQA,
      camera = w.scene.activeCamera;
    const V = camera.position.constructor,
      M = w.scene.getTransformMatrix().constructor;
    const bounds = q.drop.getHierarchyBoundingVectors(true);
    const engine = w.scene.getEngine(),
      canvas = document.querySelector('#canvas')!.getBoundingClientRect();
    const projected = V.Project(
      V.Center(bounds.min, bounds.max),
      M.Identity(),
      w.scene.getTransformMatrix(),
      camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight())
    );
    return {
      x: canvas.left + (projected.x * canvas.width) / engine.getRenderWidth(),
      y: canvas.top + (projected.y * canvas.height) / engine.getRenderHeight(),
    };
  });
  const routeClicks = await countUiClicks(page);
  try {
    if (info.project.use.hasTouch) await page.touchscreen.tap(screenPoint.x, screenPoint.y);
    else {
      // Desktop uses aim + F, not the mobile world-tap navigation path.
      const near = await aimNearFeet(page);
      await page.evaluate((point) => {
        const q = (window as any).collectionQA;
        q.drop.position.set(point.x, point.y + 0.08, point.z);
      }, near);
      await expect(page.getByRole('button', { name: /^Pick up Silica Ore/ })).toBeEnabled();
      await page.locator('#canvas').focus();
      await page.keyboard.press('KeyF');
    }
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as any).collectionQA.inv.getItemById('silica_ore')?.quantity ?? 0
        )
      )
      .toBe(routeBefore.quantity + 2);
    const routeAfter = await page.evaluate((point) => {
      const w = window as any,
        q = w.collectionQA;
      const foot = w.scene.getMeshByName('playerFoot_' + q.inv.currentPlayerId);
      return {
        foot: { x: foot.position.x, z: foot.position.z },
        disposed: q.drop.isDisposed(),
        height: w.terrainManager.sampleHeightAtEngine(point.x, point.z).y,
      };
    }, distant);
    if (info.project.use.hasTouch)
      expect(
        Math.hypot(routeAfter.foot.x - routeBefore.foot.x, routeAfter.foot.z - routeBefore.foot.z)
      ).toBeGreaterThan(0.8);
    expect(routeAfter.disposed).toBe(true);
    expect(routeAfter.height).toBe(routeBefore.height);
    writeFileSync(
      info.outputPath('world-approach-input.json'),
      JSON.stringify(
        {
          setup:
            'Pack filled with unstackable tools; one tool removed through inventory authority to free capacity. Not an inventory-menu interaction test.',
          before: routeBefore,
          after: routeAfter,
          worldClicksOrTaps: info.project.use.hasTouch ? 1 : 0,
          keyboardActions: info.project.use.hasTouch ? 0 : 1,
          desktopPositionFixture: !info.project.use.hasTouch,
          trustedClicks: await routeClicks.count(),
        },
        null,
        2
      )
    );
    await captureHud(page, info.outputPath('world-approach-complete.png'));
  } finally {
    await routeClicks.stop();
  }
  // Only one free unit in an existing stack: report the actual +1 inline,
  // keep the two unaccepted units in the world, and show the capacity correction.
  const partialPoint = await aimNearFeet(page);
  await page.evaluate(async (point) => {
    const w = window as any,
      q = w.collectionQA,
      stack = q.inv.getItemById('silica_ore');
    const fill = q.inv.createItemFromId('silica_ore');
    fill.quantity = stack.maxStackSize - stack.quantity - 1;
    if ((await q.inv.addItem(q.inv.currentPlayerId, fill)) !== fill.quantity)
      throw Error('Partial capacity fixture failed');
    const V = w.scene.activeCamera.position.constructor;
    q.drop = q.drops.spawnOreDrop(w.scene, new V(point.x, point.y, point.z), 'silica_ore', 3, 0);
  }, partialPoint);
  const partial = page.getByRole('button', { name: /^Pick up Silica Ore/ });
  await expect(partial).toBeEnabled();
  if (info.project.use.hasTouch) await partial.tap();
  else {
    await page.locator('#canvas').focus();
    await page.keyboard.press('KeyF');
  }
  await expect(
    page.locator('.resource-quantity[data-phase="completed"][data-delta="1"]')
  ).toBeVisible();
  await expect(page.locator('.completed-resource-action')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /Inventory full.*Pick up Silica Ore/ })
  ).toBeDisabled();
  await captureHud(page, info.outputPath('partial-fit-inline-receipt.png'));
  expect(await page.evaluate(() => (window as any).collectionQA.drop.metadata.quantity)).toBe(2);
  expect(await page.evaluate(() => !(window as any).collectionQA.drop.isDisposed())).toBe(true);
  const captures = await page.evaluate(() => {
    const w = window as any,
      q = w.collectionQA;
    w.scene.onAfterRenderObservable.remove(q.observer);
    return q.captures as Record<string, string>;
  });
  for (const [name, data] of Object.entries(captures))
    writeFileSync(info.outputPath(name + '.png'), Buffer.from(data.split(',')[1], 'base64'));
  expect(Object.keys(captures).some((name) => name.endsWith('-contact'))).toBe(true);
  expect(errors).toEqual([]);
});
