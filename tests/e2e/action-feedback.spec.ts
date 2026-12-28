import { expect, test, type Page } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
test.beforeEach(async ({ context, baseURL }) => {
  await installBenchmarkNetwork(context, { url: baseURL!, assets: await fixtureAssets() });
});
async function enter(page: Page, shovel = false) {
  await page.goto('/?quality=low');
  await page.locator('.play .button').first().tap();
  await page.waitForFunction(() => (window as any).__GAME_DEBUG__?.getState().isPlayerSpawned);
  await expect(page.locator('#loading_overlay')).toBeHidden();
  if (shovel)
    await page.evaluate(async () => {
      // Isolated owned-tool fixture, not a paid crafting/progression claim.
      const w = window as any,
        stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties.$pinia
          ._s;
      const inv = stores.get('inventory');
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId('shovel'));
      await inv.equipItem(inv.currentPlayerId, inv.getItemById('shovel').stackId);
      w.scene.meshes.find((m: any) => m.name.startsWith('playerHead_')).rotation.x = 0.65;
    });
}
async function aim(page: Page) {
  return page.evaluate(() => {
    const w = window as any,
      id =
        w.__GAME_DEBUG__.getState().playerId ??
        localStorage.getItem('terraform_together_player_id');
    const foot = w.scene.getMeshByName('playerFoot_' + id),
      root = w.scene.getMeshById('characterRoot_' + id);
    const hit = w.terrainManager.raycastTerrainFast(w.camera.babylonCamera.getForwardRay(40), 40);
    if (!foot || !hit) return null;
    const point = hit.point,
      reference = root?.position ?? foot.position;
    const horizontal = Math.hypot(point.x - foot.position.x, point.z - foot.position.z);
    const distance = Math.hypot(point.x - reference.x, point.z - reference.z),
      height = point.y - reference.y;
    return {
      horizontal,
      reachable:
        horizontal >= 0.6 &&
        horizontal <= 1.2 &&
        distance >= 0.42 &&
        distance <= 1.42 &&
        Math.hypot(distance - 0.36, height - 1.06) <=
          1.59 + (height < 0 ? Math.min(0.04, -height * 0.1) : 0),
    };
  });
}
async function aimShovel(page: Page) {
  for (let n = 0; n < 50; n++) {
    const point = await aim(page);
    if (point?.reachable) return;
    const dy = point && point.horizontal < 0.6 ? -4 : !point || point.horizontal > 2.5 ? 16 : 8;
    await page.mouse.move(140, 320);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(140, 320 + dy, { steps: 2 });
    await page.mouse.up({ button: 'right' });
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
    );
  }
  expect(
    await aim(page),
    'Actual native ray must reach the physical shovel envelope'
  ).toMatchObject({ reachable: true });
}
const regolith = (page: Page) =>
  page.evaluate(() => {
    const inv = (
      document.querySelector('#app') as any
    ).__vue_app__.config.globalProperties.$pinia._s.get('inventory');
    return inv.items
      .filter((i: any) => i.id === 'regolith')
      .reduce((sum: number, i: any) => sum + i.quantity, 0);
  });

