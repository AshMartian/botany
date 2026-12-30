import { aimFieldKit } from './helpers/placementAim';
import { captureUi } from './helpers/uiAudit';
import { expect, test } from '@playwright/test';
import { fixtureAssets, installBenchmarkNetwork } from '../../scripts/bench/browser.mjs';
import { ready } from './helpers/excavatorReview';

test('a field kit over a mined sector gives one actionable hint and leaves no warning after cancel', async ({
  page,
  context,
  baseURL,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  if (!baseURL) throw Error('The game URL is required');
  await installBenchmarkNetwork(context, { url: baseURL, assets: await fixtureAssets() });
  await page.route('https://ashmartian.com/mars/patch_*.raw', (route) => {
    const body = Buffer.alloc(128 * 128 * 2);
    for (let i = 0; i < 128 ** 2; i++) body.writeUInt16LE(32768, i * 2);
    return route.fulfill({ body, contentType: 'application/octet-stream' });
  });
  await page.goto('/?quality=balanced');
  await page.getByRole('button', { name: /^play/i }).first().click();
  await ready(page);
  const kit = await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const inv = stores.get('inventory'),
      player = stores.get('player');
    const items = '/src/models/inventory/items/index.ts';
    const { ReplicatorKit } = await import(items);
    await inv.addItem(player.selfPlayerId, new ReplicatorKit(1));
    const stack = inv.items.find((s: any) => s.placeableBlueprintId === 'replicator_01');
    if (
      !stack ||
      !stores.get('building').startPlacementFromInventory(stack.stackId, 'replicator_01')
    )
      throw Error('Kit missing');
    return stack.stackId;
  });
  const controls = page.getByRole('status', { name: 'Placement controls' });
  const blocked = controls.getByTestId('placement-reason');
  const aim = await aimFieldKit(page);
  const pitch = (angle: number) => aim.evaluate((target, x) => (target.pitch = x), angle);
  const turn = (yaw: number) => aim.evaluate((target, y) => (target.yaw = y), yaw);
  await ready(page);
  await expect(controls.getByRole('button', { name: /^Build/ })).toBeEnabled();
  // Cut under the intact-looking surface at the real camera target. Let the
  // placement service discover the protected sector on its next frame.
  const volume = await page.evaluate(async () => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const production = stores.get('production');
    const engine = '/src/services/ExcavationService.ts',
      coords = '/src/models/terrain/OreCoordinates.ts';
    const { excavationService } = await import(engine),
      { engineToOre } = await import(coords);
    const aim = stores.get('colony').aim;
    const y = window.terrainManager!.sampleHeightAtEngine(aim.x, aim.z)!.y;
    const { x, z } = engineToOre({ ...aim, y: y - 4 });
    const center = { x, y: y - 4, z };
    let removed = 0;
    if (
      !(await production.transact(({ production }: any) => {
        const cut = excavationService(window.scene).cut(production, center, 1.4, false);
        production.excavation = cut.state;
        production.ore = cut.ore;
        removed = cut.removedVolume;
        return 'Excavated';
      }))
    )
      throw Error(production.message);
    return removed;
  });
  expect(volume).toBeGreaterThan(0);
  await expect(blocked).toContainText('Excavation nearby');
  await expect(blocked).toBeDisabled();
  await expect(page.getByText(/Choose untouched terrain|Terr-C’s active excavation/)).toHaveCount(
    0
  );
  await captureUi(page, info, 'field-blocked.jpg', 95);
  // Follow the suggestion on the actual camera, keeping the original kit.
  // Wait for the live clearance check before following its suggested bearing.
  await expect(blocked).toContainText(/Aim (?:behind you|\d+° to the (?:left|right))/i);
  const hint = await blocked.innerText();
  const bearing = /Aim (\d+)° to the (left|right)/.exec(hint);
  if (!bearing) expect(hint).toContain('Aim behind you.');
  const degrees = bearing ? Number(bearing[1]) * (bearing[2] === 'left' ? -1 : 1) : 180;
  await turn((degrees * Math.PI) / 180);
  await expect(controls.getByRole('button', { name: /^Build/ })).toBeEnabled();
  await captureUi(page, info, 'clear-ground.jpg', 95);
  await turn(0);
  await expect(blocked).toContainText('Excavation nearby');
  await pitch(-0.28);
  await expect(blocked).toContainText('Aim at the ground');
  await pitch(0.13);
  await expect(blocked).toContainText('Excavation nearby');
  await page.keyboard.press('r');
  await page.keyboard.press('x');
  await expect(controls).toHaveCount(0);
  await expect(blocked).toHaveCount(0);
  await expect(page.locator('.crosshair-container')).toHaveText('+');
  await captureUi(page, info, 'field-recovered.jpg', 95);
  for (const exit of ['button', 'escape', 'drone']) {
    await page.evaluate((kit) => {
      const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
        .$pinia._s;
      stores.get('building').startPlacementFromInventory(kit, 'replicator_01');
    }, kit);
    await expect(blocked).toContainText('Excavation nearby');
    if (exit === 'drone') {
      await page.keyboard.press('b');
      await expect(page.getByTestId('world-place')).toBeDisabled();
      await expect(
        page.getByText('Excavation nearby. Move the preview away from the dig site.', {
          exact: true,
        })
      ).toHaveCount(1);
      await expect(
        page.getByTestId('world-build-view').getByTestId('placement-reason')
      ).toContainText('Excavation nearby. Move the preview away from the dig site.');
      await expect(blocked).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(page.locator('section.world')).toHaveCount(0);
    } else if (exit === 'escape') await page.keyboard.press('Escape');
    else if (info.project.use.hasTouch) {
      for (const name of ['Rotate left', 'Rotate right', 'Cancel'])
        await controls.getByRole('button', { name }).tap({ timeout: 5000 });
    } else {
      // With pointer lock the mouse targets the canvas, not the HUD buttons.
      for (const button of ['middle', 'right'] as const) {
        await page.mouse.down({ button });
        await page.mouse.up({ button });
      }
    }
    await expect(controls).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toHaveCount(0);
  }
  const after = await page.evaluate((kit) => {
    const stores = (document.querySelector('#app') as any).__vue_app__.config.globalProperties
      .$pinia._s;
    const b = stores.get('building');
    return {
      quantity: stores.get('inventory').items.find((s: any) => s.stackId === kit)?.quantity,
      active: b.isPlacing,
      error: b.placementError,
    };
  }, kit);
  expect(after).toEqual({ quantity: 1, active: false, error: null });
  expect(errors).toEqual([]);
});
