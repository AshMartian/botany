import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { ready } from './helpers/excavatorReview';
import { captureUi, countUiClicks } from './helpers/uiAudit';

test('plans a quarry in Manage, keeps cancel/failure safe, and resumes real terrain work after reload', async ({
  page,
}, info) => {
  test.setTimeout(300000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const raw = Buffer.alloc(128 * 128 * 2);
  for (let i = 0; i < 128 * 128; i++) raw.writeUInt16LE(32768, i * 2);
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) =>
    route.fulfill({ body: raw, contentType: 'application/octet-stream' })
  );
  await page.goto(
    '/?quality=' +
      (info.project.name === 'high-desktop'
        ? 'high'
        : info.project.name === 'balanced-desktop'
          ? 'balanced'
          : 'low')
  );
  const click = async (locator: ReturnType<typeof page.getByRole>) => {
    if (info.project.use.hasTouch) await locator.tap();
    else await locator.click();
  };
  async function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
    if (info.project.use.hasTouch) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ ...from, id: 1 }],
      });
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ ...to, id: 1 }],
      });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await cdp.detach();
    } else {
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 6 });
      await page.mouse.up();
    }
  }
  await click(page.getByRole('button', { name: /^play/i }).first());
  await ready(page);
  const id = await page.evaluate(async () => {
    const debug = (window as any).__GAME_DEBUG__;
    debug.placeBuildingNearPlayer('wind_turbine_01', -12, -5);
    debug.placeBuildingNearPlayer('wind_turbine_01', 12, -5);
    const id = debug.placeBuildingNearPlayer('excavator_01', 0, 4);
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const m = window.terrainManager!,
      a = m.debugStatus().playerChunk,
      native = m.loadedChunks.get(m.getChunkKey(a.x, a.y))!.getMesh()!;
    const origin = { x: a.x * 128 - native.position.x, z: a.y * 128 - native.position.z };
    for (const site of stores.get('building').placedBuildings) {
      site.anchorVersion = 2;
      site.globalPosition = {
        x: site.position.x + origin.x,
        y: site.position.y,
        z: site.position.z + origin.z,
      };
    }
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('game-buildings', 1);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('placed-structures', 'readwrite');
      for (const site of stores.get('building').placedBuildings)
        tx.objectStore('placed-structures').put(JSON.parse(JSON.stringify(site)));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return id;
  });
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'excavator_01'),
    id
  );
  await click(page.getByRole('tab', { name: 'Manage', exact: true }));
  await click(page.getByRole('button', { name: 'Pause building', exact: true }));
  await page.waitForFunction((id) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    return (
      !stores.get('production').busy &&
      stores.get('production').data.units[id]?.status === 'Paused · standby or no power'
    );
  }, id);
  const snapshot = () =>
    page.evaluate((id) => {
      const p = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('production').data;
      return JSON.parse(
        JSON.stringify({
          plan: p.units[id].quarryPlan ?? null,
          excavation: p.excavation ?? null,
          stock: p.units[id].stock,
          spent: p.groundSpent,
        })
      );
    }, id);
  const before = await snapshot();
  await captureUi(page, info, 'manage-before.png');
  const counts: Record<string, number> = {};
  let counter = await countUiClicks(page, info.project.use.hasTouch ? 'pointerup' : false);
  await click(page.getByTestId('quarry-boundary'));
  await expect(page.getByTestId('quarry-editor')).toBeVisible();
  await page.waitForTimeout(900);
  await expect(page.getByTestId('quarry-estimate')).toContainText('Regolith');
  await expect(page.getByTestId('start-quarry')).toBeEnabled();
  await captureUi(page, info, 'quarry-entry.png');
  counts.entry = await counter.count();
  await counter.stop();
  // Containment and focused-corner editing: keyboard actions are separate from pointer counts.
  await page.getByTestId('start-quarry').focus();
  await page.keyboard.press('Tab');
  expect(
    await page.getByTestId('quarry-editor').evaluate((e) => e.contains(document.activeElement))
  ).toBe(true);
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByTestId('start-quarry')).toBeFocused();
  await page.getByRole('button', { name: 'Corner 2', exact: true }).focus();
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-corner]')).toHaveCount(3);
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-corner]')).toHaveCount(4);
  await page.keyboard.press('Control+y');
  await expect(page.locator('[data-corner]')).toHaveCount(3);
  await page.keyboard.press('Control+z');
  await expect(page.locator('[data-corner]')).toHaveCount(4);

  await click(page.getByRole('button', { name: 'View quarry slope', exact: true }));
  await captureUi(page, info, 'quarry-slope.png');
  await click(page.getByRole('button', { name: 'View quarry from above', exact: true }));
  counter = await countUiClicks(page, info.project.use.hasTouch ? 'pointerup' : false);
  await click(page.getByText('Edit outline', { exact: true }));
  await expect(page.getByTestId('quarry-editor').locator('details')).toHaveAttribute('open', '');
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  );
  const c1 = await page.getByRole('button', { name: 'Corner 1', exact: true }).boundingBox();
  const c2 = await page.getByRole('button', { name: 'Corner 2', exact: true }).boundingBox();
  const c4 = await page.getByRole('button', { name: 'Corner 4', exact: true }).boundingBox();
  counts.correctionDisclosure = await counter.count();
  await counter.stop();
  await drag({ x: c2!.x + 22, y: c2!.y + 22 }, { x: c4!.x - 30, y: (c1!.y + c4!.y) / 2 + 22 });
  await expect(page.getByTestId('start-quarry')).toBeDisabled();
  await captureUi(page, info, 'quarry-invalid-expanded.png');
  for (const handle of await page.locator('[data-corner]').all()) {
    expect(
      await handle.evaluate((e) => {
        const r = e.getBoundingClientRect();
        return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      })
    ).toBe(true);
  }

  counter = await countUiClicks(page, info.project.use.hasTouch ? 'pointerup' : false);
  await click(page.getByRole('button', { name: 'Undo', exact: true }));
  await expect(page.getByTestId('start-quarry')).toBeEnabled();
  await click(page.getByRole('button', { name: 'Redo', exact: true }));
  await expect(page.getByTestId('start-quarry')).toBeDisabled();
  await click(page.getByRole('button', { name: 'Undo', exact: true }));
  await expect(page.getByTestId('start-quarry')).toBeEnabled();
  counts.correction = await counter.count();
  await counter.stop();
  // A local draft gesture never changes the live work order.
  const corner = page.getByRole('button', { name: 'Corner 2', exact: true });
  const box = await corner.boundingBox();
  expect(box).not.toBeNull();
  const from = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 },
    to = { x: from.x - 22, y: from.y + 18 };
  await drag(from, to);
  counter = await countUiClicks(page, info.project.use.hasTouch ? 'pointerup' : false);
  await click(page.getByRole('button', { name: 'Cancel quarry boundary' }));
  await expect(page.getByTestId('quarry-editor')).toBeHidden();
  counts.cancel = await counter.count();
  await counter.stop();
  expect(await snapshot()).toEqual(before);
  counter = await countUiClicks(page, info.project.use.hasTouch ? 'pointerup' : false);
  await click(page.getByTestId('quarry-boundary'));
  await page.waitForTimeout(900);
  await page.evaluate(() => {
    const p = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('production');
    const original = p.configureQuarry;
    p.configureQuarry = async () => {
      p.configureQuarry = original;
      p.message = 'Storage unavailable · retry';
      return false;
    };
  });
  await click(page.getByTestId('start-quarry'));
  await expect(page.getByRole('alert')).toContainText('Storage unavailable');
  expect(await snapshot()).toEqual(before);
  await captureUi(page, info, 'quarry-save-failure.png');
  counts.failedSetup = await counter.count();
  await counter.stop();
  counter = await countUiClicks(page, info.project.use.hasTouch ? 'pointerup' : false);
  await click(page.getByTestId('start-quarry'));
  await expect(page.getByTestId('quarry-editor')).toBeHidden();
  counts.retry = await counter.count();
  await counter.stop();
  await expect(page.getByRole('button', { name: 'Pause building', exact: true })).toBeVisible();
  await click(page.getByRole('button', { name: 'Pause building', exact: true }));
  const saved = await snapshot();
  expect(saved.plan?.opening).toHaveLength(4);
  expect(saved.plan.stageDepth).toBe(6);
  expect(saved.excavation).toEqual(before.excavation);
  expect(saved.stock).toEqual(before.stock);

  await page.reload();
  await click(page.getByRole('button', { name: /^play/i }).first());
  await ready(page);
  expect(await snapshot()).toEqual(saved);
  await page.evaluate(
    (id) => (window as any).__GAME_DEBUG__.openMachineMenu(id, 'excavator_01'),
    id
  );
  await click(page.getByRole('tab', { name: 'Manage', exact: true }));
  await click(page.getByTestId('quarry-boundary'));
  await expect(page.getByTestId('quarry-editor')).toBeVisible();
  await page.waitForTimeout(900);
  await captureUi(page, info, 'quarry-restored.png');
  const repeat = await countUiClicks(page, info.project.use.hasTouch ? 'pointerup' : false);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('quarry-editor')).toBeHidden();
  await expect(page.getByTestId('quarry-boundary')).toBeFocused({ timeout: 5000 });
  counts.repeatEscape = await repeat.count();
  await repeat.stop();
  await click(page.getByRole('button', { name: 'Resume building', exact: true }));
  await click(page.getByRole('button', { name: 'Close building inspector', exact: true }));
  await page.waitForFunction(
    () => {
      const p = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('production').data;
      return Object.values(p.excavation?.patches ?? {}).some((patch: any) =>
        patch.cuts.some((cut: any) => cut.quarryColumn)
      );
    },
    undefined,
    { timeout: 45000 }
  );
  const after = await snapshot();
  expect(after.excavation.removedVolume).toBeGreaterThan(saved.excavation?.removedVolume ?? 0);
  await captureUi(page, info, 'quarry-working.png');
  expect(
    await page.evaluate(() => window.scene.metadata.excavationWorker.completed)
  ).toBeGreaterThan(0);
  expect(errors).toEqual([]);
  fs.writeFileSync(
    info.outputPath('quarry-actions.json'),
    JSON.stringify(
      {
        counts,
        keyboard: 'Tab, Shift+Tab, focus Corner 2, Delete, Undo, Redo, Undo',
        fixture: 'Structures seeded; real UI, transactions, powered terrain work and reload',
        drags: 2,
        before,
        saved,
        after,
        errors,
      },
      null,
      2
    )
  );
});