for (const input of ['touch', 'keyboard'] as const)
  test(`${input} hold repeats real shovel impacts, shows cooldown feedback and stops on release`, async ({
    page,
    context,
  }, info) => {
    test.setTimeout(120000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await enter(page, true);
    await aimShovel(page);
    const action = page.getByRole('button', { name: /^Dig ·/ });
    await expect(action).toBeVisible();
    await expect(action.locator('.action-label > span:first-child')).toHaveText('Dig');
    await expect(action.locator('.resource-quantity')).toHaveText(/^\+\d+$/);
    const icon = action.locator('.resource-item-icon[data-item-id="regolith"]');
    await expect(icon).toBeVisible();
    expect(
      await icon.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)
    ).toBe(true);
    const before = await regolith(page),
      cdp = await context.newCDPSession(page);
    const box = (await action.boundingBox())!,
      finger = { x: box.x + box.width / 2, y: box.y + box.height / 2, id: 8 };
    if (input === 'touch')
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] });
    else await page.keyboard.down('KeyF');
    await expect(action.locator('.cooldown-countdown')).toHaveText(/^0\.[1-7]s$/);
    await expect(action.locator('.action-executed-glow')).toBeAttached();
    const first = await action.locator('.cooldown-countdown').textContent();
    await expect.poll(() => action.locator('.cooldown-countdown').textContent()).not.toBe(first);
    const fill = await action
      .locator('.action-cooldown-fill')
      .evaluate((el) => getComputedStyle(el).transform);
    expect(fill).not.toBe('matrix(0, 0, 0, 1, 0, 0)');
    await page.screenshot({ path: info.outputPath(input + '-cooldown.png') });
    await expect.poll(() => regolith(page), { timeout: 15000 }).toBeGreaterThanOrEqual(before + 2);
    if (input === 'touch')
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [finger] });
    else await page.keyboard.up('KeyF');
    // A strike already in flight may finish; then no new strike can start.
    await page.waitForTimeout(1700);
    const settled = await regolith(page);
    await page.waitForTimeout(1200);
    expect(await regolith(page)).toBe(settled);
    await expect(page.locator('.cooldown-countdown')).toHaveCount(0);
    for (const viewport of [
      { width: 375, height: 667 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport);
      const label = action.locator('.action-label');
      await expect(label).toBeVisible();
      const geometry = await label.evaluate((el) => {
        const text = el.querySelector('span')!,
          icon = el.querySelector('img')!;
        const t = text.getBoundingClientRect(),
          i = icon.getBoundingClientRect();
        return {
          line: t.height,
          font: parseFloat(getComputedStyle(text).lineHeight),
          aligned: Math.abs((t.top + t.bottom) / 2 - (i.top + i.bottom) / 2) < 2,
        };
      });
      expect(geometry.line).toBeLessThanOrEqual(geometry.font + 1);
      expect(geometry.aligned).toBe(true);
    }
    expect(errors).toEqual([]);
    await info.attach('actual-terrain-awards', {
      body: JSON.stringify({
        input,
        before,
        settled,
        scope:
          'real rendered tool-contact gate, terrain mutation and durable inventory award; owned-tool fixture',
      }),
      contentType: 'application/json',
    });
  });

test('tablet trackpad rotates after WASD, left clicks, right clicks and touch changes', async ({
  page,
}, info) => {
  await enter(page);
  const head = () =>
    page.evaluate(() => {
      const h = (window as any).scene.meshes.find((m: any) => m.name.startsWith('playerHead_'));
      const direction = (window as any).camera.babylonCamera.getForwardRay().direction;
      return { pitch: h.rotation.x, direction: { x: direction.x, y: direction.y, z: direction.z } };
    });
  const history = [];
  for (const button of ['left', 'right', 'left', 'right'] as const) {
    await page.keyboard.press('KeyW');
    await expect(page.getByLabel('Movement joystick')).toBeHidden();
    await page.mouse.click(140, 300, { button: 'right' });
    const before = await head();
    await page.mouse.move(140, 300);
    await page.mouse.down({ button });
    await page.mouse.move(180, 330, { steps: 4 });
    await page.mouse.up({ button });
    await expect.poll(head).not.toEqual(before);
    history.push({ button, before, after: await head() });
    // Switch back to touch through an innocuous Map button, then close it again.
    await page.getByRole('button', { name: /^(Show|Hide) local map$/ }).tap();
    await expect(page.getByLabel('Movement joystick')).toBeVisible();
  }
  await info.attach('mixed-trackpad-look', {
    body: JSON.stringify(history),
    contentType: 'application/json',
  });
  await page.screenshot({ path: info.outputPath('mixed-trackpad-look.png') });
});
