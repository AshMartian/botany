import { test, expect } from '@playwright/test';
import { ready, snapshot, failureState } from './helpers/excavatorReview';
import { assertTerrainAlbedo } from './helpers/terrainAlbedo';
import { captureUi } from './helpers/uiAudit';
import fs from 'node:fs';
test.afterEach(async ({ page }, info) => failureState(page, info));
test('digging feedback retains safe placement through resize, target removal, expiry and reload', async ({
  page,
}, info) => {
  const touch = !!info.project.use.hasTouch,
    errors: string[] = [];
  if (touch) await page.setViewportSize({ width: 390, height: 844 });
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
        JSON.stringify({ position: { x: 3840.5 / 18432, z: 3838.4 / 9216 }, timestamp: Date.now() })
      );
  });
  await page.goto('/?quality=' + (touch ? 'low' : 'balanced'));
  const play = page.getByRole('button', { name: /^play/i }).first();
  if (touch) await play.tap();
  else await play.click();
  await ready(page);
  // Engineering setup: owned tool and one transient UI notice, not earned progression.
  const id = await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inv = stores.get('inventory');
    await inv.addItem(inv.currentPlayerId, inv.createItemFromId('auger'));
    await inv.equipItem(inv.currentPlayerId, inv.getItemById('auger').stackId);
    (window as any).camera.meshHead.rotation.x = 0.7;
    const n = stores.get('notifications');
    for (const item of [...n.queue]) n.dismiss(item.id);
    return n.notify('info', 'Terrain layout fixture', 'Reference workface ready');
  });
  const notice = page
    .getByTestId('notifications')
    .locator('article')
    .filter({ hasText: 'Terrain layout fixture' });
  await expect(notice).toBeVisible();
  const frames = async () =>
    page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    );
  const inspect = async (label: string) => {
    await frames();
    const result = await page.evaluate(() => {
      const n = document.querySelector<HTMLElement>('[data-testid=notifications] article');
      if (!n) return { deferred: true };
      const rect = n.getBoundingClientRect();
      const targets = [
        ...document.querySelectorAll<HTMLElement>(
          '.gameplay-action-dock button, .touch-navigation button, .touch-hud-handle button, .ship-panel button, #controller_box_move'
        ),
      ]
        .map((e) => ({
          name: e.getAttribute('aria-label') || e.textContent,
          rect: e.getBoundingClientRect(),
        }))
        .filter((e) => e.rect.width && e.rect.height);
      return {
        deferred: false,
        inBounds:
          rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
        conflicts: targets
          .filter(
            (e) =>
              e.rect.left < rect.right &&
              e.rect.right > rect.left &&
              e.rect.top < rect.bottom &&
              e.rect.bottom > rect.top
          )
          .map((e) => e.name),
      };
    });
    if (!result.deferred) {
      expect(result.inBounds).toBe(true);
      expect(result.conflicts).toEqual([]);
    }
    fs.writeFileSync(info.outputPath(label + '.json'), JSON.stringify(result, null, 2));
    await captureUi(page, info, label + '.png');
  };
  const shipClear = async () => {
    const ship = page.getByRole('region', { name: 'Pioneer shuttle' });
    await expect(ship).toBeVisible();
    const a = (await ship.boundingBox())!,
      b = (await page.locator('.gameplay-action-dock .tool-title').boundingBox())!;
    expect(
      a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
    ).toBe(false);
  };
  await inspect('notice-initial');
  if (touch) await shipClear();
  if (touch) {
    const navigation = page.getByLabel('Open navigation', { exact: true });
    await navigation.tap();
    await inspect('notice-navigation');
    await navigation.tap();
    await inspect('notice-target-removed');
    await page.setViewportSize({ width: 844, height: 390 });
    await inspect('notice-landscape');
    const ship = page.getByRole('region', { name: 'Pioneer shuttle' }),
      tool = page.locator('.gameplay-action-dock .tool-title');
    await expect(ship).toBeVisible();
    await expect(tool).toBeVisible();
    const shipBounds = (await ship.boundingBox())!,
      toolBounds = (await tool.boundingBox())!;
    expect(
      shipBounds.x < toolBounds.x + toolBounds.width &&
        shipBounds.x + shipBounds.width > toolBounds.x &&
        shipBounds.y < toolBounds.y + toolBounds.height &&
        shipBounds.y + shipBounds.height > toolBounds.y,
      'Pioneer must not intercept the landscape Field Auger disclosure'
    ).toBe(false);
    await tool.tap();
    await expect(tool).toHaveAttribute('aria-expanded', 'true');
    const landscapeBore = page.getByRole('button', { name: /^Bore\b/ }).first();
    await expect(landscapeBore).toBeEnabled();
    expect(
      await landscapeBore.evaluate((button) => {
        const r = button.getBoundingClientRect();
        return (
          document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') ===
          button
        );
      })
    ).toBe(true);
    await captureUi(page, info, 'landscape-auger-open.png');
    const landscapeBefore = await snapshot(page);
    await landscapeBore.tap();
    await expect
      .poll(async () => (await snapshot(page)).excavation?.removedVolume ?? 0)
      .toBeGreaterThan(landscapeBefore.excavation?.removedVolume ?? 0);
    await ready(page);
    await assertTerrainAlbedo(page, info, 'landscape-bore');
    await tool.tap();
    await expect(tool).toHaveAttribute('aria-expanded', 'false');
    await page.setViewportSize({ width: 390, height: 844 });
  } else {
    await page.setViewportSize({ width: 1100, height: 760 });
  }
  await inspect('notice-resized');
  if (touch) await shipClear();
  await expect(notice).toBeHidden({ timeout: 15000 });
  expect(
    await page.evaluate(
      (id) =>
        (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia._s
          .get('notifications')
          .queue.some((n: any) => n.id === id),
      id
    )
  ).toBe(false);
  const before = await snapshot(page),
    bore = page.getByRole('button', { name: /^Bore\b/ }).first();
  await expect(bore).toBeEnabled();
  if (touch) await bore.tap();
  else await bore.click();
  await expect
    .poll(async () => (await snapshot(page)).excavation?.removedVolume ?? 0)
    .toBeGreaterThan(before.excavation?.removedVolume ?? 0);
  await ready(page);
  await assertTerrainAlbedo(page, info, 'notice-bore');
  const after = await snapshot(page);
  await page.reload();
  if (touch) await play.tap();
  else await play.click();
  await ready(page);
  await assertTerrainAlbedo(page, info, 'notice-reload');
  const restored = await snapshot(page);
  expect(restored.excavation).toEqual(after.excavation);
  expect(restored.ore).toEqual(after.ore);
  expect(restored.groundSpent).toEqual(after.groundSpent);
  expect(errors).toEqual([]);
});
