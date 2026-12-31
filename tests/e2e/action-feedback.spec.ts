import { expect, test, type Page } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';

test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
test.beforeEach(async ({ context, baseURL }) => {
  await installBenchmarkNetwork(context, { url: baseURL!, assets: await fixtureAssets() });
});
async function enter(page: Page, shovel = false) {
  await page.goto('/?quality=low');
  const play = page.locator('.play .button').first();
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await play.tap();
  else await play.click();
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
        w.scene.meshes.find((mesh: any) => mesh.name.startsWith('playerFoot_'))?.name.slice('playerFoot_'.length);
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
        // Aim close enough to keep the next stroke within reach after the surface drops.
        horizontal <= 0.85 &&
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

async function observeCompletions(page: Page) {
  await page.evaluate(() => {
    const w = window as any,
      seen = new Set<string>();
    w.completedResources = [];
    w.completionObserver = new MutationObserver(() => {
      for (const badge of document.querySelectorAll<HTMLElement>(
        '.resource-quantity[data-phase="completed"]'
      )) {
        const seq = badge.dataset.sequence;
        if (!seq || seen.has(seq)) continue;
        const id = badge.parentElement?.querySelector('img')?.dataset.itemId;
        const inv = (
          document.querySelector('#app') as any
        ).__vue_app__.config.globalProperties.$pinia._s.get('inventory');
        seen.add(seq);
        w.completedResources.push({
          sequence: seq,
          itemId: id,
          delta: Number(badge.dataset.delta),
          quantity: inv.items
            .filter((i: any) => i.id === id)
            .reduce((n: number, i: any) => n + i.quantity, 0),
        });
      }
    });
    w.completionObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-phase', 'data-sequence'],
    });
  });
}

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
    await observeCompletions(page);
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
    const completed = await page.evaluate(() => (window as any).completedResources);
    expect(completed.length).toBeGreaterThanOrEqual(2);
    let previous = before;
    for (const receipt of completed) {
      expect(receipt.itemId).toBe('regolith');
      expect(receipt.delta).toBe(receipt.quantity - previous);
      previous = receipt.quantity;
    }
    expect(previous).toBe(settled);
    await info.attach('completed-resource-receipts', {
      body: JSON.stringify(completed),
      contentType: 'application/json',
    });
    await expect(page.locator('.cooldown-countdown')).toHaveCount(0);
    // The last scoop can leave the bottom out of reach. Aim beyond the
    // shovel, then get an actionable quote on fresh ground before measuring it.
    await page.evaluate(() => {
      const scene = (window as any).scene;
      scene.meshes.find((m: any) => m.name.startsWith('playerFoot_')).rotation.y = Math.PI;
      scene.meshes.find((m: any) => m.name.startsWith('playerHead_')).rotation.x = 0.55;
    });
    await expect(page.getByRole('button', { name: 'Move closer' })).toBeDisabled();
    await aimShovel(page);
    await expect(action).toBeEnabled();
    expect(await regolith(page)).toBe(settled);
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

test.describe('wide action rows', () => {
  test.use({ isMobile: false, hasTouch: false, viewport: { width: 1280, height: 800 } });
  test('completed Raise shows the actual cost and wide rows use their full width', async ({
    page,
  }, info) => {
    await enter(page, true);
    await aimShovel(page);
    await page.evaluate(async () => {
      const inv = (
        document.querySelector('#app') as any
      ).__vue_app__.config.globalProperties.$pinia._s.get('inventory');
      await inv.addItem(inv.currentPlayerId, inv.createItemFromId('regolith', 5));
    });
    await page.keyboard.press('KeyR');
    const action = page.getByRole('button', { name: /^Raise ·/ });
    await expect(action).toBeVisible();
    await observeCompletions(page);
    const before = await regolith(page);
    await page.keyboard.press('KeyF');
    await expect.poll(() => regolith(page), { timeout: 15000 }).toBeLessThan(before);
    await expect
      .poll(() => page.evaluate(() => (window as any).completedResources.length))
      .toBeGreaterThanOrEqual(1);
    const receipts = await page.evaluate(() => (window as any).completedResources);
    expect(receipts[0].delta).toBe((await regolith(page)) - before);
    expect(receipts[0].delta).toBeLessThan(0);
    await expect(action.locator('.resource-quantity')).toHaveClass(/cost/);
    for (const viewport of [
      { width: 1280, height: 800 },
      { width: 1920, height: 1080 },
    ]) {
      await page.setViewportSize(viewport);
      const geometry = await action.evaluate((button) => {
        const b = button.getBoundingClientRect(),
          p = button.parentElement!.getBoundingClientRect();
        const text = button.querySelector('.action-label > span')!.getBoundingClientRect();
        const icon = button.querySelector('.resource-item-icon')!.getBoundingClientRect();
        const key = button.querySelector('.action-status')!.getBoundingClientRect();
        const style = getComputedStyle(button),
          ps = getComputedStyle(button.parentElement!);
        return {
          width: b.width,
          available: p.width - parseFloat(ps.paddingLeft) - parseFloat(ps.paddingRight) - 2,
          textIconGap: icon.left - text.right,
          keyGap: key.left - b.left,
          padding: parseFloat(style.paddingLeft),
          keyTextGap: text.left - key.right,
          iconGap: b.right - icon.right,
        };
      });
      expect(Math.abs(geometry.width - geometry.available)).toBeLessThan(3);
      expect(geometry.textIconGap).toBeGreaterThanOrEqual(12);
      expect(geometry.keyTextGap).toBeGreaterThanOrEqual(12);
      expect(geometry.keyGap).toBeLessThanOrEqual(geometry.padding + 2);
      expect(geometry.iconGap).toBeLessThanOrEqual(geometry.padding + 9);
      await info.attach('wide-row-' + viewport.width, {
        body: JSON.stringify(geometry),
        contentType: 'application/json',
      });
      await page.screenshot({ path: info.outputPath('wide-row-' + viewport.width + '.png') });
    }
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
